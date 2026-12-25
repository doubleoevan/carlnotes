//! Reads C# files and checks the repository map, the candidates and the package uses.

// what the tests share
#[path = "../common/file_reads.rs"]
mod support;
#[path = "../common/timed_reads.rs"]
mod timed_reads;

// the names and the projects of the repository map
mod aliases;
mod names;
mod page_links;
mod partial_types;
mod projects;
mod split_reads;

// the calls and the types of values
mod calls;
mod extensions;
mod generic_types;
mod typing;

// what the tests of the checks share
mod listed_methods;
mod marked_checks;

// the Performance checks of queries
mod called_queries;
mod database_checks;
mod followed_queries;
mod lazy_relations;
mod own_helpers;
mod query_batches;

// the queries of each database library
mod committed_libraries;
mod data_packages;
mod database_clients;
mod database_libraries;
mod designer_files;

// the other Performance checks and the Quality checks
mod blocking_calls;
mod package_calls;
mod started_work;
mod structure_checks;

// what a Security check reads
mod checked_addresses;
mod checked_commands;
mod checked_paths;
mod listed_operations;
mod page_markup;
mod query_libraries;
mod raw_queries;

// the values that a Security check follows
mod decoded_escapes;
mod filled_objects;
mod later_values;
mod listed_requests;
mod listed_values;
mod mapped_lists;
mod stored_values;
mod trusted_settings;

// the uses of packages
mod package_choices;
mod package_members;
mod package_uses;

// the reads of one part of the files and of crafted files
mod hostile_checks;
mod hostile_files;
mod split_read_checks;
