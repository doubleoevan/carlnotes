//! Reads Ruby files and checks the repository map.

// what the tests share
#[path = "../common/file_reads.rs"]
mod support;
#[path = "../common/thread_reads.rs"]
mod thread_reads;
#[path = "../common/timed_reads.rs"]
mod timed_reads;

// the models that the tests of the checks share
mod projects;

// which calls run a query, and which rows bring their relations
mod array_values;
mod called_queries;
mod database_libraries;
mod loaded_rows;
mod loop_checks;
mod row_queries;
mod unlimited_reads;

// what a request waits for, what starts at once, what asks an AI model and what runs on a queue
mod concurrent_tasks;
mod model_calls;
mod request_checks;
mod worker_checks;

// what a template, a component, a serializer and a method read on the rows that other code passes
mod action_queries;
mod component_rows;
mod graphql_types;
mod json_templates;
mod serializers;
mod template_rows;

// which queries, commands, code, pages, paths and addresses can change
mod checked_values;
mod security_checks;
mod security_pages;
mod security_paths;
mod security_queries;
mod security_values;

// what makes a value safe, and where the code keeps one until a check gets it
mod security_columns;
mod security_escapes;
mod security_folders;
mod security_kept_values;
mod security_lists;

// which methods are long and which statements stand deep
mod structure_checks;

// which gems a file uses and which ones a Gemfile declares
mod package_uses;

// code that the grammar does not know
mod unusual_files;

// what the constants and the paths of Ruby lead to
mod autoloading;
mod class_parts;
mod constants;
mod linking_threads;
mod repeated_reads;
mod required_files;
mod shared_modules;
mod split_reads;

// what a crafted file and a crafted repository cost
mod hostile_files;
mod hostile_projects;

// what a call of Ruby names
mod map_lines;
mod method_calls;
mod mixins;
mod model_queries;
mod named_methods;
mod passed_rows;
mod value_classes;
