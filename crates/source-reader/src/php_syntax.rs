//! Reads the declarations, the values and the calls of a PHP file, and links them to the other files of a
//! repository.

// how a file is read into its facts
mod declared_types;
mod doc_comments;
mod node_kinds;
pub mod php_reader;
mod symbols;
pub mod template_reader;
pub mod written_names;

// what reads each file of a selection and then links them by PHP's own rules
pub mod php_file_reader;
pub mod php_language;

// what the values lead to beside the shared results: packages and templates
pub mod package_uses;
pub mod rendered_templates;
