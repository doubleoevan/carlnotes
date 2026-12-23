//! Numbers the fields of the Rust grammar that every path and every call reads. A lookup by name compares the name with
//! each field of the grammar.

use std::sync::LazyLock;

use ast_grep_core::tree_sitter::LanguageExt;

use crate::language::SyntaxLanguage;

/// Holds the number of the arguments of a call.
pub(super) static ARGUMENTS: LazyLock<u16> = LazyLock::new(|| to_field_id("arguments"));

/// Holds the number of the method or the field after a dot.
pub(super) static FIELD: LazyLock<u16> = LazyLock::new(|| to_field_id("field"));

/// Holds the number of the function that a call names.
pub(super) static FUNCTION: LazyLock<u16> = LazyLock::new(|| to_field_id("function"));

/// Holds the number of the last name of a path.
pub(super) static NAME: LazyLock<u16> = LazyLock::new(|| to_field_id("name"));

/// Holds the number of the path before the last name.
pub(super) static PATH: LazyLock<u16> = LazyLock::new(|| to_field_id("path"));

/// Holds the number of the value before a dot.
pub(super) static VALUE: LazyLock<u16> = LazyLock::new(|| to_field_id("value"));

/// Finds a field's number. Zero numbers no field, so a lookup with it finds no child.
fn to_field_id(field_name: &str) -> u16 {
    let language = SyntaxLanguage::Rust.to_grammar().get_ts_language();
    language.field_id_for_name(field_name).map_or(0, Into::into)
}
