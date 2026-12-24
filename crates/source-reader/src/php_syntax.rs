//! Reads the declarations, the values and the calls of a PHP file, and links them to the other files of a
//! repository.

// the facts that the reader keeps of each file, and their packed form
#[cfg(test)]
mod described_facts;
pub mod fact_builder;
pub mod facts;
pub mod packed_facts;

// how a file is read into those facts
mod declared_types;
mod doc_comments;
mod leading_comments;
mod node_kinds;
pub mod php_reader;
mod symbols;
pub mod template_reader;
pub mod written_names;

// what reads each file of a selection and then links them
pub mod php_file_reader;

// how the files are linked: the rule lists and every declaration of the read
pub mod declared_names;
pub mod link_index;
pub mod linked_rules;
pub mod name_roles;
pub mod resolved_values;
pub mod rule_files;

// how the values of one file are typed
pub mod known_values;
pub mod loaded_relations;
pub mod used_operations;
pub mod value_types;
pub mod value_typing;

// what the values lead to: other files, packages, templates, rows for other files and the checks
pub mod file_links;
pub mod package_uses;
pub mod passed_rows;
pub mod performance_checks;
pub mod registered_workers;
pub mod rendered_templates;
pub mod security_checks;
