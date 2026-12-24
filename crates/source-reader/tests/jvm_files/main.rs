//! Reads Java and Kotlin files and checks the repository map, the candidates and the package uses.

// what the tests share
mod entities;
#[path = "../common/file_reads.rs"]
mod support;

// the names, the imports and the builds of the repository map
mod builds;
mod imports;
mod manifest_names;
mod names;
mod package_edges;
mod split_reads;

// the candidates and the package uses
mod bindings;
mod concurrency_checks;
mod database_checks;
mod package_uses;
mod security_checks;
mod structure;
mod typing;
