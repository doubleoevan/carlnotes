//! Builds each file's map entry with its symbols, its imports, its calls and the lines of its signals.

// the symbols and the signal lines of one file
pub mod go_symbols;
pub mod leading_lines;
pub mod line_symbols;
pub mod map_signals;
pub mod script_symbols;

// the imports, the references and the calls between files
pub mod file_imports;
pub mod go_file_names;
pub mod go_references;
pub mod linked_results;
pub mod typed_references;
pub mod untyped_references;

// the steps of linking PHP and Ruby files
mod file_linker;
mod linking_threads;
mod waiting_rows;
