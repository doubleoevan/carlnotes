//! Holds what a name stands for in a Rust file and what the text of a name or a path says by itself.

use super::file_links::ItemPath;
use crate::import_resolver::rust_modules::RustModule;

/// Lists the names that every Rust file can use with no declaration. None of them is an import.
const STANDARD_NAMES: [&str; 12] = [
    // the crates that the toolchain ships
    "std",
    "core",
    "alloc",
    "proc_macro",
    "test",
    "Self",
    // the namespaces of tool attributes and lints
    "clippy",
    "rustfmt",
    "rustdoc",
    "miri",
    "rust_analyzer",
    "diagnostic",
];

/// Lists the primitive types. A path such as `u32::MAX` starts with one.
const PRIMITIVE_TYPES: [&str; 17] = [
    "bool", "char", "str", "u8", "u16", "u32", "u64", "u128", "usize", "i8", "i16", "i32", "i64", "i128", "isize",
    "f32", "f64",
];

/// Lists the names of the standard prelude that a call or a path can start with.
const PRELUDE_NAMES: [&str; 22] = [
    // the types and their variants
    "Option",
    "Some",
    "None",
    "Result",
    "Ok",
    "Err",
    "Vec",
    "String",
    "Box",
    // the traits that paths name
    "ToString",
    "ToOwned",
    "Clone",
    "Default",
    "From",
    "Into",
    "TryFrom",
    "TryInto",
    "Iterator",
    "IntoIterator",
    "FromIterator",
    "AsRef",
    // the one function
    "drop",
];

/// Says what a bound name stands for.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) enum BindingKind {
    /// Stands for the value of a `let`, a parameter or a pattern.
    #[default]
    Variable,
    /// Stands for a function, a constant or a static of the file itself.
    LocalValue,
    /// Stands for a macro of the file itself.
    LocalMacro,
    /// Stands for any other item of the file itself, such as a type.
    LocalItem,
    /// Stands for a module.
    Module(RustModule),
    /// Stands for an item that another selected file declares or exports again.
    Item(ItemPath),
    /// Stands for a path into a crate outside the selection.
    Crate,
}

/// Holds what a name stands for and what the checks know about its value.
#[derive(Clone, Debug, Default)]
pub(super) struct Binding {
    /// Says what the name stands for.
    pub binding_kind: BindingKind,
    /// Holds the path that the checks read: a crate's code name with the path inside it, or where a value comes from.
    pub qualified_path: String,
    /// Names the declared crate that the path belongs to, as its registry names it.
    pub package_name: Option<String>,
    /// Marks a value that a literal or a constant gives.
    pub is_constant: bool,
    /// Holds the text of a string literal or of the SQL that a query is built on.
    pub value_text: Option<String>,
    /// Marks a query with a row limit or a page.
    pub is_bounded: bool,
    /// Marks a text that is built from values.
    pub is_built_text: bool,
    /// Marks a command that starts a shell.
    pub is_shell: bool,
    /// Marks a shell command that already has the flag that takes a command line.
    pub has_shell_flag: bool,
}

/// Holds where a value comes from: the path that the checks read and its declared crate.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct ValueOrigin {
    /// Holds the crate's code name with the path inside it.
    pub qualified_path: String,
    /// Names the declared crate as its registry names it.
    pub package_name: Option<String>,
}

/// Says whether a name needs no declaration: a shipped crate, a primitive type or a prelude name.
pub(super) fn is_standard_name(name: &str) -> bool {
    STANDARD_NAMES.contains(&name) || PRIMITIVE_TYPES.contains(&name) || PRELUDE_NAMES.contains(&name)
}

/// Says whether a name starts as a crate or a module does. A type, a variant and a generic parameter start upper case.
pub(super) fn is_module_like(name: &str) -> bool {
    name.starts_with(|first: char| first.is_ascii_lowercase() || first == '_')
}

/// Says whether a name is written as a constant is: upper case letters, digits and underscores.
pub(super) fn is_constant_name(name: &str) -> bool {
    name.len() > 1
        && name
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
}

/// Says whether a path is a crate path or a path inside it.
pub(super) fn has_path_prefix(path: &str, path_prefix: &str) -> bool {
    path.strip_prefix(path_prefix)
        .is_some_and(|path_after_prefix| path_after_prefix.is_empty() || path_after_prefix.starts_with("::"))
}

/// Returns the path of the type or the function that a value comes from, without the constructor's name.
pub(super) fn to_origin_path(qualified_path: &str) -> &str {
    let mut origin_end = None;
    let mut segment_start = 0;

    // end the origin at the last segment that names a type
    for segment in qualified_path.split("::") {
        let segment_end = segment_start + segment.len();
        if segment.starts_with(|first: char| first.is_ascii_uppercase()) {
            origin_end = Some(segment_end);
        }
        segment_start = segment_end + 2;
    }

    // a path with no type is a function's path, which stays whole
    origin_end.map_or(qualified_path, |path_end| &qualified_path[..path_end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_what_needs_no_declaration() {
        assert!(["std", "u32", "Ok", "Vec", "clippy"].into_iter().all(is_standard_name));
        assert!(!["tokio", "Parcel", "store"].into_iter().any(is_standard_name));
    }

    #[test]
    fn ends_a_value_origin_at_its_type() {
        assert_eq!(
            to_origin_path("reqwest::blocking::Client::new"),
            "reqwest::blocking::Client"
        );
        assert_eq!(to_origin_path("sqlx::query"), "sqlx::query");
        assert_eq!(to_origin_path("PgPoolOptions::new::connect"), "PgPoolOptions");
    }

    #[test]
    fn reads_a_path_prefix_by_whole_segments() {
        assert!(has_path_prefix("std::fs::read", "std::fs"));
        assert!(has_path_prefix("sqlx", "sqlx"));
        assert!(!has_path_prefix("sqlx_core::query", "sqlx"));
    }
}
