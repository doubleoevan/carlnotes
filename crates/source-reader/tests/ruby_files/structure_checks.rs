//! Checks the length and the nesting of Ruby methods.

use crate::projects::SERVICE_PATH;
use crate::support::{list_checks, read_files};

/// Reads one file for a Quality inspection and lists its candidates.
fn list_quality_checks(service_text: &str) -> Vec<String> {
    let source_files = [("Gemfile", "gem \"rails\", \"~> 8.0\"\n"), (SERVICE_PATH, service_text)];
    list_checks(&read_files("quality", &source_files), SERVICE_PATH)
}

/// Writes a method that nests three statements around another one.
fn to_nested_method(inner_statement: &str) -> String {
    format!(
        "def load(rows)\nif rows\nrows.each do |row|\nrow.items.select {{ |item|\nwhile item\n{inner_statement}\nend\n}}\nend\nend\nend\n"
    )
}

#[test]
fn finds_a_long_method_and_counts_its_blocks() {
    // make the body of each method one line too long
    let long_body = "\n".repeat(80);
    for (code_start, code_end, expected_checks) in [
        ("def load", "end", vec!["functionStructure:2 MethodDefinition"]),
        (
            "class Page; def self.load",
            "end; end",
            vec!["functionStructure:2 ClassMethodDefinition"],
        ),
        (
            "class Page; def load; rows.each do |row|",
            "end; end; end",
            vec!["functionStructure:2 MethodDefinition"],
        ),
        ("Rails.application.routes.draw do", "end", vec![]),
    ] {
        let service_text = format!("# a page\n{code_start}{long_body}{code_end}\n");
        assert_eq!(list_quality_checks(&service_text), expected_checks, "{code_start}");

        // expect nothing for one line less, which is short enough
        let short_text = service_text.replacen("\n\n", "\n", 1);
        assert_eq!(list_quality_checks(&short_text), Vec::<String>::new());
    }
}

#[test]
fn finds_the_fourth_level_of_nested_statements() {
    for (inner_statement, syntax_name) in [
        ("if item\nend", "IfStatement"),
        ("unless item\nend", "UnlessStatement"),
        ("until item\nend", "UntilStatement"),
        ("for part in item\nend", "ForStatement"),
        ("case item\nwhen 1\nend", "CaseStatement"),
        ("case item\nin { name: }\nend", "CaseStatement"),
        ("begin\nitem\nrescue IOError\nend", "BeginStatement"),
        ("item.open do |file|\nend", "Block"),
    ] {
        let expected_check = format!("functionStructure:6 {syntax_name}");
        assert_eq!(
            list_quality_checks(&to_nested_method(inner_statement)),
            [expected_check]
        );
    }

    // expect nothing for a statement on one line, and for a chain of conditions, which stays on one level
    for inner_statement in ["item.close if item", "item ? 1 : 2", "item.map { |part| part }"] {
        assert_eq!(
            list_quality_checks(&to_nested_method(inner_statement)),
            Vec::<String>::new()
        );
    }
    let chain_text =
        "def load(row)\nif row.late?\nelsif row.open?\nelsif row.lost?\nelsif row.closed?\nelse\nend\nend\n";
    assert_eq!(list_quality_checks(chain_text), Vec::<String>::new());
}

#[test]
fn leaves_out_the_blocks_that_no_method_holds() {
    let nested_blocks = "namespace :admin do\n".repeat(6) + "if true\nend\n" + &"end\n".repeat(6);
    assert_eq!(list_quality_checks(&nested_blocks), Vec::<String>::new());

    // count the levels of a method from its own start
    let method_text = nested_blocks.replace("if true\nend\n", &to_nested_method("if item\nend"));
    assert_eq!(list_quality_checks(&method_text), ["functionStructure:12 IfStatement"]);
}
