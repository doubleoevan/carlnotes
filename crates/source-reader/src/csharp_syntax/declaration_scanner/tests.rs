//! Compares the names that the scan of a C# file finds with those that the parser finds.

use std::time::Instant;

use super::*;
use crate::csharp_syntax::name_roles::NameRoles;
use crate::name_table::{NameTable, SharedNames};
use crate::read_request::InspectionKind;

/// Returns a mark if it holds.
fn to_mark_text(is_marked: bool, mark_text: &str) -> &str {
    if is_marked {
        mark_text
    } else {
        ""
    }
}

/// Lists the types, the extension methods and the usings of a whole project that the facts of a file hold.
fn list_declarations(file_facts: &FileFacts, name_table: &NameTable) -> Vec<String> {
    // name a type with its namespace and the types around it
    let to_type_text = |type_fact: &TypeFact| -> String {
        let mut type_names = vec![name_table.text(type_fact.name)];
        let mut container_id = type_fact.container;

        // name the types around the type too
        while let Some(outer_type) = file_facts.types.get(container_id as usize) {
            type_names.push(name_table.text(outer_type.name));
            container_id = outer_type.container;
        }
        type_names.reverse();
        format!("{}:{}", name_table.text(type_fact.package_name), type_names.join("+"))
    };

    // mark a part of a type and a type of its own file
    let type_facts = file_facts.types.iter();
    let mut declaration_lines: Vec<String> = type_facts
        .map(|type_fact| {
            let partial_mark = to_mark_text(type_fact.is_partial, "partial ");
            let file_mark = to_mark_text(type_fact.is_private, "file ");
            format!("{partial_mark}{file_mark}type {}", to_type_text(type_fact))
        })
        .collect();

    // name an extension after its static class, which is a type of the same file
    let file_extensions = file_facts.list_extensions();
    let mut extension_lines: Vec<String> = file_extensions
        .map(|(extension_name, owner_id)| {
            let owner_fact = file_facts.types.get(owner_id as usize);
            let owner_text = owner_fact.map_or(String::new(), to_type_text);
            format!("extension {owner_text}.{}", name_table.text(extension_name))
        })
        .collect();

    // the scan keeps methods and properties together, and the parser does not
    extension_lines.sort();
    declaration_lines.extend(extension_lines);

    // only the usings of the whole project count for other files
    let global_imports = file_facts.imports.iter().filter(|import_fact| import_fact.is_global);
    declaration_lines.extend(global_imports.map(|import_fact| {
        let static_mark = to_mark_text(import_fact.is_static, "static ");
        format!("using {static_mark}{}", name_table.text(import_fact.name))
    }));

    // an alias names its target with the number of type arguments
    let global_aliases = file_facts
        .type_aliases
        .iter()
        .filter(|type_alias| !type_alias.is_private);

    // write each alias with the name that it stands for
    declaration_lines.extend(global_aliases.map(|type_alias| {
        let target_name = name_table.text(file_facts.to_written_name(type_alias.written_type));
        format!("alias {} = {target_name}", name_table.text(type_alias.name))
    }));
    declaration_lines
}

/// Reads a file with the names of a read. Returns what the reader finds and those names.
fn read_with_names<Found>(read_file: impl FnOnce(CSharpReaderInput<'_>) -> Found) -> (Found, NameTable) {
    let csharp_names = SharedNames::default();
    let name_roles = NameRoles::load(&csharp_names).unwrap();
    let found_facts = read_file(CSharpReaderInput {
        csharp_names: &csharp_names,
        name_roles: &name_roles,
        inspection_kind: InspectionKind::Performance,
    });
    (found_facts, csharp_names.take_name_table())
}

/// Lists what the scan and what the parser find in a file. The parser finds nothing in a file with an error.
fn list_both(source_text: &str) -> (Vec<String>, Option<Vec<String>>) {
    let ((scanned_facts, parsed_facts), name_table) = read_with_names(|reader_input| {
        let syntax_root = parse_csharp(source_text).ok().unwrap();
        let root_node = to_tree(&syntax_root).root_node();
        let parsed_facts =
            (!root_node.has_error()).then(|| read_csharp(root_node, source_text, reader_input).file_facts);
        (scan_declarations(source_text, reader_input, &[]), parsed_facts)
    });

    // write what each of them finds as texts
    (
        list_declarations(&scanned_facts, &name_table),
        parsed_facts.map(|parsed_facts| list_declarations(&parsed_facts, &name_table)),
    )
}

/// Lists what the scan finds in a file, once the parser finds the same.
fn list_scanned(source_text: &str) -> Vec<String> {
    let (scanned_lines, parsed_lines) = list_both(source_text);
    assert_eq!(Some(&scanned_lines), parsed_lines.as_ref(), "{source_text}");
    scanned_lines
}

#[test]
fn finds_types_in_namespaces() {
    let block_text = "using System;\nnamespace Acme { namespace Billing.Web { class Invoice { } } struct Money; }\n\
        namespace @Acme.Clinic { interface IVisits { } } class Program { }";
    assert_eq!(
        list_scanned(block_text),
        [
            "type Acme.Billing.Web:Invoice",
            "type Acme:Money",
            "type @Acme.Clinic:IVisits",
            "type :Program"
        ]
    );

    // a namespace with no braces holds for the rest of the file, which can start with a byte order mark
    let file_text = "\u{feff}#region License\n#endregion\n[assembly: Tag(\"class A { }\")]\nnamespace Acme . Clinic ;\n\
        using System.Linq;\nenum Kind { First = 1, class_like }\nrecord Visit(int Id);\n";
    assert_eq!(
        list_scanned(file_text),
        ["type Acme.Clinic:Kind", "type Acme.Clinic:Visit"]
    );
}

#[test]
fn finds_every_kind_of_type() {
    let source_text = "
public sealed partial class Order<TKey, TValue> : Base<TKey, List<TValue>>, IOrder where TKey : class, new() { }
file class Hidden { }
internal readonly ref struct Span<T> where T : struct { }
public abstract record Shape { }
public readonly record struct Point(int X, int Y);
public record class Circle(Point Center, double Radius) : Shape;
interface IOrder { class Inner { } }
[Flags] enum Kinds : byte { None }
public delegate Task<Dictionary<string, int[]>> Handler<in T>(T value, params int[] rest);
public unsafe delegate void* Raw();
class @event { }
";
    assert_eq!(
        list_scanned(source_text),
        [
            "partial type :Order`2",
            "file type :Hidden",
            "type :Span`1",
            "type :Shape",
            "type :Point",
            "type :Circle",
            "type :IOrder",
            "type :IOrder+Inner",
            "type :Kinds",
            "type :Handler`1",
            "type :Raw",
            "type :@event"
        ]
    );
}

#[test]
fn finds_a_type_between_the_members_of_a_class() {
    let source_text = "
class Outer<T>
{
    private readonly Dictionary<string, Func<int, class_name>> rows = new() { [\"a\"] = x => { return 1; } };
    public static readonly Point Origin = new Point { X = 1 }, Other = new Point { X = 2 };
    public int Count { get; private set; } = 5;
    public string this[int place] { get { return \"class\"; } }
    public delegate*<int, void> Callback;
    delegate void Changed(int value);
    public static bool operator <(Outer<T> left, Outer<T> right) => left.Count < right.Count;
    public static explicit operator int(Outer<T> value) { return value.Count; }
    public event EventHandler Moved { add { } remove { } }
    ~Outer() { }
    protected class Node<TItem> { enum Color { Red } }
    void Run<TItem>(TItem item) where TItem : class { void Local() { } var made = new { Name = 1 }; }
    partial struct Part { }
    record Row(int Id) { public class Cell { } }
    interface INode { }
}
class After { }
";
    assert_eq!(
        list_scanned(source_text),
        [
            "type :Outer`1",
            "type :Outer`1+Changed",
            "type :Outer`1+Node`1",
            "type :Outer`1+Node`1+Color",
            "partial type :Outer`1+Part",
            "type :Outer`1+Row",
            "type :Outer`1+Row+Cell",
            "type :Outer`1+INode",
            "type :After"
        ]
    );
}

#[test]
fn finds_extension_methods_and_properties() {
    let source_text = "
static class OrderExtensions
{
    public static decimal Total(this Order order) => order.Lines.Sum(line => line.Price);
    public static ref int First<T>([NotNull, Range(1, 2)] this ref T value, int[] rest) where T : struct { return ref x; }
    internal static global::Acme.Order Copy(this in Order order) { return this_order(this_value); }
    static async Task<Dictionary<string, List<int>>> LoadAsync(this Store store) { await Task.Delay(1); }
    static void Plain(Order order) { }
    static void Empty() => Use(this_value, new Order());
    extension<T>(IEnumerable<T> source)
    {
        public bool IsEmpty => !source.Any();
        public T Pick(int place) { return source.ElementAt(place); }
    }
    extension(Order) { public static Order Parse(string text) => new Order { Name = text }; }
}
class Order { Order(int count) : this(count, 1) { } void Close() { Register(this); } bool Open() => Use(this); }
";
    assert_eq!(
        list_scanned(source_text),
        [
            "type :OrderExtensions",
            "type :Order",
            "extension :OrderExtensions.Copy",
            "extension :OrderExtensions.First",
            "extension :OrderExtensions.IsEmpty",
            "extension :OrderExtensions.LoadAsync",
            "extension :OrderExtensions.Parse",
            "extension :OrderExtensions.Pick",
            "extension :OrderExtensions.Total"
        ]
    );
}

#[test]
fn finds_the_usings_of_a_whole_project() {
    let source_text = "
global using System.Text;
global using static System.Math;
global using Rows = System.Collections.Generic.List<Acme.Row>; // class A { }
global using global::Acme.Clinic;
using System.Linq;
using Local = Acme.Row;
var text = global::System.Environment.NewLine;
class Row { }
";
    assert_eq!(
        list_scanned(source_text),
        [
            "type :Row",
            "using System.Text",
            "using static System.Math",
            "using global::Acme.Clinic",
            "alias Rows = System.Collections.Generic.List`1"
        ]
    );
}

#[test]
fn skips_texts_comments_and_characters() {
    // each line holds the start of a type that is no code
    let source_text = r####"
class First
{
    // class A {
    /* class B { " */ /// <summary>class C {</summary>
    string plain = "class D { \" } class E {", empty = "";
    string verbatim = @"class F { \", quoted = @"say ""class G {"" }";
    string raw = """class H { "" {{ """, longer = """" """ class I { """";
    string filled = $"class J {{ {Count("class K {", '}', $"{1}{"}"}")} }} class L {{";
    string format = $"{Rate:0.00} {(open ? "{" : $@"}} {'"'} ""x""")}";
    string verbatimCode = $@"class M {{ ""{Name}"" \", other = @$"{Name}\";
    string rawCode = $$"""class N { {{Count(new { A = 1 }, """}""")}} } {single} """;
    string rawLines = $"""
        class O {{Name}} "quoted" ""
        """;
    char quote = '"', brace = '{', escaped = '\'', slash = '\\', code = '\u007B', wide = '\U0000007B';
    class Second { }
}
class Third { }
"####;
    // two braces around code in a raw text with one `$` are an error, so only the scan reads that line
    let readable_text = source_text.replace("class O {{Name}}", "class O {Name}");
    let found_types = ["type :First", "type :First+Second", "type :Third"];
    assert_eq!(list_scanned(&readable_text), found_types);
    assert_eq!(list_both(source_text).0, found_types);
}

#[test]
fn reads_the_first_branch_of_a_condition() {
    let source_text = "
#if NET8_0 // class A {
class Newer {
#elif NETFRAMEWORK
class Older { \" ' /*
#if NESTED
#else
#endif
class Older {
#else
class Oldest {
#endif
    class Inner { }
}
  # region class B {
class Last { }
  # endregion
";
    assert_eq!(
        list_scanned(source_text),
        ["type :Newer", "type :Newer+Inner", "type :Last"]
    );
}

#[test]
fn keeps_the_types_before_code_with_an_error() {
    // each text ends inside a type, a text, a comment, a character or a condition
    let open_ends = [
        "class Second { void Run( {",
        "/* class Second { }",
        "string text = \"\"\" class Second { }",
        "string text = $\"{ class Second { }",
        "@\"class Second { }",
        "#if A\n#else\nclass Second { }",
        "char quote = '\\",
        "}}}} class",
        "$$$@@@",
        "é ü \u{2028} \0 `~",
    ];
    for open_end in open_ends {
        let (scanned_lines, _) = list_both(&format!("class First {{ }}\n{open_end}"));
        assert_eq!(
            scanned_lines.first().map(String::as_str),
            Some("type :First"),
            "{open_end}"
        );
    }
}

#[test]
fn takes_no_using_with_other_code_or_a_very_long_name() {
    let long_name = "A.".repeat(MAXIMUM_USING_BYTES);
    let source_text =
        format!("global using {long_name}B;\nglobal using Acme {{ }}\nglobal using System;\nclass First {{ }}");
    let (scanned_lines, _) = list_both(&source_text);
    assert_eq!(scanned_lines, ["type :First", "using System"]);
}

#[test]
fn reads_crafted_files_in_linear_time() {
    // each part repeats far past the size limit of a file
    let repeated_parts = [
        "$",
        "@",
        "\"",
        "'",
        "/",
        "/*",
        "{",
        "}",
        "<",
        "(",
        "#",
        "\\",
        "$\"{",
        "$\"{{",
        "$$\"\"\"{",
        "\"\"",
        "'\\",
        "\n#if A",
        "\n#else",
        "\n#if A\n#else",
        "class A{",
        "class A<",
        "namespace A{",
        "namespace A;",
        "namespace A.",
        "delegate A(",
        "global using A;",
        "extension(A){",
        "A(this ",
        "\u{feff}",
    ];
    for repeated_part in repeated_parts {
        let source_text = format!(
            "class First {{ }}\n{}",
            repeated_part.repeat(1_000_000 / repeated_part.len())
        );
        let started_at = Instant::now();
        let (scanned_facts, _) = read_with_names(|reader_input| scan_declarations(&source_text, reader_input, &[]));
        assert!(!scanned_facts.types.is_empty());
        assert!(started_at.elapsed().as_secs() < 5, "{repeated_part}");
    }
}
