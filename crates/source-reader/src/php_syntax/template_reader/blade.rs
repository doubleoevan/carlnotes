//! Reads the loops and the variables of a Blade template.

use std::sync::LazyLock;

use regex::Regex;

use super::{TemplateReader, split_loop_variables, to_leading_name, to_limited_code};
use crate::untyped_languages::facts::UNKNOWN_EXPRESSION;
use crate::untyped_languages::template_text::find_closing_bracket;

/// Ends a comment.
const COMMENT_END: &str = "--}}";

/// Finds a comment, a loop, the end of one and a variable. `@empty($orders)` is a condition and `@empty` alone starts
/// the code for an empty list.
static BLADE_MARKS: LazyLock<Result<Regex, regex::Error>> = LazyLock::new(|| {
    Regex::new(
        r"(?x-u)
        (?P<comment> \{\{-- )
        | @(?i:foreach|forelse)\s*(?P<loop> \( )
        | @(?i:endforeach|endforelse)\b(?P<end>)
        | @(?i:empty)\b(?P<empty>)\s*(?P<condition> \( )?
        | \$(?P<variable> [A-Za-z_][A-Za-z0-9_]* )",
    )
});

impl<'source> TemplateReader<'source> {
    /// Reads a Blade template from its start to its end.
    pub(super) fn read_blade(&mut self) {
        let Ok(blade_marks) = BLADE_MARKS.as_ref() else {
            return;
        };
        let mut text_offset = 0;
        while let Some(found_mark) = blade_marks.captures_at(self.source_text, text_offset) {
            text_offset = found_mark.get_match().end();

            // read a variable, a loop or the end of one
            if let Some(variable_match) = found_mark.name("variable") {
                self.read_variable_chain(variable_match.as_str(), variable_match.start());
            } else if found_mark.name("loop").is_some() {
                text_offset = self.read_blade_loop(blade_marks, text_offset);
            } else if found_mark.name("end").is_some() {
                self.close_loop();

            // end the loop at `@empty`, because the code for an empty list runs once
            } else if found_mark.name("empty").is_some() && found_mark.name("condition").is_none() {
                self.end_loop_code();
            } else if found_mark.name("comment").is_some() {
                // skip a comment. one with no end hides the rest of the template
                let Some(comment_length) = self.source_text[text_offset..].find(COMMENT_END) else {
                    return;
                };
                text_offset += comment_length + COMMENT_END.len();
            }
        }
    }

    /// Reads the head of a loop, such as `$orders as $number => $order`, and returns the place after it. The code
    /// around the loop reads the list once.
    fn read_blade_loop(&mut self, blade_marks: &Regex, loop_head_start: usize) -> usize {
        let loop_head_text = to_limited_code(&self.source_text[loop_head_start..]);
        let Some(loop_head_length) = find_closing_bracket(loop_head_text, '(') else {
            self.open_loop(UNKNOWN_EXPRESSION, None, None);
            return loop_head_start;
        };
        let (list_text, variable_text) = split_loop_head(&loop_head_text[..loop_head_length]);

        // read the variables of the list. the first one leads to it, as in `array_reverse($orders)`
        let list_end = loop_head_start + list_text.len();
        let mut list_value = None;
        let mut text_offset = loop_head_start;
        while let Some(found_mark) = blade_marks.captures_at(&self.source_text[..list_end], text_offset) {
            text_offset = found_mark.get_match().end();

            // write down what each variable reads
            if let Some(variable_match) = found_mark.name("variable") {
                let variable_value = self.read_variable_chain(variable_match.as_str(), variable_match.start());
                list_value.get_or_insert(variable_value);
            }
        }

        // split the variables of the loop. the one for the key comes first, as in `$number => $order`
        let (key_text, item_text) = split_loop_variables(variable_text, "=>");
        let list_value = list_value.unwrap_or(UNKNOWN_EXPRESSION);
        self.open_loop(
            list_value,
            key_text.and_then(to_variable_name),
            to_variable_name(item_text),
        );
        loop_head_start + loop_head_length + 1
    }
}

/// Splits the head of a loop at its last `as`.
fn split_loop_head(loop_head_text: &str) -> (&str, &str) {
    let is_space_at = |byte_offset: Option<usize>| {
        let loop_head_byte = byte_offset.and_then(|byte_offset| loop_head_text.as_bytes().get(byte_offset));
        loop_head_byte.is_some_and(u8::is_ascii_whitespace)
    };

    // find the last `as` between spaces, because a name such as `$tasks` holds the word too
    let mut found_words = loop_head_text.rmatch_indices("as");
    let last_word =
        found_words.find(|(word_start, _)| is_space_at(word_start.checked_sub(1)) && is_space_at(Some(word_start + 2)));
    last_word.map_or((loop_head_text, ""), |(word_start, _)| {
        (&loop_head_text[..word_start], &loop_head_text[word_start + 2..])
    })
}

/// Returns the name of a variable, or nothing for a list of variables such as `[$id, $name]`.
fn to_variable_name(variable_text: &str) -> Option<&str> {
    let trimmed_text = variable_text.trim().trim_start_matches('&');
    let name_text = trimmed_text.strip_prefix('$')?;
    to_leading_name(name_text).filter(|leading_name| leading_name.len() == name_text.len())
}
