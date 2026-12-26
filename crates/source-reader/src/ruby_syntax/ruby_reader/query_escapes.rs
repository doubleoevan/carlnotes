//! Reads the calls that should make a value safe in the text of a query. `sanitize_sql` returns a text as it is, and an
//! escape such as `quote_string` helps only between the quotes that the text has around it.

use super::RubyReader;
use crate::untyped_languages::fact_builder::texts::TextPart;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, UNKNOWN_EXPRESSION};

/// Lists the methods of a model that bind the later items of a list to its first one. They return a text as it is.
const SANITIZING_METHODS: [&str; 5] = [
    "sanitize_sql",
    "sanitize_sql_array",
    "sanitize_sql_for_assignment",
    "sanitize_sql_for_conditions",
    "sanitize_sql_for_order",
];

/// Names the method of a model that escapes only the signs of a pattern in a text.
const PATTERN_ESCAPE: &str = "sanitize_sql_like";

/// Lists the methods that escape the quotes in a value and put none around it.
const QUOTE_ESCAPES: [&str; 4] = ["escape", "escape_bytea", "escape_string", "quote_string"];

/// Lists the classes whose methods of these names do the same. Those of any other class escape a value for something else.
const DATABASE_CLASSES: [&str; 3] = ["Mysql2::Client", "PG::Connection", "SQLite3::Database"];

/// Limits the parts of a text that the search for a known one reads.
const MAXIMUM_TEXT_PARTS: usize = 64;

/// Lists the quotes that can stand around a value in a query.
const QUERY_QUOTES: [char; 2] = ['\'', '"'];

/// Lists the signs that a format replaces with a value.
const FORMAT_SIGNS: [&str; 3] = ["%s", "%{", "%<"];

impl<'source> RubyReader<'source, '_> {
    /// Returns the text that a call such as `sanitize_sql(condition)` returns, which is a text itself or the first item
    /// of a list. The later items of the list are bound. Returns nothing for a value that can be something else,
    /// because a hash and an unknown list have safe values. A list with bound values counts as safe too if nothing is
    /// known of the parts of its text that change, as in `sanitize_sql_array(["#{names.join} = ?", value])` with
    /// `*names` in front.
    pub(super) fn find_sanitized_text(&self, method_name: &str, argument_list: FactId) -> Option<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        if method_name == PATTERN_ESCAPE {
            return file_facts.list_values(argument_list).first().copied();
        }
        if !SANITIZING_METHODS.contains(&method_name) {
            return None;
        }

        // take the only argument, or its first item
        let [given_value] = file_facts.list_values(argument_list) else {
            return None;
        };
        let query_text = match file_facts.expression(*given_value) {
            // leave out a text if the list binds values to its `?` and nothing is known of the parts that change
            Expression::Array(item_list) => {
                let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                let ([item_key, item_value], bound_items) = item_pairs.split_first()?;
                let is_unknown_text = !bound_items.is_empty() && self.has_unknown_parts(*item_value);
                (*item_key == UNKNOWN_EXPRESSION && !is_unknown_text).then_some(*item_value)?
            }
            _ => *given_value,
        };

        // look at every value that the code can choose
        let mut choice_values = file_facts.list_choices(&query_text).iter();
        let is_text = choice_values.all(|choice_value| {
            *choice_value == CONSTANT_EXPRESSION
                || self.holds_text(*choice_value)
                || self.is_request_item(*choice_value)
        });
        is_text.then_some(query_text)
    }

    /// Says whether a text has parts that can change and nothing is known of any of them, not even of what the project's
    /// own methods get for them.
    fn has_unknown_parts(&self, query_text: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let is_own_object = |object_value: FactId| {
            let object_expression = file_facts.expression(object_value);
            matches!(object_expression, Expression::OwnObject(_) | Expression::OwnClass(_))
        };

        // look at each part of the text
        let mut has_unknown_part = false;
        let mut unchecked_parts = vec![query_text];
        for _ in 0..MAXIMUM_TEXT_PARTS {
            let Some(text_part) = unchecked_parts.pop() else {
                return has_unknown_part;
            };

            // go into a text, a choice and a call of the project's own method that gets something
            let part_expression = file_facts.expression(text_part);
            match part_expression {
                Expression::Joined(_)
                | Expression::Query { .. }
                | Expression::Choice(_)
                | Expression::NamedArgument { .. } => {
                    file_facts
                        .visit_inner_values(part_expression, &mut |inner_value| unchecked_parts.push(inner_value));
                }
                Expression::Call {
                    object_value,
                    argument_list,
                    ..
                } if argument_list != EMPTY_LIST && is_own_object(object_value) => {
                    unchecked_parts.extend(file_facts.list_values(argument_list));
                }
                _ if text_part == UNKNOWN_EXPRESSION => has_unknown_part = true,

                // go back to the start of a chain such as `names.map { |name| ... }.join(" OR ")`
                Expression::Call { object_value, .. }
                    if !is_own_object(object_value) && !file_facts.expression(object_value).is_written() =>
                {
                    unchecked_parts.push(object_value);
                }

                // stop at the first part that comes from somewhere
                _ if !part_expression.is_written() => return false,
                _ => {}
            }
        }
        false
    }

    /// Puts the value itself in place of an escape that stands outside the quotes of a text, as in
    /// `"cents = #{connection.quote_string(cents)}"`. With no quotes around it such an escape stops nothing.
    pub(super) fn open_escapes(&self, text_parts: &mut [TextPart<'source>]) {
        // look for quotes only if a part is an escape, because texts can stand inside each other thousands of times
        let has_escape = |text_part: &TextPart<'_>| self.find_escaped_value(text_part.value).is_some();
        if !text_parts.iter().any(has_escape) {
            return;
        }

        // read the parts in their order
        let mut open_quotes = [false; QUERY_QUOTES.len()];
        let mut has_quoted_sign = false;
        for text_part in text_parts {
            // open an escape that no quote stands before
            if !text_part.has_known_text {
                if !has_quoted_sign && !open_quotes.contains(&true) {
                    text_part.value = self.find_escaped_value(text_part.value).unwrap_or(text_part.value);
                }
                continue;
            }

            // open or close the quotes of the known text, and look for a sign such as `'%s'`
            for (query_quote, is_open) in QUERY_QUOTES.iter().zip(&mut open_quotes) {
                let quote_count = text_part.source_text.matches(*query_quote).count();
                *is_open ^= quote_count % 2 == 1;
            }
            has_quoted_sign |= holds_quoted_sign(text_part.source_text);
        }
    }

    /// Returns the value that an escape for quotes gets, or nothing for any other value.
    fn find_escaped_value(&self, given_value: FactId) -> Option<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(given_value)
        else {
            return None;
        };

        // ask a class for its name
        let method_name = self.fact_builder.name_text(method_name);
        let is_escape = match file_facts.expression(object_value) {
            Expression::ConstantName { constant_name, .. } => {
                let is_database_class = DATABASE_CLASSES.contains(&self.fact_builder.name_text(constant_name));
                is_database_class && (QUOTE_ESCAPES.contains(&method_name) || method_name == "quote")
            }
            Expression::OwnObject(_) | Expression::OwnClass(_) => false,
            _ => QUOTE_ESCAPES.contains(&method_name),
        };
        let first_argument = file_facts.list_values(argument_list).first();
        first_argument.copied().filter(|_| is_escape)
    }
}

/// Says whether a format puts a value right after a quote, as `"number = '%s'"` does.
fn holds_quoted_sign(known_text: &str) -> bool {
    let mut format_signs = FORMAT_SIGNS.iter();
    format_signs.any(|format_sign| {
        let mut sign_positions = known_text.match_indices(format_sign);
        sign_positions.any(|(sign_position, _)| known_text[..sign_position].ends_with(QUERY_QUOTES))
    })
}
