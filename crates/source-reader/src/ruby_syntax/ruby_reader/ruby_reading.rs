//! Holds what one walk of a Ruby file reads and what it finds.

use std::borrow::Cow;

use crate::read_result::SourceSymbol;
use crate::ruby_syntax::template_code::PrintedValue;
use crate::untyped_languages::facts::FileFacts;

/// Says what the walk reads.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RubySource<'source> {
    /// Marks a file of its own classes and functions.
    Program,
    /// Marks the code of a template, whose names can be variables that other code passes.
    Template {
        /// Lists the values that the template prints, in the order of the code.
        printed_values: &'source [PrintedValue],
    },
    /// Marks a RABL template, whose calls show the members of a row.
    RowTemplate,
}

/// Holds the Ruby code that one walk reads.
#[derive(Clone, Copy, Debug)]
pub struct RubyCode<'source> {
    /// Holds the text of a file, or the code of a template.
    pub source_text: &'source str,
    /// Says what the walk reads.
    pub ruby_source: RubySource<'source>,
    /// Says whether a value that the code has checked counts as fixed. Only Security trusts a check, because the other
    /// kinds ask what the value is.
    pub trusts_checks: bool,
    /// Says whether a macro that the walk reads itself is written down as a call too, because a gem declares it.
    pub keeps_macros: bool,
    /// Says whether the array that Ruby makes of a value by itself is written down as a call. Only Performance asks which
    /// line runs a query.
    pub loads_arrays: bool,
}

/// Holds what one walk of a Ruby file found.
#[derive(Debug)]
pub struct RubyReading<'source> {
    /// Lists the file's symbols in line order.
    pub symbols: Vec<SourceSymbol>,
    /// Holds what the file declares and does.
    pub file_facts: FileFacts,
    /// Lists the names of the facts by their indexes.
    pub name_texts: Vec<Cow<'source, str>>,
}
