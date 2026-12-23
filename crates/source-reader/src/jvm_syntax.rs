//! Reads Java and Kotlin files. A file's symbols are complete at once. Its declarations and uses are facts that the
//! read links once it knows every file.

// the facts of one file, the readers that build them and the file's symbols
mod both_readers;
pub mod fact_builder;
pub mod facts;
pub mod java_reader;
pub mod kotlin_reader;
pub mod names;
pub mod packed_facts;
pub mod symbols;

// what the files of a read declare
pub mod declarations;
pub mod declared_names;
pub mod link_index;
pub mod project_types;
pub mod selected_files;

// what the names and the uses of one file resolve to
pub mod file_links;
pub mod file_scope;
pub mod value_types;
pub mod value_typing;

// the rule lists, the checks and the package uses
pub mod check_candidates;
pub mod linked_rules;
pub mod package_uses;
pub mod performance_checks;
pub mod rule_files;
pub mod security_checks;

use tree_sitter::Node;

use crate::jvm_syntax::fact_builder::FactBuilder;
use crate::jvm_syntax::facts::{FactId, FetchMode, JvmAnnotation, JvmFileFacts, NO_FACT, to_fact_id};
use crate::jvm_syntax::java_reader::read_java;
use crate::jvm_syntax::kotlin_reader::read_kotlin;
use crate::jvm_syntax::names::JvmNames;
use crate::language::SyntaxLanguage;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_line, to_text};

/// Limits the nodes that a search below one node visits.
const MAXIMUM_SEARCHED_NODES: usize = 256;

/// Limits the characters of an annotation's literal that the facts keep.
const MAXIMUM_LITERAL_LENGTH: usize = 120;

/// Limits how deep a written type's arguments nest before the reader stops reading them.
pub const MAXIMUM_TYPE_DEPTH: usize = 6;

/// Reads a parsed Java or Kotlin file's declarations and uses.
pub fn read_jvm_facts(
    root_node: Node<'_>,
    source_text: &str,
    language: SyntaxLanguage,
    jvm_names: &JvmNames,
) -> JvmFileFacts {
    if language == SyntaxLanguage::Kotlin {
        read_kotlin(root_node, source_text, jvm_names)
    } else {
        read_java(root_node, source_text, jvm_names)
    }
}

/// Returns a text without its spaces and line breaks. A dotted name can break across lines.
pub fn strip_whitespace(text: &str) -> String {
    text.chars().filter(|character| !character.is_whitespace()).collect()
}

/// Returns the text inside a string literal's quotes, or nothing for a string that holds a changing part.
pub fn to_literal_text<'text>(string_node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let mut cursor = string_node.walk();
    let has_changing_part = string_node.named_children(&mut cursor).any(|part_node| {
        matches!(
            part_node.kind(),
            "interpolated_identifier" | "interpolated_expression" | "string_interpolation"
        )
    });
    if has_changing_part {
        return None;
    }

    // drop one quote or three from each end
    let quoted_text = to_text(string_node, source_text);
    let quote_length = if quoted_text.starts_with("\"\"\"") {
        3
    } else {
        1
    };
    quoted_text.get(quote_length..quoted_text.len().checked_sub(quote_length)?)
}

/// Finds the first string literal at or below a node and returns the text inside its quotes.
pub fn find_literal_text<'text>(literal_node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    SyntaxWalk::new(literal_node)
        .take(MAXIMUM_SEARCHED_NODES)
        .find_map(|walk_step| match walk_step {
            WalkStep::Enter(found_node) if found_node.kind() == "string_literal" => Some(found_node),
            _ => None,
        })
        .and_then(|string_node| to_literal_text(string_node, source_text))
}

/// Reads the facts of one annotation from its name and its arguments.
pub fn to_annotation(
    fact_builder: &mut FactBuilder<'_>,
    annotation_node: Node<'_>,
    annotation_name: &str,
    arguments_node: Option<Node<'_>>,
    source_text: &str,
) -> JvmAnnotation {
    let arguments_text = arguments_node.map_or("", |arguments_node| to_text(arguments_node, source_text));
    let literal_text = arguments_node
        .and_then(|arguments_node| find_literal_text(arguments_node, source_text))
        .filter(|literal_text| literal_text.len() <= MAXIMUM_LITERAL_LENGTH);

    // read how a relation fetches from the one argument that says so
    let fetch_mode = if arguments_text.contains("EAGER") {
        FetchMode::Eager
    } else if arguments_text.contains("LAZY") {
        FetchMode::Lazy
    } else {
        FetchMode::Unset
    };
    JvmAnnotation {
        name: fact_builder.intern(&strip_whitespace(annotation_name)),
        line: to_line_id(annotation_node),
        literal_id: literal_text.map_or(NO_FACT, |literal_text| fact_builder.intern(literal_text)),
        fetch_mode,
        has_join_fetch: has_join_fetch(arguments_text),
    }
}

/// Says whether a query's text fetches a relation with its rows.
fn has_join_fetch(arguments_text: &str) -> bool {
    let mut query_words = arguments_text
        .split(|character: char| !character.is_alphanumeric())
        .filter(|query_word| !query_word.is_empty());

    // find the two words next to each other in any case
    let mut previous_word = "";
    query_words.any(|query_word| {
        let is_join_fetch = previous_word.eq_ignore_ascii_case("join") && query_word.eq_ignore_ascii_case("fetch");
        previous_word = query_word;
        is_join_fetch
    })
}

/// Returns a node's line as a fact.
pub fn to_line_id(node: Node<'_>) -> FactId {
    to_fact_id(to_line(node))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_a_join_fetch_in_any_case_and_across_lines() {
        // find the two words in capitals and across a line break
        assert!(has_join_fetch("(\"select o from Order o JOIN FETCH o.items\")"));
        assert!(has_join_fetch(
            "(\"\"\"select o from Order o\n left join\n fetch o.items\"\"\")"
        ));

        // find no fetch in a plain join and in two words that are apart
        assert!(!has_join_fetch("(\"select o from Order o join o.items i\")"));
        assert!(!has_join_fetch("(\"select fetch, join from words\")"));
    }
}
