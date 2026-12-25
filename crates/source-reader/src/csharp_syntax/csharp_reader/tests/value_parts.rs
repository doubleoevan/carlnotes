//! Tests what the walk of a C# file keeps of each value for a Security read.

use crate::csharp_syntax::described_facts::{DescribedReading, describe_read};
use crate::read_request::InspectionKind;

/// Reads the body of a method that gets two texts.
fn read_body(body_text: &str) -> DescribedReading {
    let source_text =
        format!("class Shop(StoreContext context) {{ void Run(string name, string sort) {{\n{body_text}\n}} }}");
    describe_read(InspectionKind::Security, &source_text)
}

/// Lists the operations in the body of such a method.
fn list_operations(body_text: &str) -> Vec<String> {
    let operation_texts = read_body(body_text).list_operations().into_iter();
    operation_texts
        .map(|operation_line| operation_line.replace(" @Run", ""))
        .collect()
}

/// Lists what the members of a class start as.
fn list_first_values(members_text: &str) -> Vec<String> {
    let source_text = format!("class Shop {{\n{members_text}\n}}");
    describe_read(InspectionKind::Security, &source_text).list_operations()
}

#[test]
fn keeps_every_part_of_a_text() {
    for (value_text, parts_text) in [
        ("\"select * from \" + name", "query + (string)"),
        (
            "$\"select {name} from {sort} limit 5\"",
            "query + (string) + constant + (string) + constant",
        ),
        ("$\"{name}/orders\"", "(string) + path"),
        ("$\"{name}\"", "(string)"),
        ("$\"{name} {sort}\"", "(string) + (string)"),
        ("$@\"{name}\\orders\"", "(string) + path"),
        ("$\"\"\"{name}\"\"\"", "(string)"),
        ("name + '/' + sort", "(string) + path + (string)"),
        ("\"select \" + \"1\"", "query"),
        ("\"https://\" + \"example.com\" + name", "path + (string)"),
        ("\"https://\" + name", "host + (string)"),
        ("\"a\" + \"b\"", "constant"),
        // no text stands on both sides of any other operator
        ("name + 2 * sort.Length", "(string) + constant"),
        ("name == sort", "constant"),
        ("name is string", "constant"),
        ("name is { Length: 2 }", "constant"),
        ("typeof(Shop)", "constant"),
    ] {
        assert_eq!(
            list_operations(&format!("Show({value_text});")),
            [format!("2 Show({parts_text})")]
        );
    }
}

#[test]
fn keeps_what_a_lambda_returns() {
    for (lambda_text, returned_text) in [
        ("line => \"'\" + line + \"'\"", "constant + this.names[] + constant"),
        ("(string line) => line", "(string)"),
        (
            "line => { if (a) return \"a\"; return line; }",
            "(constant or this.names[])",
        ),
        ("line => { Load(line); }", "constant"),
        ("delegate (string line) { return line; }", "(string)"),
        // the second parameter counts the rows
        ("(line, place) => \"@p\" + place", "constant + (int)"),
        // the lambda inside returns a value of its own
        ("line => { Each(() => { return line; }); return \"a\"; }", "constant"),
    ] {
        let operation_texts = list_operations(&format!("names.Select({lambda_text});"));
        assert_eq!(
            operation_texts.last(),
            Some(&format!("2 this.names.Select({returned_text})")),
            "{lambda_text}"
        );
    }
}

#[test]
fn keeps_sixteen_arguments_of_a_call() {
    let argument_texts = ["name"; 17].join(", ");
    let kept_texts = ["(string)"; 16].join(", ");
    assert_eq!(
        list_operations(&format!("Show({argument_texts});")),
        [format!("2 Show({kept_texts}, …)")]
    );
}

#[test]
fn keeps_each_value_of_a_choice() {
    for (value_text, parts_text) in [
        ("name ?? sort", "((string) or (string))"),
        ("name ?? \"name\"", "((string) or constant)"),
        ("name == null ? \"a\" : \"/b\"", "path"),
        (
            "name switch { \"a\" => sort, _ => \"select 1\" }",
            "((string) or query)",
        ),
        // code that throws an exception gives no value
        ("name ?? throw null", "(string)"),
        ("name switch { \"a\" => \"1\", _ => throw null }", "constant"),
    ] {
        assert_eq!(
            list_operations(&format!("Show({value_text});")),
            [format!("2 Show({parts_text})")]
        );
    }
}

#[test]
fn keeps_the_value_from_before_a_branch() {
    for (body_text, shown_text) in [
        ("if (a) sort = name; Show(sort);", "((string) or (string = (string)))"),
        ("if (a) sort = \"name\"; Show(sort);", "((string) or constant)"),
        // a branch that changes a name twice leaves the value from before it and the last one
        (
            "if (a) { sort = name; sort = \"name\"; } Show(sort);",
            "((string) or constant)",
        ),
        ("sort ??= name; Show(sort);", "(string = ((string) or (string)))"),
        // each branch of a name with no value yet gives it one
        (
            "string sql; if (a) sql = \"a\"; else sql = \"b\"; Show(sql);",
            "constant",
        ),
        (
            "var sql = \"select 1\"; foreach (var row in rows) sql += name; Show(sql);",
            "(query or query + (string))",
        ),
    ] {
        assert_eq!(
            list_operations(body_text),
            [format!("2 Show({shown_text})")],
            "{body_text}"
        );
    }
}

#[test]
fn keeps_what_a_list_holds() {
    for (value_text, list_text) in [
        ("new[] { \"a\", name }", "fixed size list + (string)"),
        ("new string[] { \"a\", \"b\" }", "([]<string> = fixed size list)"),
        ("[\"a\", .. sort, name]", "fixed size list + (string) + (string)"),
        ("new string[2]", "([]<string> = fixed size list)"),
    ] {
        assert_eq!(
            list_operations(&format!("Show({value_text});")),
            [format!("2 Show({list_text})")]
        );
    }
    assert_eq!(
        list_operations("var texts = new List<string> { \"a\", name };\ntexts[1] = sort;\nShow(texts);"),
        [
            "2 new List`1()",
            "3 (List`1<string> = fixed size list + (string)).[] = (string)",
            "4 Show((List`1<string> = fixed size list + (string)))",
        ]
    );
    assert_eq!(
        list_operations("Show(new Dictionary<string, string> { [\"a\"] = name, { \"b\", sort } });"),
        [
            "2 new Dictionary`2()",
            "2 Show((Dictionary`2<string, string> = fixed size list + (string) + (string)))",
        ]
    );
}

#[test]
fn writes_down_what_the_code_gives_a_member() {
    assert_eq!(
        list_operations(
            "_sql = name;\nthis._sql += sort;\ncommand.CommandText += name;\nlabel.Text = \"a\";\nother.Name = name;\nother.Kind = \"a\";"
        ),
        [
            "2 this._sql = (string)",
            "3 this._sql = (string)",
            "4 this.command.CommandText = (string)",
            "5 this.label.Text = constant",
            "6 this.other.Name = (string)",
        ]
    );
}

#[test]
fn writes_down_what_a_member_starts_as() {
    for (member_text, first_value) in [
        ("string _sql = \"select 1\";", "query"),
        ("private readonly string _name = Load();", "this.Load()"),
        ("public readonly string Name = \"a\";", "constant"),
        ("public string Name { get; } = \"a\";", "constant"),
        ("public string Name { get; private set; } = \"a\";", "constant"),
        ("public string Name => \"/a\";", "path"),
        ("const string Sql = \"select 1\";", "query"),
        // other code can change the member, or the member's own code decides
        ("public string Name = \"a\";", "?"),
        ("public string Name { get; set; } = \"a\";", "?"),
        ("internal string Name { get; init; }", "?"),
        ("private string Name { get { return Load(); } }", "?"),
    ] {
        let first_values = list_first_values(member_text);
        let written_value = first_values
            .last()
            .and_then(|operation_line| operation_line.split(" = ").nth(1));
        assert_eq!(written_value, Some(first_value), "{member_text}");
    }

    // nothing gives these a value, or the mark of the field says all about it
    for member_text in [
        "string _name;",
        "string Name { get; }",
        "const string Name = \"a\";",
        "string Name => \"a\";",
    ] {
        assert_eq!(list_first_values(member_text), [""; 0], "{member_text}");
    }
}

#[test]
fn gives_an_out_name_the_parsed_type() {
    for (call_text, value_text) in [
        ("int.TryParse(name, out var id);", "(int)"),
        ("Guid.TryParse(name, out var id);", "(Guid)"),
        ("Enum.TryParse<Status>(name, out var id);", "(Status = constant)"),
        ("Enum.TryParse(name, out Status id);", "(Status = (Enum = constant))"),
        (
            "Decimal.TryParse(name, style, culture, out decimal id);",
            "(decimal = (Decimal))",
        ),
        ("query.TryGetValue(name, out var id);", "this.query[]"),
        ("query.TryGetValue(name, out string? id);", "(string = this.query[])"),
        (
            "Uri.TryCreate(name, UriKind.Absolute, out var id);",
            "(Uri = ((string) or this.UriKind.Absolute))",
        ),
        ("tool.TryCreate(name, out var id);", "this.tool[]"),
        ("Load(name, out var id);", "?"),
    ] {
        let operation_texts = list_operations(&format!("{call_text}\nShow(id);"));
        assert_eq!(
            operation_texts.last(),
            Some(&format!("3 Show({value_text})")),
            "{call_text}"
        );
    }
}

#[test]
fn names_each_value() {
    let source_text = "class Shop { void Run([FromServices] IClock clock, string sort) {
        var tableName = Load(); tableName = sort; var size = 5; size++;
        app.MapGet(\"/\", (string id) => Show(id)); foreach (var row in rows) { }
        rows.ForEach(text => Show(text)); } }";
    let described_reading = describe_read(InspectionKind::Security, source_text);
    assert_eq!(
        described_reading.list_named_values(),
        [
            "clock = (IClock)",
            "sort = (string) @Run",
            "tableName = (string)",
            "id = (string) in lambda",
            "row = this.rows[]",
            "text = this.rows[] in lambda",
            "tableName = this.Load()",
        ]
    );
}

#[test]
fn marks_a_function_that_returns_only_fixed_values() {
    for (function_text, is_fixed) in [
        (
            "string Sort(string name) => name switch { \"a\" => \"A\", _ => \"B\" };",
            true,
        ),
        (
            "string Sort(string name) { if (name == \"a\") return \"A\"; return \"B\"; }",
            true,
        ),
        (
            "string Sort(string name) { if (name == \"a\") return \"A\"; return name; }",
            false,
        ),
        ("string Sort(string name) => name;", false),
        ("void Sort(string name) { }", false),
        // a lambda returns its own value
        (
            "string Sort(string name) { Each(() => { return \"A\"; }); return name; }",
            false,
        ),
        (
            "string Sort(string name) { Each(() => { return name; }); return \"A\"; }",
            true,
        ),
    ] {
        let source_text = format!("class Shop {{ {function_text} }}");
        let described_reading = describe_read(InspectionKind::Security, &source_text);
        let has_mark = described_reading.list_functions()[0].ends_with(" fixed result");
        assert_eq!(has_mark, is_fixed, "{function_text}");
    }
}
