//! Reads the arguments that `sprintf` and `printf` write into a format. A mark such as `%d` turns its argument into a
//! number.

use std::sync::LazyLock;

use regex::Regex;

use super::{ChildReading, PhpReader};
use crate::php_syntax::node_kinds::{PhpKind, to_php_kind};
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId};

/// Names the functions that write values into a format.
pub(super) const FORMATTING_FUNCTIONS: [&str; 2] = ["printf", "sprintf"];

/// Finds each mark of a format. Every mark but `%%` takes an argument. A match with no kind is a mark that the reader
/// does not know, or an escape that can write a percent sign.
static FORMAT_MARK: LazyLock<Result<Regex, regex::Error>> = LazyLock::new(|| {
    let known_mark =
        r"%(?:(?P<number>[0-9]+)\\?\$)?(?:[-+ 0]|'[ -~])*[0-9]*(?:\.[0-9]+)?l?(?P<kind>[bcdeEfFgGhHosuxX%])";
    Regex::new(&format!(r"(?-u){known_mark}|%|\\[0-7xu]"))
});

impl<'tree> PhpReader<'_, 'tree> {
    /// Returns the arguments of a format with a constant for each one that the written format turns into a number.
    pub(super) fn read_format_arguments(
        &mut self,
        arguments_child: Option<&ChildReading<'tree>>,
        argument_list: FactId,
    ) -> FactId {
        let first_argument = arguments_child.and_then(|child_reading| child_reading.node.named_child(0));
        let format_node = first_argument.and_then(|argument_node| argument_node.named_child(0));
        let (Some(format_node), Ok(format_mark)) = (format_node, FORMAT_MARK.as_ref()) else {
            return argument_list;
        };

        // only a written format says what it does with each argument
        if !matches!(to_php_kind(format_node), PhpKind::Text | PhpKind::MixedText) {
            return argument_list;
        }

        // leave out a call with a spread list, because it moves the later arguments
        let file_facts = &self.fact_builder.file_facts;
        let mut argument_values = file_facts.list_values(argument_list).to_vec();
        let is_spread_argument =
            |argument_value: &FactId| matches!(file_facts.expression(*argument_value), Expression::Spread(_));
        if argument_values.iter().any(is_spread_argument) {
            return argument_list;
        }

        // find the arguments that the format turns into numbers. the first one is the format itself
        let mut last_argument_number = 0;
        let mut is_number_by_argument = vec![None; argument_values.len()];
        for found_mark in format_mark.captures_iter(self.node_text(format_node)) {
            let Some(mark_kind) = found_mark.name("kind") else {
                return argument_list;
            };

            // skip `%%`, which writes a percent sign and takes no argument
            if mark_kind.as_str() == "%" {
                continue;
            }

            // find the argument of the mark. `%d` takes the next one and `%2$d` the second one
            let written_number = found_mark
                .name("number")
                .and_then(|number_match| number_match.as_str().parse().ok());
            let argument_number: usize = written_number.unwrap_or_else(|| {
                last_argument_number += 1;
                last_argument_number
            });

            // mark the argument as a number if each of its marks writes one. every kind but a text and a character does
            if let Some(is_number_argument) = is_number_by_argument.get_mut(argument_number) {
                *is_number_argument =
                    Some(is_number_argument.unwrap_or(true) && !matches!(mark_kind.as_str(), "s" | "c"));
            }
        }

        // replace each number with the constant value
        for (argument_value, is_number_argument) in argument_values.iter_mut().zip(is_number_by_argument) {
            if is_number_argument == Some(true) {
                *argument_value = CONSTANT_EXPRESSION;
            }
        }
        self.fact_builder.file_facts.add_list(&argument_values)
    }
}
