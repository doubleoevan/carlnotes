//! Checks the structure candidates of a Quality read: long functions and deeply nested statements.

use crate::support::{list_checks, read_files};

/// Lists the checks of one C# file in a Quality read.
fn list_structure_checks(source_text: &str) -> Vec<String> {
    let file_path = "src/Visits.cs";
    list_checks(&read_files("quality", &[(file_path, source_text)]), file_path)
}

#[test]
fn reports_each_kind_of_long_function() {
    let blank_lines = "\n".repeat(80);
    for (function_text, function_name) in [
        ("void Run() {BODY}", "MethodDeclaration"),
        ("public Visits() {BODY}", "ConstructorDeclaration"),
        ("~Visits() {BODY}", "DestructorDeclaration"),
        (
            "public static Visits operator +(Visits a, Visits b) {BODY}",
            "OperatorDeclaration",
        ),
        (
            "public static implicit operator int(Visits a) {BODY}",
            "OperatorDeclaration",
        ),
        ("int Count { get {BODY} }", "PropertyAccessor"),
        ("int this[int hour] { get {BODY} }", "PropertyAccessor"),
    ] {
        // a function of 81 lines is over the limit, and one of 80 lines is not
        let class_text = format!("class Visits {{ {function_text} }}\n");
        let long_text = class_text.replace("BODY", &blank_lines);
        assert_eq!(
            list_structure_checks(&long_text),
            [format!("functionStructure:1 {function_name}")]
        );
        assert!(list_structure_checks(&class_text.replace("BODY", &blank_lines[1..])).is_empty());
    }
}

#[test]
fn reports_a_long_local_function_and_no_long_list_of_statements() {
    // the statements of a program have no function, and a lambda belongs to the code around it
    let registration_lines = "builder.Services.AddScoped<VisitService>();\n".repeat(120);
    let program_text = format!("var builder = WebApplication.CreateBuilder(args);\n{registration_lines}");
    let route_text = format!("app.MapGroup(\"/visits\", routes => {{\n{registration_lines}}});\n");
    assert!(list_structure_checks(&program_text).is_empty());
    assert!(list_structure_checks(&route_text).is_empty());

    // a local function of a program is a function of its own
    let local_text = format!("{program_text}void Seed() {{\n{registration_lines}}}\n");
    assert_eq!(
        list_structure_checks(&local_text),
        ["functionStructure:122 LocalFunction"]
    );
}

#[test]
fn reports_the_fourth_level_of_statements() {
    let three_levels =
        "class Visits { void Run() {\nforeach (var a in b) {\nif (a) {\nwhile (c) {\nBODY\n}\n}\n}\n} }\n";
    assert!(list_structure_checks(&three_levels.replace("BODY", "Run();")).is_empty());
    for (statement_text, statement_name) in [
        ("if (d) { }", "IfStatement"),
        ("for (;;) { }", "ForStatement"),
        ("do { } while (d);", "DoWhileStatement"),
        ("switch (d) { }", "SwitchStatement"),
        ("var e = d switch { _ => 1 };", "SwitchExpression"),
        ("try { } finally { }", "TryStatement"),
        ("using (d) { }", "UsingStatement"),
        ("lock (d) { }", "LockStatement"),
    ] {
        assert_eq!(
            list_structure_checks(&three_levels.replace("BODY", statement_text)),
            [format!("functionStructure:5 {statement_name}")]
        );
    }
}

#[test]
fn counts_a_chain_of_conditions_or_of_usings_as_one_level() {
    let chain_text = "class Visits { void Run() {\nif (a) { }\nelse if (b) { }\nelse if (c) { }\nelse if (d) { }\nusing (a)\nusing (b)\nusing (c)\nusing (d) { }\n} }\n";
    assert!(list_structure_checks(chain_text).is_empty());

    // the statements inside a chain nest as usual
    let nested_text = "class Visits { void Run() {\nif (a) { }\nelse if (b) {\nforeach (var c in b) {\nwhile (c) {\nif (d) { }\n}\n}\n}\n} }\n";
    assert_eq!(list_structure_checks(nested_text), ["functionStructure:6 IfStatement"]);
}
