//! Checks the length and the nesting of PHP functions.

use crate::projects::{COMPOSER_PATH, COMPOSER_TEXT, PAGE_PATH};
use crate::support::{list_checks, read_files};

/// Reads one file for a Quality inspection and lists its candidates.
fn list_quality_checks(page_text: &str) -> Vec<String> {
    let source_files = [(COMPOSER_PATH, COMPOSER_TEXT), (PAGE_PATH, page_text)];
    list_checks(&read_files("quality", &source_files), PAGE_PATH)
}

#[test]
fn finds_a_long_function_and_counts_its_closures() {
    // make the body of each function one line too long
    let long_body = "\n".repeat(80);
    for (page_start, page_end, expected_checks) in [
        (
            "function load() {",
            "}",
            &["functionStructure:2 FunctionDeclaration"][..],
        ),
        (
            "class Page { function load(): void {",
            "} }",
            &["functionStructure:2 MethodDeclaration"],
        ),
        (
            "class Page { function load(): void { run(function () {",
            "}); } }",
            &["functionStructure:2 MethodDeclaration"],
        ),
        ("Route::prefix('orders')->group(function () {", "});", &[]),
    ] {
        let page_text = format!("<?php\n{page_start}{long_body}{page_end}\n");
        assert_eq!(list_quality_checks(&page_text), expected_checks, "{page_start}");

        // expect nothing for one line less, which is short enough
        let short_text = page_text.replacen("\n\n", "\n", 1);
        assert_eq!(list_quality_checks(&short_text), Vec::<String>::new());
    }
}

#[test]
fn finds_the_fourth_level_of_nested_statements() {
    let to_nested_text = |inner_statement: &str| {
        format!(
            "<?php\nfunction load($rows) {{\nif ($rows) {{\nforeach ($rows as $row) {{\n$row->each(function ($item) {{\nwhile ($item) {{\n{inner_statement}\n}}\n}});\n}}\n}}\n}}\n"
        )
    };
    for (inner_statement, syntax_name) in [
        ("if ($item) {}", "IfStatement"),
        ("for (;;) {}", "ForStatement"),
        ("do {} while ($item);", "DoWhileStatement"),
        ("switch ($item) {}", "SwitchStatement"),
        ("$name = match ($item) { default => 1 };", "MatchExpression"),
        ("try {} catch (Exception $error) {}", "TryStatement"),
    ] {
        let expected_check = format!("functionStructure:7 {syntax_name}");
        assert_eq!(list_quality_checks(&to_nested_text(inner_statement)), [expected_check]);
    }

    // expect nothing for a chain of conditions, which stays on one level
    let chain_text = "<?php\nif ($a) {\n} elseif ($b) {\n} else if ($c) {\n} else if ($d) {\n} else if ($e) {\n}\n";
    assert_eq!(list_quality_checks(chain_text), Vec::<String>::new());
}
