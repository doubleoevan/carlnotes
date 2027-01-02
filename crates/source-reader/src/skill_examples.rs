//! Checks the expression of a Skill's example as syntax, without loading a package or running code.

mod go_expressions;

use crate::language::SyntaxLanguage;
use crate::skill_examples::go_expressions::is_allowed_go_expression;
use crate::swift_syntax::parse_swift;
use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

/// Limits the bytes of an expression.
pub const MAXIMUM_EXAMPLE_BYTES: usize = 4096;

/// Holds an expression and the key of its grammar.
#[derive(Clone, Copy, Debug)]
pub struct SkillExample<'text> {
    /// Names the grammar by the package's registry, or by the language if the registry has several languages.
    pub grammar_key: &'text str,
    /// Holds the text of the expression.
    pub example_expression: &'text str,
}

impl SkillExample<'_> {
    /// Checks that the expression is complete, and that a Go expression has only allowed forms.
    pub fn has_valid_expression(self) -> bool {
        let example_expression = self.example_expression;
        if example_expression.is_empty()
            || example_expression.len() > MAXIMUM_EXAMPLE_BYTES
            || example_expression.contains(['\r', '\n'])
        {
            return false;
        }

        // wrap the expression in the code that makes a whole file
        let Some((syntax_language, code_before_expression, code_after_expression)) =
            to_expression_wrapper(self.grammar_key)
        else {
            return false;
        };
        let source_text = format!("{code_before_expression}{example_expression}{code_after_expression}");

        // parse the code as a file of an Inspection
        let parse_result = if syntax_language == SyntaxLanguage::Swift {
            parse_swift(&source_text)
        } else {
            parse_source(&source_text, syntax_language, PARSE_TIME_LIMIT)
        };
        let Ok(syntax_root) = parse_result else {
            return false;
        };

        // require a complete syntax tree, and a Go expression that has only allowed forms
        let root_node = to_tree(&syntax_root).root_node();
        !root_node.has_error()
            && (syntax_language != SyntaxLanguage::Go || is_allowed_go_expression(root_node, &source_text))
    }
}

/// Returns the language of a grammar, and the code before and after an expression in a whole file.
fn to_expression_wrapper(grammar_key: &str) -> Option<(SyntaxLanguage, &'static str, &'static str)> {
    let expression_wrapper = match grammar_key {
        "pypi" => (SyntaxLanguage::Python, "value = (", ")"),
        "go" => (SyntaxLanguage::Go, "package main\nvar value = (", ")\n"),
        "cargo" => (SyntaxLanguage::Rust, "fn main(){let value = (", ");}"),
        "kotlin" => (SyntaxLanguage::Kotlin, "val value = (", ")\n"),
        "maven" => (SyntaxLanguage::Java, "class Proof { Object value = (", "); }"),
        "nuget" => (SyntaxLanguage::CSharp, "class Proof { object value = (", "); }"),
        "composer" => (SyntaxLanguage::Php, "<?php $value = (", ");"),
        "rubygems" => (SyntaxLanguage::Ruby, "value = (", ")"),
        "swift" => (SyntaxLanguage::Swift, "let value = (", ")\n"),
        _ => return None,
    };
    Some(expression_wrapper)
}
