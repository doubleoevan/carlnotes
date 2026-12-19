//! Builds each file's map entry with its symbols, its imports, its calls and the lines of its signals.

pub mod file_imports;
pub mod go_file_names;
pub mod go_references;
pub mod go_symbols;
pub mod leading_lines;
pub mod line_symbols;
pub mod map_signals;
pub mod script_symbols;
