//! Reads Vue and Svelte components and checks their code, their map entries and the time that a read takes.

// what the tests share
mod component_code;
mod script_ranges;
#[path = "../common/file_reads.rs"]
mod support;

// the code that a component stands for
mod svelte_code;
mod vue_code;

// the files that a component names, and crafted files
mod crafted_files;
mod library_tags;
mod page_requests;
mod references;
