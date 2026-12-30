//! Fixes the forms that start with a bracket or another sign.

use super::ParseText;
use crate::swift_syntax::swift_tokens::{CodeToken, TokenKind};

/// Limits the words and the signs between the angles of one type.
const MAXIMUM_ARGUMENT_TOKENS: usize = 100;

impl ParseText<'_> {
    /// Fixes a placeholder of Xcode, the module of a name, a case path, an empty tuple, a type between brackets and the
    /// type arguments before a member.
    pub(super) fn fix_sign(&mut self, index: usize) {
        let CodeToken { start, end, .. } = self.code_tokens[index];
        match self.text(index) {
            "<" if self.source_text[end..].starts_with('#') => {
                // a placeholder such as <#name#> becomes a name
                if let Some(length) = self.find_on_line(start, b"#>") {
                    self.replace_with_name(start, start + length + 2);
                }
            }
            "<" if index > 0 && self.kind(index - 1) == Some(TokenKind::Directive) => {
                // the type of a macro such as #Predicate<Order.Line> becomes one name
                if let Some(length) = self.find_on_line(end, b"> {").or_else(|| self.find_on_line(end, b">(")) {
                    self.replace_with_name(end, end + length);
                }
            }
            "<" => self.fix_type_arguments(index),
            ":" if self.text(index + 1) == ":" && self.is_joined(index) => {
                // the module before a name, as in Swift::Never
                self.replace_with_name(start, end + 1);
            }
            "/" if matches!(self.text_before(index, 1), "(" | "," | ":" | "=") => {
                // a case path of the Composable Architecture, as in /Action.settings
                if self.kind(index + 1) == Some(TokenKind::Word) && self.is_joined(index) {
                    self.blank(index, index);
                }
            }
            "(" if self.text(index + 1) == ")" => self.fix_empty_tuple(index),
            "(" => self.fix_tuple_type(index),
            _ => {}
        }
    }

    /// Returns the distance from an offset to the next place of some signs on the same line. The form of a real file ends
    /// within the limit.
    fn find_on_line(&self, start: usize, signs: &[u8]) -> Option<usize> {
        let source_bytes = self.source_text.as_bytes();
        let nearby_bytes = &source_bytes[start..(start + 500).min(source_bytes.len())];
        let line_bytes = nearby_bytes.split(|byte| *byte == b'\n').next().unwrap_or_default();
        line_bytes.windows(signs.len()).position(|window| window == signs)
    }

    /// Takes out the type arguments between a type and its member, as in `Request<Order>.latest()`. The grammar takes
    /// their angles for two comparisons.
    fn fix_type_arguments(&mut self, index: usize) {
        // the first angle stands right behind the name of a type. a key path has angles in the grammar
        let is_after_type = self.text_before(index, 1).starts_with(char::is_uppercase)
            && self.is_joined(index - 1)
            && self.text_before(index, 2) != "\\";
        if !is_after_type {
            return;
        }

        // find the last angle. only the parts of a type stand between the two
        let mut open_angles = 0_usize;
        let last_index = (index..index + MAXIMUM_ARGUMENT_TOKENS).find(|next_index| {
            match self.text(*next_index) {
                "<" => open_angles += 1,
                ">" => open_angles -= 1,
                _ => {}
            }
            open_angles == 0 || !self.is_type_part(*next_index)
        });
        let Some(last_index) = last_index.filter(|last_index| self.text(*last_index) == ">" && open_angles == 0) else {
            return;
        };

        // a member follows with nothing between them. a type inside the type counts only if the code calls it
        let member_index = last_index + 2;
        let is_member = self.text(last_index + 1) == "."
            && self.is_joined(last_index)
            && self.kind(member_index) == Some(TokenKind::Word);
        // Distinguish a generic call from a comparison.
        let is_called = self.text(member_index + 1) == "(" && self.is_joined(member_index);
        if is_member && (is_called || self.text(member_index).starts_with(char::is_lowercase)) {
            self.blank(index, last_index);
        }
    }

    /// Says whether a token can stand between the angles of a type.
    fn is_type_part(&self, index: usize) -> bool {
        match self.kind(index) {
            Some(TokenKind::Word | TokenKind::Attribute) => true,
            Some(TokenKind::Sign) => matches!(
                self.text(index),
                "<" | ">" | "." | "," | "[" | "]" | "(" | ")" | "->" | "?" | "!" | ":" | "&"
            ),
            _ => false,
        }
    }

    /// Turns an empty tuple that is a value into an empty list, as in `.success(())`. A type stays.
    fn fix_empty_tuple(&mut self, index: usize) {
        let next_text = self.text(index + 2);

        // a pattern needs no brackets, as in case .success():
        let is_pattern =
            next_text == ":" && self.text_before(index, 2) == "." && matches!(self.text_before(index, 3), "case" | ",");
        if is_pattern {
            self.blank(index, index + 1);
            return;
        }

        // the parameters of a function type or a closure stay
        if matches!(next_text, "->" | "async" | "throws" | "in") {
            return;
        }

        // a result that nobody needs, as in () = try promise.wait()
        if next_text == "=" && self.is_line_start(index) {
            self.replace_with_name(self.code_tokens[index].start, self.code_tokens[index + 1].end);
            return;
        }

        // read the brackets as a value after a sign that a value follows, or alone on a line
        let is_value = match self.text_before(index, 1) {
            "(" | "," | "=" | "[" | "{" | "return" | "in" | ";" => true,
            "?" => self.has_space_after(index - 1),
            ":" => self.is_value_after_colon(index),
            _ => self.is_line_start(index) && (next_text == "}" || self.is_line_start(index + 2)),
        };

        // write the brackets of an empty list
        if is_value {
            let closing_start = self.code_tokens[index + 1].start;
            self.fill(self.code_tokens[index].start, self.code_tokens[index].end, b'[');
            self.fill(closing_start, closing_start + 1, b']');
        }
    }

    /// Tells whether a value follows a colon: an argument, or the statement of a case. A parameter has a type there.
    fn is_value_after_colon(&self, index: usize) -> bool {
        let mut outer_brackets = self.open_brackets.iter().rev();
        let Some(open_bracket) = outer_brackets
            .find(|open_bracket| open_bracket.index != index)
            .filter(|open_bracket| self.text(open_bracket.index) == "(")
        else {
            return !matches!(self.text_before(index, 3), "let" | "var");
        };

        // the names before the bracket say whether it holds parameters or arguments
        let name = self.text_before(open_bracket.index, 1);
        let is_declaration = matches!(self.text_before(open_bracket.index, 2), "func" | "case" | "macro")
            || matches!(name, "init" | "subscript") && self.text_before(open_bracket.index, 2) != "."
            || matches!(name, "->" | "{" | ":" | "=" | "(" | "?" | "!" | ">");
        !is_declaration && self.text_before(index, 2) != "_"
    }

    /// Turns a type between brackets that is a value into one name, as in `withTaskGroup(of: (Int, Order?).self)`.
    fn fix_tuple_type(&mut self, index: usize) {
        if !matches!(self.text_before(index, 1), "(" | "," | ":" | "=") {
            return;
        }

        // find the member after the type, with the sign of an optional before it
        let Some(closing_index) = self.find_closing_bracket(index) else {
            return;
        };
        let is_optional = matches!(self.text(closing_index + 1), "?" | "!");
        let member_index = closing_index + 1 + usize::from(is_optional);

        // the type and its brackets become one name if they stand on one line
        if self.text(member_index) == "." && self.text(member_index + 1) == "self" {
            let (start, end) = (self.code_tokens[index].start, self.code_tokens[closing_index].end);
            if !self.source_text[start..end].contains('\n') {
                self.replace_with_name(start, end);
            }
        }
    }
}
