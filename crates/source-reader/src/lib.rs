//! Reads a pinned repository snapshot as syntax.
//! Returns the repository map, the static check candidates and the package call sites.
//!
//! The crate reads files as data. It never runs repository code, writes a repository file or opens a network
//! connection.

// the request, the stream and the result
pub mod parser_allocator;
pub mod read_limits;
pub mod read_request;
pub mod read_result;
pub mod shared_text;
pub mod snapshot_reader;
pub mod snapshot_stream;

// one file, its syntax tree and the links between files
pub mod content_hash;
pub mod file_reader;
pub mod file_reading;
pub mod language;
pub mod reading_linker;

// hold what several languages share
pub mod leading_comments;
pub mod name_table;
pub mod packed_numbers;
pub mod packed_readings;
pub mod packed_rows;
pub mod repository_path;
pub mod syntax_tree;
pub mod type_ref;

// the syntax of each language
pub mod csharp_syntax;
pub mod go_syntax;
pub mod jvm_syntax;
pub mod php_syntax;
pub mod python_syntax;
pub mod ruby_syntax;
pub mod rust_syntax;
pub mod script_syntax;
// Prepare Swift source before parsing and linking it.
pub mod swift_syntax;

// the components of Vue and Svelte, whose scripts are read as script syntax
pub mod component_syntax;

// what links the files of Java, Kotlin and C#
pub mod typed_languages;
// what links the files of PHP and Ruby
pub mod untyped_languages;

// Follow dispatch keys between files.
mod job_dispatch;

// what the map and the package checks need
pub mod import_resolver;
pub mod package_call_sites;
pub mod package_manifests;
pub mod repository_map;

// the examples of a Skill
pub mod skill_examples;

// the static checks
pub mod called_queries;
pub mod linked_checks;
pub mod rules;
pub mod static_checks;
pub mod text_rules;
