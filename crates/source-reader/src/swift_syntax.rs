//! Reads Swift files as syntax.

use ast_grep_core::AstGrep;

use crate::language::SyntaxLanguage;
use crate::read_result::UnreadReason;
use crate::swift_syntax::swift_parse_text::prepare_swift_text;
use crate::syntax_tree::{PARSE_TIME_LIMIT, SyntaxDocument, parse_source};
use crate::typed_languages::fact_builder::starts_with_uppercase;

// the text that the grammar reads, and its tokens
pub mod swift_parse_text;
pub mod swift_tokens;

// what one file declares and does
mod argument_labels;
mod nested_types;
mod node_kinds;
pub mod swift_reader;

// what the files of a read declare together, and what the names and the calls of a file lead to
pub(crate) mod function_inputs;
mod outside_extensions;
mod outside_members;
mod platform_members;
pub mod settled_names;
// Link uses to the visible declarations after the last file.
pub(crate) mod swift_links;
pub mod swift_names;
mod type_names;
mod used_members;
pub mod value_lists;

// the whole read
mod package_calls;
pub mod swift_file_reader;

#[cfg(test)]
mod described_facts;

/// Starts a written type that is the path to a member, as in `let client = APIClient.shared`. The property has the type
/// of the member. No written type can start so.
pub(crate) const VALUE_PATH_MARK: &str = "=";

/// Names the type of a function. Its first type argument is the type of the result, and the types of the parameters
/// follow. No written type can have this name.
pub(crate) const FUNCTION_TYPE_NAME: &str = "->";

/// Names every initializer of a type.
const INITIALIZER_NAME: &str = "init";

/// Names what the brackets after a value read.
const SUBSCRIPT_NAME: &str = "subscript";

/// Says whether a name is the one of a type, which starts in upper case. A type for internal use can have a mark before
/// it, as `_Storage` does.
fn is_type_text(name: &str) -> bool {
    starts_with_uppercase(name.trim_start_matches('_'))
}

/// Parses a Swift file. The tree holds a prepared text, whose bytes and lines stand where the file has them. So a
/// reader takes the text of a node from the file itself.
pub fn parse_swift(source_text: &str) -> Result<AstGrep<SyntaxDocument>, UnreadReason> {
    parse_source(
        &prepare_swift_text(source_text),
        SyntaxLanguage::Swift,
        PARSE_TIME_LIMIT,
    )
}
