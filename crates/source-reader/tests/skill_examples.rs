//! Checks which expressions a Skill's example may hold.

use std::collections::BTreeMap;

use serde::Deserialize;
use source_reader::skill_examples::{MAXIMUM_EXAMPLE_BYTES, SkillExample};

/// Holds Go expressions by their forms. The public checker of `carlnotes/skills` has a copy of the list.
#[derive(Deserialize)]
struct GoExamples {
    /// Holds the expressions that an example may hold.
    accepted: BTreeMap<String, String>,
    /// Holds the expressions that no example may hold.
    refused: BTreeMap<String, String>,
}

/// Checks an expression in the grammar of a registry or a language.
fn is_valid_example(grammar_key: &str, example_expression: &str) -> bool {
    let skill_example = SkillExample {
        grammar_key,
        example_expression,
    };
    skill_example.has_valid_expression()
}

#[test]
fn accepts_only_complete_expressions_of_each_language() {
    for (grammar_key, package_call) in [
        ("go", "pkg.Parse(1 + 2)"),
        ("pypi", "pkg.parse(1 + 2)"),
        ("cargo", "pkg::parse(1 + 2)"),
        ("nuget", "Acme.Text.Parse(1 + 2)"),
        ("maven", "new Parser(1 + 2)"),
        ("kotlin", "Parser(1 + 2)"),
        ("composer", "new \\Acme\\Parser(1 + 2)"),
        ("rubygems", "Acme::Parser.new(1 + 2)"),
        ("swift", "Acme.Parser.make(1 + 2)"),
    ] {
        assert!(is_valid_example(grammar_key, package_call), "{grammar_key}");
        let unfinished_call = package_call.trim_end_matches(')');
        assert!(!is_valid_example(grammar_key, unfinished_call), "{grammar_key}");
    }
    assert!(!is_valid_example("unknown", "1 + 2"));
}

#[test]
fn a_go_expression_holds_only_uses_of_its_package() {
    let go_examples: GoExamples = serde_json::from_str(include_str!("fixtures/go-examples.json")).unwrap();
    for (form_description, go_expression) in &go_examples.accepted {
        assert!(
            is_valid_example("go", go_expression),
            "refused {form_description}: {go_expression}"
        );
    }

    // name each refused expression that passes
    for (form_description, go_expression) in &go_examples.refused {
        assert!(
            !is_valid_example("go", go_expression),
            "accepted {form_description}: {go_expression}"
        );
    }
}

#[test]
fn refuses_an_expression_over_the_limit() {
    let to_call_with_bytes =
        |byte_count: usize| format!("pkg.Parse(\"{}\")", "a".repeat(byte_count - "pkg.Parse(\"\")".len()));
    assert!(is_valid_example("go", &to_call_with_bytes(MAXIMUM_EXAMPLE_BYTES)));
    assert!(!is_valid_example("go", &to_call_with_bytes(MAXIMUM_EXAMPLE_BYTES + 1)));
}

#[test]
fn accepts_the_deepest_expression_within_the_limit() {
    let parenthesis_count = (MAXIMUM_EXAMPLE_BYTES - "pkg.Size".len()) / 2;
    let nested_expression = format!(
        "{}pkg.Size{}",
        "(".repeat(parenthesis_count),
        ")".repeat(parenthesis_count)
    );
    assert!(is_valid_example("go", &nested_expression));
}
