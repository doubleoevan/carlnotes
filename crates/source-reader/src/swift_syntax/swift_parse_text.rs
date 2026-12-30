//! Prepares a Swift file for the grammar. The grammar misses a few valid forms, and one of them can cost the whole
//! file. Each fix puts spaces, underscores or another sign in the place of such a form, so every byte keeps its offset
//! and every line break stays. Names, texts and lines come from the file's own text.

mod attributes;
mod clauses;
mod signs;
#[cfg(test)]
mod tests;
mod words;

use std::borrow::Cow;

use crate::swift_syntax::swift_tokens::{CodeToken, TokenKind, list_tokens};

/// Holds a bracket that is open at the current token.
struct OpenBracket {
    /// Holds the index of the bracket's token.
    index: usize,
    /// Tells whether it opens the cases of a switch.
    is_switch: bool,
}

/// Holds a file, its tokens and the bytes that change.
struct ParseText<'source> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Lists the file's tokens.
    code_tokens: Vec<CodeToken>,
    /// Count line starts through each token for constant-time range checks.
    line_counts: Vec<usize>,
    /// Holds the index of the closing bracket for each token that opens one, and zero for every other token.
    closing_indexes: Vec<usize>,
    /// Holds the prepared bytes once the first one changes.
    prepared_bytes: Option<Vec<u8>>,
    /// Lists the brackets around the current token.
    open_brackets: Vec<OpenBracket>,
    /// Holds the index of the bracket that opens the cases of the switch that was read last.
    switch_body_index: Option<usize>,
    /// Tells whether the last keyword starts a declaration, whose conditions are about types.
    is_declaration: bool,
    /// Marks the end of a form that became one name. The tokens before it need no other fix.
    finished_end: usize,
}

/// Returns the text for the grammar. It has the same bytes at the same offsets, except for the forms that the grammar
/// can't read.
pub fn prepare_swift_text(source_text: &str) -> Cow<'_, str> {
    // list the tokens and find the partner of each bracket
    let (code_tokens, text_parts) = list_tokens(source_text);
    let closing_indexes = list_closing_indexes(source_text, &code_tokens);
    // Count a line boundary once even where several nested clauses span it.
    let mut count = 0;
    let line_counts = code_tokens
        .iter()
        .map(|token| {
            count += usize::from(token.is_line_start);
            count
        })
        .collect();
    // Keep line counts beside the tokens for constant-time range checks.
    let mut parse_text = ParseText {
        line_counts,
        source_text,
        code_tokens,
        closing_indexes,
        prepared_bytes: None,
        open_brackets: Vec::new(),
        switch_body_index: None,
        is_declaration: false,
        finished_end: 0,
    };

    // fix the forms in the order of the file. a form that became one name needs no other fix
    for index in 0..parse_text.code_tokens.len() {
        parse_text.track_bracket(index);
        if parse_text.code_tokens[index].start < parse_text.finished_end {
            continue;
        }
        match parse_text.code_tokens[index].kind {
            TokenKind::Directive => parse_text.fix_directive(index),
            TokenKind::Attribute => parse_text.fix_attribute(index),
            TokenKind::Pattern => parse_text.fix_pattern(index),
            TokenKind::Word => parse_text.fix_word(index),
            TokenKind::Sign => parse_text.fix_sign(index),
            TokenKind::Text => {}
        }
    }
    for text_part in &text_parts {
        parse_text.fix_text(text_part);
    }

    // every fix writes signs of one byte, so the text stays valid
    match parse_text.prepared_bytes.map(String::from_utf8) {
        Some(Ok(prepared_text)) => Cow::Owned(prepared_text),
        _ => Cow::Borrowed(source_text),
    }
}

/// Finds the partner of every bracket in one pass.
fn list_closing_indexes(source_text: &str, code_tokens: &[CodeToken]) -> Vec<usize> {
    let mut closing_indexes = vec![0; code_tokens.len()];
    let mut open_indexes = Vec::new();
    for (index, code_token) in code_tokens.iter().enumerate() {
        match &source_text[code_token.start..code_token.end] {
            "(" | "[" | "{" => open_indexes.push(index),
            // pair a closing bracket with the last open one
            ")" | "]" | "}" => {
                if let Some(open_index) = open_indexes.pop() {
                    closing_indexes[open_index] = index;
                }
            }
            _ => {}
        }
    }

    closing_indexes
}

impl ParseText<'_> {
    /// Returns a token's text, or an empty text past the last token.
    fn text(&self, index: usize) -> &str {
        self.code_tokens
            .get(index)
            .map_or("", |code_token| &self.source_text[code_token.start..code_token.end])
    }

    /// Returns the text of a token some places before another one, or an empty text before the first token.
    fn text_before(&self, index: usize, distance: usize) -> &str {
        index
            .checked_sub(distance)
            .map_or("", |previous_index| self.text(previous_index))
    }

    /// Returns a token's kind.
    fn kind(&self, index: usize) -> Option<TokenKind> {
        self.code_tokens.get(index).map(|code_token| code_token.kind)
    }

    /// Tells whether a token is the first one of its line. The end of the file counts as a new line.
    fn is_line_start(&self, index: usize) -> bool {
        self.code_tokens
            .get(index)
            .is_none_or(|code_token| code_token.is_line_start)
    }

    /// Tells whether nothing stands between a token and the next one.
    fn is_joined(&self, index: usize) -> bool {
        match (self.code_tokens.get(index), self.code_tokens.get(index + 1)) {
            (Some(code_token), Some(next_token)) => code_token.end == next_token.start,
            _ => false,
        }
    }

    /// Tells whether a token and the next one stand on one line with a space between them.
    fn has_space_after(&self, index: usize) -> bool {
        index + 1 < self.code_tokens.len() && !self.is_joined(index) && !self.is_line_start(index + 1)
    }

    /// Keeps the list of open brackets up to date.
    fn track_bracket(&mut self, index: usize) {
        if self.kind(index) != Some(TokenKind::Sign) {
            return;
        }
        match self.text(index) {
            "(" | "[" | "{" => {
                let is_switch = self.switch_body_index == Some(index);
                self.open_brackets.push(OpenBracket { index, is_switch });
            }
            ")" | "]" | "}" => {
                self.open_brackets.pop();
            }
            _ => {}
        }
    }

    /// Puts one sign in the place of every byte of a range but its line breaks.
    fn fill(&mut self, start: usize, end: usize, sign: u8) {
        let prepared_bytes = self
            .prepared_bytes
            .get_or_insert_with(|| self.source_text.as_bytes().to_vec());

        // Leave an unterminated string alone when the closing delimiter is missing.
        let Some(range) = prepared_bytes.get_mut(start..end) else {
            return;
        };
        // Preserve line breaks when replacing delimiters.
        for byte in range {
            if !matches!(*byte, b'\n' | b'\r') {
                *byte = sign;
            }
        }
    }

    /// Puts spaces in the place of some tokens and of everything between them.
    fn blank(&mut self, first_index: usize, last_index: usize) {
        let (start, end) = (self.code_tokens[first_index].start, self.code_tokens[last_index].end);
        self.fill(start, end, b' ');
        self.finished_end = self.finished_end.max(end);
    }

    /// Turns a form on one line into one name.
    fn replace_with_name(&mut self, start: usize, end: usize) {
        self.fill(start, end, b'_');
        self.finished_end = self.finished_end.max(end);
    }

    /// Puts an underscore in the place of a word's last letter, so that a keyword becomes a name.
    fn rename_word(&mut self, index: usize) {
        let end = self.code_tokens[index].end;
        self.fill(end - 1, end, b'_');
    }

    /// Returns the index of the bracket that closes the one at an index.
    fn find_closing_bracket(&self, open_index: usize) -> Option<usize> {
        self.closing_indexes
            .get(open_index)
            .copied()
            .filter(|closing_index| *closing_index > 0)
    }

    /// Returns the index of the last token of a form: the closing bracket of an open one, or the token itself.
    fn find_form_end(&self, index: usize) -> usize {
        if !matches!(self.text(index), "(" | "[") {
            return index;
        }
        self.find_closing_bracket(index).unwrap_or(index)
    }

    /// Lists the tokens after an index that stand outside of other brackets, up to the bracket that closes the current
    /// ones. A clause of a real file has fewer than the limit.
    fn list_outer_tokens(&self, index: usize, limit: usize) -> Vec<usize> {
        let mut outer_indexes = Vec::new();
        let mut next_index = index + 1;

        // go over each bracket with everything inside
        while next_index < self.code_tokens.len() && next_index < index + limit {
            outer_indexes.push(next_index);
            match self.text(next_index) {
                "(" | "[" => match self.find_closing_bracket(next_index) {
                    Some(closing_index) => next_index = closing_index,
                    None => break,
                },
                "{" | ")" | "]" | "}" => break,
                _ => {}
            }
            next_index += 1;
        }
        outer_indexes
    }
}
