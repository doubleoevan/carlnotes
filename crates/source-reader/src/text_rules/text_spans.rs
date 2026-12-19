//! Finds the quoted strings and the comments of a file in one pass with no grammar.

use std::ops::Range;

/// Holds a quoted string or a comment.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TextSpan {
    /// Says whether the span is a quoted string or a comment.
    pub kind: SpanKind,
    /// Holds the span's place in the text.
    pub range: Range<usize>,
}

/// Says what a span holds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SpanKind {
    /// Holds a string in single or double quotes. The string ends on its own line.
    Quoted,
    /// Holds a comment of any common language.
    Comment,
}

/// Lists the spans of a text from front to back, in linear time even for a quote or a comment that never ends.
pub struct TextSpans<'text> {
    /// Holds the text.
    text: &'text str,
    /// Holds where the next search starts.
    position: usize,
    /// Holds where the search for a closing double quote last gave up. No double quote before that position can close.
    double_quote_search_end: usize,
    /// Holds where the search for a closing single quote last gave up.
    single_quote_search_end: usize,
    /// Remembers that no block comment closes any more.
    has_unclosed_block_comment: bool,
    /// Remembers that no HTML comment closes any more.
    has_unclosed_html_comment: bool,
}

impl<'text> TextSpans<'text> {
    /// Starts at the front of a text.
    pub fn new(text: &'text str) -> Self {
        Self {
            text,
            position: 0,
            double_quote_search_end: 0,
            single_quote_search_end: 0,
            has_unclosed_block_comment: false,
            has_unclosed_html_comment: false,
        }
    }

    /// Returns the span that starts at a position.
    fn read_span(&mut self, span_start: usize) -> Option<(SpanKind, usize)> {
        let span_text = &self.text[span_start..];
        let first_byte = span_text.as_bytes()[0];
        if matches!(first_byte, b'"' | b'\'') {
            return Some((SpanKind::Quoted, self.find_quote_end(span_start, first_byte)?));
        }

        // read a line comment to the end of its line
        if first_byte == b'#' || span_text.starts_with("//") {
            let comment_length = span_text.find('\n').unwrap_or(span_text.len());
            return Some((SpanKind::Comment, span_start + comment_length));
        }

        // read a block comment that has an end
        if span_text.starts_with("/*") && !self.has_unclosed_block_comment {
            let comment_end = find_end(self.text, span_start + 2, "*/");
            self.has_unclosed_block_comment = comment_end.is_none();
            return Some((SpanKind::Comment, comment_end?));
        }

        // read an HTML comment that has an end
        if span_text.starts_with("<!--") && !self.has_unclosed_html_comment {
            let comment_end = find_end(self.text, span_start + 4, "-->");
            self.has_unclosed_html_comment = comment_end.is_none();
            return Some((SpanKind::Comment, comment_end?));
        }
        None
    }

    /// Finds the end of a quoted string on its own line.
    fn find_quote_end(&mut self, quote_start: usize, quote: u8) -> Option<usize> {
        let quote_search_end = if quote == b'"' {
            &mut self.double_quote_search_end
        } else {
            &mut self.single_quote_search_end
        };

        // skip a quote in a line that was searched to its end. that line has no closing quote
        if quote_start < *quote_search_end {
            return None;
        }

        // search the line for the closing quote. a backslash keeps the next character inside the string
        let text_bytes = self.text.as_bytes();
        let mut position = quote_start + 1;
        while let Some(byte) = text_bytes.get(position) {
            match byte {
                b'\n' => break,
                b'\\' if text_bytes.get(position + 1).is_none_or(|next_byte| *next_byte == b'\n') => break,
                b'\\' => position += 2,
                _ if *byte == quote => return Some(position + 1),
                _ => position += 1,
            }
        }
        *quote_search_end = position;
        None
    }
}

impl Iterator for TextSpans<'_> {
    type Item = TextSpan;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            let span_start = self.position + self.text.get(self.position..)?.find(['"', '\'', '#', '/', '<'])?;
            if let Some((span_kind, span_end)) = self.read_span(span_start) {
                self.position = span_end;
                return Some(TextSpan {
                    kind: span_kind,
                    range: span_start..span_end,
                });
            }
            self.position = span_start + 1;
        }
    }
}

/// Finds where a closing mark ends.
fn find_end(text: &str, start: usize, closing_mark: &str) -> Option<usize> {
    Some(start + text.get(start..)?.find(closing_mark)? + closing_mark.len())
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;

    /// Lists the text of each span.
    fn to_span_texts(text: &str) -> Vec<&str> {
        TextSpans::new(text).map(|span| &text[span.range]).collect()
    }

    #[test]
    fn finds_strings_and_comments() {
        assert_eq!(
            to_span_texts("a \"b // c\" 'd\\'e' // f\n# g\n/* h\ni */ j <!-- k --> don't"),
            ["\"b // c\"", "'d\\'e'", "// f", "# g", "/* h\ni */", "<!-- k -->"]
        );
    }

    #[test]
    fn passes_over_what_never_closes() {
        assert_eq!(to_span_texts("/* 'a'\n\"b\n'c'"), ["'a'", "'c'"]);
        assert_eq!(to_span_texts("\"a\\\n\"b\""), ["\"b\""]);
        assert_eq!(to_span_texts("'a\\"), [""; 0]);
    }

    #[test]
    fn stays_linear_on_hostile_text() {
        let started_at = Instant::now();
        for hostile_text in ["/*'a'", "\"\\\"'a'\\", "<!--\"a\""] {
            TextSpans::new(&hostile_text.repeat(200_000)).count();
        }
        assert!(started_at.elapsed().as_secs() < 5);
    }
}
