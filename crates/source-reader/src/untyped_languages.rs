//! Links the files of a language with few written types: PHP and Ruby. It follows the values of a file from the place
//! that makes them to the calls that use them.

// the facts that a reader keeps of each file, and their packed form
#[cfg(test)]
pub mod described_facts;
pub mod fact_builder;
pub mod facts;
pub mod name_words;
pub mod packed_facts;
pub mod template_text;

// how the files are linked: the rule lists and every declaration of the read
pub mod declared_names;
pub mod link_index;
pub mod linked_language;
pub mod linked_rules;
pub mod name_roles;
pub mod resolved_values;
pub mod rule_files;
pub mod shared_declarations;

// how the values of one file are typed
pub mod known_values;
pub mod loaded_relations;
pub mod used_operations;
pub mod value_types;
pub mod value_typing;

// what the values lead to, such as other files, the rows for them and the checks
pub mod file_links;
pub mod passed_rows;
pub mod performance_checks;
pub mod registered_workers;
pub mod result_safety;
pub mod security_checks;

/// Limits the types inside a type that the reader follows, such as a list of lists.
pub const MAXIMUM_TYPE_DEPTH: usize = 4;

/// Limits the tags of one comment that the reader takes a type from.
pub const MAXIMUM_TAGS: usize = 64;
