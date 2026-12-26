//! Reads what a Ruby file declares and what it does.

// the text of a file, its tree and the facts that its walk gives
mod node_kinds;
mod one_line_methods;
mod plain_patterns;
mod relation_names;
mod ruby_reader;
pub mod ruby_text;
mod type_comments;
mod value_checks;

// the Ruby code inside a template
pub mod template_code;
mod template_paths;

// the gems, and the links between the files
mod gem_contents;
pub mod gem_manifests;
pub mod ruby_file_reader;
mod ruby_language;
