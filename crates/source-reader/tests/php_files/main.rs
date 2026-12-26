//! Reads PHP files and checks the repository map.

// what the tests share
mod projects;
#[path = "../common/file_reads.rs"]
mod support;
#[path = "../common/thread_reads.rs"]
mod thread_reads;
#[path = "../common/timed_reads.rs"]
mod timed_reads;

// the names and the paths that lead from one file to another
mod autoload;
mod facades;
mod includes;
mod linking_threads;
mod names;
mod typing;

// the calls and the other lines of the repository map
mod calls;
mod map_lines;
mod request_lines;
mod split_reads;

// the database checks for Eloquent, Doctrine and queries as text
mod called_queries;
mod database_checks;
mod entity_checks;
mod loaded_relations;
mod loop_checks;
mod package_classes;

// the database checks for every other framework
mod framework_queries;
mod framework_setup;
mod named_classes;

// the other Performance checks, and the rows that templates and API resources get
mod model_calls;
mod request_checks;
mod resource_checks;
mod template_checks;
mod worker_checks;

// the uses of packages for Tech Stack
mod package_uses;

// the time that a crafted file takes
mod hostile_files;

// the Security and the Quality checks
mod security_checks;
mod security_pages;
mod security_paths;
mod security_queries;
mod security_values;
mod structure_checks;
