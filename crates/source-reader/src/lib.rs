//! Reads a pinned repository snapshot as syntax.
//! Returns the repository map, the static check candidates and the package call sites.
//!
//! The crate reads files as data. It never runs repository code, writes a repository file or opens a network
//! connection.

// the request, the stream and the result
pub mod read_limits;
pub mod read_request;
pub mod read_result;
pub mod shared_text;
pub mod snapshot_reader;
pub mod snapshot_stream;

// one file
pub mod content_hash;
pub mod file_reader;
pub mod language;
pub mod repository_path;

// the syntax of each language
pub mod go_syntax;
pub mod python_syntax;
pub mod rust_syntax;
pub mod script_syntax;
pub mod syntax_tree;

// Follow dispatch keys between files.
mod job_dispatch;

// what the map and the package checks need
pub mod import_resolver;
pub mod package_call_sites;
pub mod package_manifests;
pub mod repository_map;

// the static checks
pub mod rules;
pub mod static_checks;
pub mod text_rules;
