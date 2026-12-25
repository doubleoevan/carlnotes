//! Reads small files that someone crafted to use up the time or the memory of a read. Each read has to end in the time
//! that a file of its length needs.

use crate::support::{list_calls, list_references};
use crate::timed_reads::{read_in_time, repeat_text};

#[test]
fn asks_a_limited_number_of_classes_for_a_called_method() {
    let declared_methods = repeat_text(6000, |name_index| format!("void Step{name_index}(); "));
    let called_methods = repeat_text(6000, |name_index| format!("step.Step{name_index}(); "));
    let runner_text = format!(
        "public interface IStep {{ {declared_methods} }}\npublic class Runner(IStep step)\n{{\n    public void Run(List<int> ids) {{ foreach (var id in ids) {{ {called_methods} }} }}\n}}\n"
    );

    // every class below the interface can hold each called method
    let class_text = repeat_text(6000, |name_index| {
        format!("public abstract class Part{name_index} : IStep {{ }}\n")
    });
    read_in_time(
        "performance",
        &[("src/Runner.cs", &runner_text), ("src/Parts.cs", &class_text)],
    );
}

#[test]
fn reads_the_own_members_alone_for_a_static_using() {
    // each named class extends a class of 64 parts, and each part extends eight classes of 64 parts
    let named_classes = repeat_text(256, |name_index| format!("class Step{name_index} : Whole {{ }}\n"));
    let base_names = (0..8)
        .map(|name_index| format!("Base{name_index}"))
        .collect::<Vec<_>>()
        .join(", ");

    // write the parts of the class and of its base classes. the reader keeps the first parts of a type, so the one with
    // the method comes first
    let whole_parts = repeat_text(64, |_| format!("partial class Whole : {base_names} {{ }}\n"));
    let base_parts = repeat_text(512, |name_index| {
        format!("partial class Base{} {{ }}\n", name_index % 8)
    });
    let class_text =
        format!("{named_classes}partial class Whole {{ public static void Wait() {{ }} }}\n{whole_parts}{base_parts}");

    // the compiler brings in no member of a base type
    let static_usings = repeat_text(256, |name_index| format!("using static Step{name_index};\n"));
    let bare_calls = "Wait(); ".repeat(4000);
    let runner_text = format!("{static_usings}class Runner {{ void Run() {{ {bare_calls} }} }}\n");
    let read_result = read_in_time(
        "quality",
        &[("src/Runner.cs", &runner_text), ("src/Steps.cs", &class_text)],
    );
    assert!(list_calls(&read_result, "src/Runner.cs").is_empty());
}

#[test]
fn compares_a_limited_number_of_extension_methods() {
    // write very many classes with one method name in 64 namespaces
    let class_text = repeat_text(8000, |name_index| {
        let namespace_index = name_index % 64;
        format!(
            "namespace Part{namespace_index} {{ static class Step{name_index} {{ public static void Run(this Row row, int id) {{ }} }} }}\n"
        )
    });

    // split the classes between two files
    let (first_classes, last_classes) = class_text.split_at(class_text.len() / 2);
    let (cut_line, last_classes) = last_classes.split_once('\n').unwrap_or_default();
    let first_classes = format!("{first_classes}{cut_line}\n");

    // no method extends the value of the calls, and every one has the called name
    let using_lines = repeat_text(64, |name_index| format!("using Part{name_index};\n"));
    let extension_calls = "order.Run(1); ".repeat(2000);
    let runner_text = format!(
        "{using_lines}class Order {{ }}\nclass Row {{ }}\nclass Runner {{ void Go(Order order) {{ {extension_calls} }} }}\n"
    );
    read_in_time(
        "quality",
        &[
            ("src/Runner.cs", &runner_text),
            ("src/First.cs", &first_classes),
            ("src/Last.cs", last_classes),
        ],
    );
}

#[test]
fn steps_through_a_limited_number_of_namespaces_for_a_dotted_name() {
    // sixteen namespaces of 32 names stand side by side
    let inner_names = (0..31)
        .map(|name_index| format!("Part{name_index}"))
        .collect::<Vec<_>>()
        .join(".");
    let namespace_lines = repeat_text(16, |name_index| {
        format!("namespace Outer{name_index}.{inner_names} {{ class Row {{ }} }}\n")
    });

    // name a type of every inner namespace in very many fields
    let dotted_fields = repeat_text(2000, |name_index| {
        format!("Part{}.Step{name_index} step{name_index}; ", name_index % 31)
    });
    let source_text = format!("{namespace_lines}class Runner {{ {dotted_fields} }}\n");
    read_in_time("quality", &[("src/Runner.cs", &source_text)]);
}

#[test]
fn goes_on_from_the_enclosing_namespace_alone() {
    // each name can go on from any of 32 namespaces, and the names of all of them are equal
    let enclosing_namespace = ["Part"; 32].join(".");
    let dotted_fields = repeat_text(2000, |name_index| format!("Part.Step{name_index} step{name_index}; "));
    let source_text = format!("namespace {enclosing_namespace};\nclass Runner {{ {dotted_fields} }}\n");
    read_in_time("quality", &[("src/Runner.cs", &source_text)]);
}

#[test]
fn finds_the_type_of_a_static_using_once() {
    // no file declares the types that the usings name, and another class nests the type of each field
    let long_namespace = ["Part"; 32].join(".");
    let static_usings = repeat_text(32, |name_index| {
        format!("using static {long_namespace}.Step{name_index};\n")
    });
    let nested_classes = repeat_text(4000, |name_index| format!("class Row{name_index} {{ }} "));
    let named_fields = repeat_text(4000, |name_index| format!("Row{name_index} row{name_index}; "));
    let runner_text = format!("{static_usings}class Runner {{ {named_fields} }}\n");
    read_in_time(
        "quality",
        &[
            ("src/Runner.cs", &runner_text),
            (
                "src/Rows.cs",
                &format!("namespace {long_namespace};\nclass Rows {{ {nested_classes} }}\n"),
            ),
        ],
    );
}

#[test]
fn stops_at_a_name_that_very_many_types_have() {
    // every file sees 200 namespaces, and each of them declares the class of the fields 64 times
    let project_usings = repeat_text(200, |name_index| format!("global using Part{name_index};\n"));
    let class_text = repeat_text(200, |name_index| {
        let equal_classes = "class Row { } ".repeat(64);
        format!("namespace Part{name_index} {{ {equal_classes} }}\n")
    });

    // very many files name it
    let file_paths: Vec<String> = (0..2500)
        .map(|file_index| format!("src/Runner{file_index}.cs"))
        .collect();
    let mut source_files: Vec<(&str, &str)> = file_paths
        .iter()
        .map(|file_path| (file_path.as_str(), "class Runner { Row row; }"))
        .collect();
    source_files.extend([
        ("src/App.csproj", "<Project />"),
        ("src/Usings.cs", &project_usings),
        ("src/Rows.cs", &class_text),
    ]);
    read_in_time("quality", &source_files);
}

#[test]
fn reads_the_modifiers_of_a_line_once() {
    let field_names = vec!["name"; 60_000].join(", ");
    let source_text = format!("class Visit {{ int {field_names}; }}\n");
    read_in_time("quality", &[("src/Visit.cs", &source_text)]);
}

#[test]
fn ends_a_limited_number_of_joined_tasks() {
    // one list holds very many tasks, and very many calls wait for all of them
    let named_tasks = repeat_text(400, |name_index| format!("var load{name_index} = load; "));
    let listed_tasks = vec!["load"; 10_000].join(", ");
    let joining_calls = "await Task.WhenAll(loads); ".repeat(2000);
    let reader_text = format!(
        "using System.Threading.Tasks;\nclass Visits {{ async Task Read(Task load) {{ {named_tasks}var loads = new[] {{ {listed_tasks} }}; {joining_calls} }} }}\n"
    );
    read_in_time("performance", &[("src/Visits.cs", &reader_text)]);
}

#[test]
fn looks_a_limited_number_of_names_up_for_a_package() {
    // the type of the called value has a very long name
    let project_text = "<Project Sdk=\"Microsoft.NET.Sdk\"><ItemGroup><PackageReference Include=\"Dapper\" Version=\"2.1.0\" /></ItemGroup></Project>";
    let long_name = vec!["Part"; 3000].join(".");
    let step_calls = "step.Run(); ".repeat(4000);
    let runner_text = format!("class Runner {{ void Go() {{ var step = new {long_name}(); {step_calls} }} }}\n");
    read_in_time(
        "upgrades",
        &[("src/App.csproj", project_text), ("src/Runner.cs", &runner_text)],
    );
}

#[test]
fn looks_a_name_up_once_in_each_part() {
    // each field has the type that another class nests, so no part of the class around the field has it
    let nested_classes = repeat_text(8000, |name_index| format!("class Step{name_index} {{ }} "));
    let named_fields = repeat_text(8000, |name_index| format!("Step{name_index} step{name_index}; "));
    let empty_parts = "partial class Runner { }\n".repeat(63);
    let runner_text = format!("{empty_parts}partial class Runner {{ {named_fields} }}\n");
    read_in_time(
        "quality",
        &[
            ("src/Runner.cs", &runner_text),
            ("src/Steps.cs", &format!("class Steps {{ {nested_classes} }}\n")),
        ],
    );
}

#[test]
fn asks_a_limited_number_of_types_for_a_value_name() {
    // each capitalized value has the name of a type of the file
    let named_classes = repeat_text(8000, |name_index| format!("class A{name_index}{{}}\n"));
    let static_calls = repeat_text(8000, |name_index| format!("F(A{name_index}.Id);"));
    let source_text = format!("{named_classes}class Runner {{ void Go() {{ {static_calls} }} }}\n");
    read_in_time("quality", &[("src/Runner.cs", &source_text)]);
}

#[test]
fn reads_a_namespace_with_very_many_names_as_none() {
    // the read keeps the full name of each namespace around another one, so it reads at most 32 names. a class of no
    // namespace needs no using
    let runner_file = ("src/Runner.cs", "class Runner { Visit visit; }\n");
    for (name_count, expected_references) in [(32, Vec::new()), (33, vec!["src/Visit.cs"])] {
        let long_namespace = vec!["Part"; name_count].join(".");
        let visit_text = format!("namespace {long_namespace};\npublic class Visit {{ }}\n");
        let read_result = read_in_time("quality", &[runner_file, ("src/Visit.cs", &visit_text)]);
        assert_eq!(list_references(&read_result, runner_file.0), expected_references);
    }
}

#[test]
fn asks_each_part_of_an_address_once() {
    // each address holds the one before it twice, so a search that asks a part again doubles its work with each line
    let address_lines = repeat_text(400, |name_index| {
        format!(
            "        var link{} = new Uri(link{name_index}, link{name_index});\n",
            name_index + 1
        )
    });

    // send a request to the last address
    let client_text = format!(
        "using System.Net.Http;\npublic class Client(HttpClient httpClient)\n{{\n    public Task Send(string path)\n    {{\n        var link0 = new Uri(\"https://example.com\");\n{address_lines}        return httpClient.GetAsync(new Uri(link400, path));\n    }}\n}}\n"
    );
    read_in_time("security", &[("src/Client.cs", &client_text)]);
}

#[test]
fn searches_a_name_once_for_many_queries() {
    // every query leads to the call with the long name, which could say that its result is safe or limited
    let called_name = "Load".repeat(40_000);
    let many_queries = "connection.Query(text); ".repeat(4000);
    let reader_text = format!(
        "using Dapper;\nusing Microsoft.Data.SqlClient;\npublic class Visits(SqlConnection connection, Store store)\n{{\n    public void Read(string name)\n    {{\n        var text = store.{called_name}(name);\n        {many_queries}\n    }}\n}}\n"
    );

    // read the file for both kinds that look at the text
    for inspection_kind in ["performance", "security"] {
        read_in_time(inspection_kind, &[("src/Visits.cs", &reader_text)]);
    }
}

#[test]
fn takes_a_limited_number_of_looks_at_nested_addresses() {
    // each address is the address before it or one of many texts. every text has so many parts that a search through it
    // runs to the limit
    let long_text = vec!["path"; 254].join(" + ");
    let text_choices = "isOpen ? text : ".repeat(50);
    let address_lines = repeat_text(120, |name_index| {
        format!(
            "        var link{} = isOpen ? new Uri(link{name_index}) : {text_choices}text;\n",
            name_index + 1
        )
    });

    // send very many requests to the last address
    let many_requests = "httpClient.GetAsync(link120); ".repeat(4000);
    let client_text = format!(
        "using System.Net.Http;\npublic class Client(HttpClient httpClient)\n{{\n    public void Send(string path, bool isOpen)\n    {{\n        var text = \"visits\" + {long_text};\n        var link0 = text;\n{address_lines}        {many_requests}\n    }}\n}}\n"
    );
    read_in_time("security", &[("src/Client.cs", &client_text)]);
}
