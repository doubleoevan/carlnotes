//! Reads the loops and the variables of a Twig template.

use super::{TemplateReader, split_loop_variables, to_leading_name, to_limited_code};
use crate::untyped_languages::facts::{FactId, UNKNOWN_EXPRESSION};
use crate::untyped_languages::template_text::find_text_end;

/// Lists the characters that can stand between the start of a tag and its first word.
const SPACE_MARKS: [char; 6] = ['-', '~', ' ', '\t', '\r', '\n'];

impl<'source> TemplateReader<'source> {
    /// Reads a Twig template from its start to its end.
    pub(super) fn read_twig(&mut self) {
        let source_text = self.source_text;
        let mut text_offset = 0;
        while let Some(mark_distance) = source_text[text_offset..].find('{') {
            let tag_start = text_offset + mark_distance;
            let closing_mark = match source_text.as_bytes().get(tag_start + 1) {
                Some(b'#') => "#}",
                Some(b'{') => "}}",
                Some(b'%') => "%}",
                _ => {
                    text_offset = tag_start + 1;
                    continue;
                }
            };

            // find the end of the tag. one with no end hides the rest of the template
            let code_start = tag_start + 2;
            let Some(code_length) = source_text[code_start..].find(closing_mark) else {
                return;
            };
            let code_end = code_start + code_length;

            // read the code of the tag. a comment holds none
            match closing_mark {
                "}}" => {
                    self.read_twig_variables(code_start, code_end);
                }
                "%}" => self.read_twig_tag(code_start, code_end),
                _ => {}
            }
            text_offset = code_end + closing_mark.len();
        }
    }

    /// Reads a tag such as `{% for order in orders %}`.
    fn read_twig_tag(&mut self, tag_start: usize, tag_end: usize) {
        let source_text = self.source_text;
        let tag_text = source_text[tag_start..tag_end].trim_start_matches(SPACE_MARKS);
        let tag_name = to_leading_name(tag_text).unwrap_or_default();
        let code_start = tag_end - tag_text.len() + tag_name.len();
        match tag_name {
            "for" => self.read_twig_loop(code_start, tag_end),
            "endfor" => self.close_loop(),
            "if" => {
                self.count_condition(1);
                self.read_twig_variables(code_start, tag_end);
            }
            "endif" => self.count_condition(-1),

            // end the loop at an `else` with no open condition, which starts the code for an empty list
            "else" => {
                let open_loop = self.open_loops.last();
                if open_loop.is_some_and(|open_loop| open_loop.condition_count == 0) {
                    self.end_loop_code();
                }
            }

            // read the variables of any other tag
            _ => {
                self.read_twig_variables(code_start, tag_end);
            }
        }
    }

    /// Counts a condition that opens or closes inside the innermost loop.
    fn count_condition(&mut self, count_change: isize) {
        if let Some(open_loop) = self.open_loops.last_mut() {
            open_loop.condition_count = open_loop.condition_count.saturating_add_signed(count_change);
        }
    }

    /// Reads the head of a loop, such as `number, order in orders`. The code around the loop reads the list once.
    fn read_twig_loop(&mut self, loop_head_start: usize, loop_head_end: usize) {
        let loop_head_text = &self.source_text[loop_head_start..loop_head_end];
        let Some((variable_text, _)) = loop_head_text.split_once(" in ") else {
            self.open_loop(UNKNOWN_EXPRESSION, None, None);
            return;
        };
        let list_start = loop_head_start + variable_text.len() + " in ".len();
        let list_value = self.read_twig_variables(list_start, loop_head_end);

        // split the variables of the loop. the one for the key comes first, as in `number, order`
        let (key_text, item_text) = split_loop_variables(variable_text, ",");
        self.open_loop(
            list_value,
            key_text.and_then(|key_text| to_leading_name(key_text.trim())),
            to_leading_name(item_text.trim()),
        );
    }

    /// Reads each variable in the code of a tag and returns the value of the first one.
    fn read_twig_variables(&mut self, code_start: usize, code_end: usize) -> FactId {
        let code_text = to_limited_code(&self.source_text[code_start..code_end]);
        let mut first_value = None;
        let mut code_offset = 0;
        while let Some(code_byte) = code_text.as_bytes().get(code_offset) {
            // pass over a quoted text. one with no end hides the rest of the tag
            if matches!(code_byte, b'\'' | b'"') {
                match find_text_end(code_text, code_offset) {
                    Some(quote_offset) => code_offset = quote_offset + 1,
                    None => break,
                }
                continue;
            }

            // read the name of a variable. the members after it belong to the variable
            let leading_name = code_text.get(code_offset..).and_then(to_leading_name);
            let Some(leading_name) = leading_name else {
                code_offset += 1;
                continue;
            };

            // go on after the names of the variable's members
            let variable_value = self.read_variable_chain(leading_name, code_start + code_offset);
            first_value.get_or_insert(variable_value);
            code_offset = self.find_members_end(code_text, code_offset + leading_name.len());
        }
        first_value.unwrap_or(UNKNOWN_EXPRESSION)
    }

    /// Returns the place after the names of the members that follow a variable. The names inside the arguments of a
    /// call are read as variables of their own.
    fn find_members_end(&self, code_text: &'source str, members_start: usize) -> usize {
        let mut code_offset = members_start;
        while let Some(template_member) = self.find_member(code_text, code_offset) {
            code_offset = template_member.name_start + template_member.name.len();

            // stop before the arguments of a call
            if template_member.is_call {
                break;
            }
        }
        code_offset
    }
}
