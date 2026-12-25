//! Links the files of a language whose names and values have declared types. A file's declarations and uses are facts
//! that the read links once it knows every file.

// the facts of one file and the builder that a reader gives them to
pub mod fact_builder;
pub mod facts;
pub mod packed_facts;

// what the files of a read declare
pub mod declarations;
pub mod declared_names;
pub mod link_index;
pub mod project_types;

// what the names and the operations of one file resolve to
pub mod file_links;
pub mod file_scope;
pub mod value_types;
pub mod value_typing;

// the rule lists, the checks and the package uses
pub mod check_candidates;
pub mod linked_rules;
pub mod package_uses;
pub mod performance_checks;
pub mod security_checks;

use tree_sitter::Node;

use crate::name_table::FactId;
use crate::syntax_tree::to_line;
use crate::typed_languages::facts::to_fact_id;

/// Limits how deep a written type's arguments nest before the reader stops reading them.
pub const MAXIMUM_TYPE_DEPTH: usize = 6;

/// Returns a text without its spaces and line breaks. A dotted name can break across lines.
pub fn strip_whitespace(text: &str) -> String {
    text.chars().filter(|character| !character.is_whitespace()).collect()
}

/// Returns a node's line as a fact.
pub fn to_line_id(node: Node<'_>) -> FactId {
    to_fact_id(to_line(node))
}
