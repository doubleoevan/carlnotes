//! Fixes the clauses of conditions, errors and types that the grammar can't read.

use super::ParseText;
use crate::swift_syntax::swift_tokens::TextPart;

impl ParseText<'_> {
    /// Takes `try` and `await` out of the condition before a body. The grammar reads the body as a closure of the call
    /// after such a word, as in `if await store.isReady { … }`.
    pub(super) fn fix_condition(&mut self, index: usize) {
        let mut waiting_words = Vec::new();
        for next_index in self.list_outer_tokens(index, 400) {
            match self.text(next_index) {
                "try" | "await" => waiting_words.push(next_index),
                // the condition ends at its body
                "{" | "else" => {
                    if self.text(index) == "switch" {
                        self.switch_body_index = Some(next_index);
                    }

                    // a range without an end, as in for page in 1... { … }
                    if (1..=3).all(|distance| self.text_before(next_index, distance) == ".") {
                        self.blank(next_index - 3, next_index - 1);
                    }

                    // take out the words now that the body is known
                    for word_index in waiting_words {
                        self.blank_waiting_word(word_index);
                    }
                    return;
                }
                // pass over every other token
                _ => {}
            }
        }
    }

    /// Takes out `try` or `await`, with the sign of `try?` and `try!`.
    fn blank_waiting_word(&mut self, index: usize) {
        let has_sign = matches!(self.text(index + 1), "?" | "!") && self.is_joined(index) && self.text(index) == "try";
        let last_index = index + usize::from(has_sign);
        self.fill(self.code_tokens[index].start, self.code_tokens[last_index].end, b' ');
    }

    /// Keeps the first pattern of a `catch` with several, as in `catch StoreError.missing, StoreError.expired { … }`.
    pub(super) fn fix_catch(&mut self, index: usize) {
        let outer_indexes = self.list_outer_tokens(index, 200);
        let last_index = outer_indexes.last().copied();
        let Some(body_index) = last_index.filter(|last_index| self.text(*last_index) == "{") else {
            return;
        };

        // take out everything from the first comma up to the body
        if let Some(comma_index) = outer_indexes
            .into_iter()
            .find(|next_index| self.text(*next_index) == ",")
        {
            self.blank(comma_index, body_index - 1);
        }
    }

    /// Joins the protocols of an associated type, as in `associatedtype Row: Codable, Hashable`.
    pub(super) fn fix_associated_type(&mut self, index: usize) {
        let mut open_angles = 0_i32;
        for next_index in self.list_outer_tokens(index, 100) {
            let is_continued = matches!(self.text(next_index - 1), "," | ":" | "&");
            if self.is_line_start(next_index) && !is_continued {
                return;
            }

            // a comma between the angles of a type stays
            match self.text(next_index) {
                "<" => open_angles += 1,
                ">" => open_angles -= 1,
                // the type after an equals sign is an alias
                "=" => {
                    self.fix_type_alias(next_index);
                    return;
                }
                "where" => return,
                "," if open_angles == 0 => {
                    let start = self.code_tokens[next_index].start;
                    self.fill(start, start + 1, b'&');
                }
                _ => {}
            }
        }
    }

    /// Takes out the conditions after a type alias, as in `typealias Rows<Row> = [Row] where Row: Codable`.
    pub(super) fn fix_type_alias(&mut self, index: usize) {
        let mut where_index = None;
        let mut last_index = index;

        // find the conditions and the last token of the alias, which ends with its line
        for next_index in self.list_outer_tokens(index, 200) {
            let is_where = self.text(next_index) == "where";
            let is_continued = matches!(self.text(next_index - 1), "," | ":" | "&" | "=" | "where" | "." | "<");
            if self.text(next_index) == "}" || self.is_line_start(next_index) && !is_continued && !is_where {
                break;
            }

            // keep the place of the conditions and of the last token so far
            if is_where {
                where_index = Some(next_index);
            }
            last_index = self.find_form_end(next_index);
        }

        // take the conditions out
        if let Some(where_index) = where_index {
            self.blank(where_index, last_index);
        }
    }

    /// Takes out several conditions on types if one of them compares two types, as in
    /// `where Store.Row == Row, Store.Key == Key`. The grammar reads the second one only on the line of the first.
    pub(super) fn fix_type_conditions(&mut self, index: usize) {
        let mut last_index = index;
        let mut comma_count = 0;
        let mut has_comparison = false;

        // count the conditions and find their last token
        for next_index in self.list_outer_tokens(index, 300) {
            let is_continued = self.text(next_index) == "="
                || matches!(
                    self.text(next_index - 1),
                    "," | ":" | "&" | "=" | "where" | "." | "<" | "repeat"
                );
            let is_end = matches!(self.text(next_index), "{" | "}" | ")" | "]");
            if is_end || self.is_line_start(next_index) && !is_continued {
                break;
            }

            // two equals signs compare two types
            match self.text(next_index) {
                "," => comma_count += 1,
                "=" if self.text(next_index - 1) == "=" => has_comparison = true,
                "repeat" => has_comparison = true,
                _ => {}
            }
            last_index = self.find_form_end(next_index);
        }

        // take the conditions out if the grammar can't read them
        let has_line_break = self.line_counts.get(index) != self.line_counts.get(last_index);
        if has_comparison && (comma_count > 0 || has_line_break) {
            self.blank(index, last_index);
        }
    }

    /// Turns a raw string into a plain one of its length, and takes out the signs in a string that the grammar reads as
    /// the marks of a comment.
    pub(super) fn fix_text(&mut self, text_part: &TextPart) {
        let TextPart {
            start,
            end,
            sign_count,
            is_before_interpolation,
            is_first,
        } = *text_part;

        // replace the signs inside the text that mean something to the grammar
        let source_bytes = self.source_text.as_bytes();
        let mut offset = start;
        while offset < end {
            match source_bytes[offset] {
                b'"' if sign_count > 0 => self.fill(offset, offset + 1, b'\''),
                b'\\' if sign_count > 0 => self.fill(offset, offset + 1, b'/'),
                b'\\' if matches!(source_bytes.get(offset + 1), Some(b' ' | b'\t')) => {
                    // the string goes on in the next line, although spaces follow the backslash
                    self.fill(offset, offset + 1, b' ');
                }
                b'\\' => offset += 1,
                // two signs side by side look like the start or the end of a comment
                b'*' => {
                    let is_mark = source_bytes.get(offset + 1) == Some(&b'/')
                        || offset > start && source_bytes[offset - 1] == b'/';
                    if is_mark {
                        self.fill(offset, offset + 1, b'_');
                    }
                }
                // leave every other sign
                _ => {}
            }
            offset += 1;
        }

        // only a raw string has number signs around it
        if sign_count == 0 {
            return;
        }

        // take out the number signs before the quotes
        if is_first {
            let quote_count = if source_bytes[..start].ends_with(b"\"\"\"") {
                3
            } else {
                1
            };
            // Keep an incomplete opening delimiter in place.
            if let Some(opening) = start.checked_sub(quote_count + sign_count) {
                self.fill(opening, opening + sign_count, b' ');
            }
        }

        // take out the number signs of an interpolation or after the quotes
        if is_before_interpolation {
            self.fill(end, end + sign_count, b' ');
            self.fill(end + sign_count, end + sign_count + 1, b'\\');
        } else {
            // count the quotes to find the signs after them
            let quote_count = if source_bytes[end..].starts_with(b"\"\"\"") {
                3
            } else {
                1
            };

            // take the signs out
            self.fill(end + quote_count, end + quote_count + sign_count, b' ');
        }
    }
}
