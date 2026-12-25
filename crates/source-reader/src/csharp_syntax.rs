//! Reads C# files as syntax: what each file declares, what it calls and what the declared types of its values are.

// what the files of a read share, and the types that a page names
pub mod csharp_file_reader;
pub mod page_types;

// the walk of one file, the kinds of its nodes and the names that the walk acts on
pub mod async_names;
pub mod csharp_reader;
pub(crate) mod declaration_scanner;
mod name_marks;
pub mod name_roles;
mod node_kinds;
mod open_namespaces;

// the rule files with their lists of names
pub mod namespace_members;
pub mod performance_lists;
pub mod performance_rule;
pub mod rule_files;
pub mod security_lists;
pub mod security_rule;
pub mod value_type_lists;

// the type that a written name stands for
mod full_type_names;
pub mod project_names;
mod type_names;
mod types_in_scope;
pub mod visible_names;

// the member that an operation leads to and the type of its value
mod extension_fit;
mod extension_methods;
mod outside_members;
mod static_members;
pub(crate) mod used_members;

// the packages of a repository with their types and their members
pub mod package_members;
pub mod package_tables;
pub mod package_types;
pub(crate) mod package_uses;
pub(crate) mod package_values;

// what the values lead to: other files, queries and the checks
pub(crate) mod called_methods;
pub(crate) mod csharp_links;
mod listed_operations;
pub(crate) mod page_links;
pub(crate) mod performance_checks;
pub(crate) mod security_checks;

/// Ends the name of the class of an attribute. The code leaves the word out, as in `[HttpGet]`.
const ATTRIBUTE_ENDING: &str = "Attribute";

/// Stands for the creation of an object where a package lists what its constructors give a lambda. No member has the
/// name.
const CREATION_NAME: &str = "new";

/// Names what an index of a value gives, as in `document["title"]`, where the code writes no name.
const INDEX_NAME: &str = "[]";

/// Names what a loop over a value gives.
const LOOP_NAME: &str = "foreach";

#[cfg(test)]
mod described_facts;
