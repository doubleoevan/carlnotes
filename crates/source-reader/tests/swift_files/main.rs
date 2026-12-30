//! Reads Swift files and checks the references and the calls of the repository map.

// what the tests share
#[path = "../common/file_reads.rs"]
#[expect(dead_code, reason = "a Swift read has no candidates and no package uses yet")]
mod support;
#[path = "../common/thread_reads.rs"]
mod thread_reads;

// the declarations that a file can use
mod access_levels;
mod extended_types;
mod modules;

// the declaration that a call means
mod added_members;
mod called_functions;
mod new_objects;
mod platform_members;
mod same_answer;
mod value_types;
