//! Reads Rust files as one batch of a read does and checks what each file's reading says.

// check what a reading lists of a file's own code and of the files that the file names
mod attributes;
mod calls;
mod macro_tokens;
mod module_reexports;
mod modules;
mod scopes;
mod symbols;
mod test_code;

// check what a reading lists of the crates that a file names
mod packages;
mod unknown_packages;

// check the rules of each inspection kind and what they know about a value
mod constant_values;
mod performance_checks;
mod quality_checks;
mod query_checks;
mod security_checks;
mod value_changes;

// write the manifests of a test and read its files as one batch
mod support;

// write a check on one line the way the tests of the Go rules do
#[path = "../common/check_lines.rs"]
mod check_lines;
