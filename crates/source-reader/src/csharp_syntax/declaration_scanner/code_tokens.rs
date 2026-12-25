//! Splits the code of a C# file into its words and its punctuation marks. A text, a character, a comment and a
//! preprocessor line leave nothing, and neither does code that only another build compiles. The scan goes over each
//! part of a file once, whatever the file holds.

/// Limits the characters between the escape sign of a character such as `'\U0001F600'` and its last quote.
const MAXIMUM_ESCAPE_LENGTH: usize = 10;

/// Holds one word or one punctuation mark of the code.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct CodeToken<'source> {
    /// Holds the text of the word or of the punctuation mark, such as `{` or `::`.
    pub(super) text: &'source str,
    /// Marks the first byte of the word or the punctuation mark in the file.
    pub(super) start: usize,
}

impl CodeToken<'_> {
    /// Says whether the token is a punctuation mark. An `@` starts a name.
    pub(super) fn is_punctuation(&self) -> bool {
        self.text.starts_with(|text_character: char| {
            text_character.is_ascii_punctuation() && !matches!(text_character, '@' | '_')
        })
    }
}

/// Lists the words and the punctuation marks of a file in their order.
pub(super) struct CodeTokens<'source> {
    /// Holds the file's text.
    source_text: &'source str,
    /// Marks the next byte to read.
    next_byte: usize,
    /// Says whether the line has only blanks before the next byte.
    is_line_start: bool,
}

/// Holds a text that the scan is inside of.
struct OpenText {
    /// Counts the quotes that end the text.
    quote_count: usize,
    /// Counts the braces that start code inside the text. A text that holds no code has none.
    brace_count: usize,
    /// Marks a text such as `@"C:\files"`, whose backslash is a character like any other.
    is_verbatim: bool,
    /// Counts the open braces of the code inside the text.
    code_depth: usize,
}

impl<'source> Iterator for CodeTokens<'source> {
    type Item = CodeToken<'source>;

    /// Returns the next word or punctuation mark and passes over everything before it.
    fn next(&mut self) -> Option<CodeToken<'source>> {
        loop {
            let mut next_characters = self.unread_text().chars();
            let next_character = next_characters.next()?;
            let is_name_sign = next_character == '@' && next_characters.next().is_some_and(is_word_character);

            // only blanks can stand before a preprocessor line, or the byte order mark of the file
            let is_line_start = self.is_line_start;
            let is_blank = next_character.is_whitespace() || next_character == '\u{feff}';
            self.is_line_start = next_character == '\n' || (is_line_start && is_blank);
            match next_character {
                '#' if is_line_start => self.skip_directive(),
                '\'' => self.skip_character(),
                '/' if self.skip_comment() => {}
                '"' | '$' | '@' if !is_name_sign => self.skip_text(),
                _ if is_name_sign || is_word_character(next_character) => return Some(self.read_word()),
                ':' if self.unread_byte_at(1) == Some(b':') => return Some(self.take_token(2)),
                _ if next_character.is_ascii_punctuation() => return Some(self.take_token(1)),
                _ => self.next_byte += next_character.len_utf8(),
            }
        }
    }
}

impl<'source> CodeTokens<'source> {
    /// Starts at the first character of a file.
    pub(super) fn new(source_text: &'source str) -> Self {
        Self {
            source_text,
            next_byte: 0,
            is_line_start: true,
        }
    }

    /// Returns the file's text from a byte up to the end of the last word or punctuation mark.
    pub(super) fn text_since(&self, first_byte: usize) -> &'source str {
        self.source_text.get(first_byte..self.next_byte).unwrap_or_default()
    }

    /// Returns the text that the scan has not read yet.
    fn unread_text(&self) -> &'source str {
        self.source_text.get(self.next_byte..).unwrap_or_default()
    }

    /// Returns a byte of the text that the scan has not read yet, or nothing after its end.
    fn unread_byte_at(&self, byte_offset: usize) -> Option<u8> {
        self.source_text.as_bytes().get(self.next_byte + byte_offset).copied()
    }

    /// Counts the bytes in a row that pass a test, from the next byte on.
    fn count_repeated(&self, is_repeated_byte: impl Fn(u8) -> bool) -> usize {
        let unread_bytes = self.source_text.as_bytes().get(self.next_byte..).unwrap_or_default();
        unread_bytes
            .iter()
            .take_while(|text_byte| is_repeated_byte(**text_byte))
            .count()
    }

    /// Returns the next bytes as a word or a punctuation mark and goes on after them.
    fn take_token(&mut self, token_length: usize) -> CodeToken<'source> {
        let token_start = self.next_byte;
        self.next_byte += token_length;
        CodeToken {
            text: self.text_since(token_start),
            start: token_start,
        }
    }

    /// Reads a word. The sign `@` belongs to a name such as `@event`.
    fn read_word(&mut self) -> CodeToken<'source> {
        let unread_text = self.unread_text();
        let mut later_characters = unread_text.char_indices().skip(1);
        let word_end = later_characters.find(|(_, text_character)| !is_word_character(*text_character));
        self.take_token(word_end.map_or(unread_text.len(), |(word_end, _)| word_end))
    }

    /// Goes on at the end of the line and returns what the line still holds.
    fn skip_line(&mut self) -> &'source str {
        let line_start = self.next_byte;
        self.next_byte += self.count_repeated(|text_byte| text_byte != b'\n');
        self.text_since(line_start)
    }

    /// Skips a comment. Returns whether one starts at the next byte.
    fn skip_comment(&mut self) -> bool {
        match self.unread_byte_at(1) {
            Some(b'/') => {
                self.skip_line();
            }
            Some(b'*') => {
                // a comment with no end goes on up to the end of the file
                self.next_byte += 2;
                let unread_text = self.unread_text();
                let comment_end = unread_text.find("*/").map(|end_mark_start| end_mark_start + 2);
                self.next_byte += comment_end.unwrap_or(unread_text.len());
            }
            _ => return false,
        }
        true
    }

    /// Skips a preprocessor line. The first branch of an `#if` is the code, as it is for the parser.
    fn skip_directive(&mut self) {
        if !matches!(to_directive_name(self.skip_line()), "elif" | "else") {
            return;
        }

        // pass over the other branches up to the end of the `#if`. an `#if` inside a branch has an end of its own
        let mut open_if_count = 1;
        while open_if_count > 0 && self.unread_byte_at(0).is_some() {
            self.next_byte += 1;
            match to_directive_name(self.skip_line()) {
                "if" => open_if_count += 1,
                "endif" => open_if_count -= 1,
                _ => {}
            }
        }
    }

    /// Skips a character such as `'{'` or `'\''`. A quote that starts no character is a sign with no meaning.
    fn skip_character(&mut self) {
        let mut later_characters = self.unread_text().char_indices().skip(1);
        let is_escaped = later_characters
            .next()
            .is_some_and(|(_, text_character)| text_character == '\\');

        // the character after an escape sign can be a quote
        let mut last_characters = if is_escaped {
            later_characters.next();
            later_characters.take(MAXIMUM_ESCAPE_LENGTH)
        } else {
            later_characters.take(1)
        };

        // go on after the last quote, or after the first one if the last one is missing
        let last_quote = last_characters.find(|(_, text_character)| *text_character == '\'');
        self.next_byte += last_quote.map_or(1, |(quote_offset, _)| quote_offset + 1);
    }

    /// Skips a text with the code inside it. That code can hold a text with code too, so the open texts are in a list.
    fn skip_text(&mut self) {
        let mut open_texts = Vec::new();
        let mut next_text = self.open_text();
        loop {
            // go through the newest text up to its end or up to the code inside it
            if let Some(open_text) = next_text
                && self.skip_to_code(&open_text)
            {
                open_texts.push(open_text);
            }

            // go through the code of the innermost text up to the next text, which is one inside the code or the same
            // one
            let Some(outer_text) = open_texts.last_mut() else {
                return;
            };
            next_text = self.skip_to_text(outer_text).or_else(|| open_texts.pop());
        }
    }

    /// Opens a text such as `"…"`, `@"…"`, `$"…"` or `$$"""…"""`. Returns nothing if the signs start no text or an
    /// empty one.
    fn open_text(&mut self) -> Option<OpenText> {
        let prefix_start = self.next_byte;
        self.next_byte += self.count_repeated(|text_byte| matches!(text_byte, b'$' | b'@'));
        let prefix_text = self.text_since(prefix_start);
        let is_verbatim = prefix_text.contains('@');

        // three quotes or more start a text that ends with as many. two are an empty text
        let quote_count = self.count_repeated(|text_byte| text_byte == b'"');
        let opening_quote_count = if is_verbatim {
            quote_count.min(1)
        } else {
            quote_count
        };
        self.next_byte += opening_quote_count;
        (opening_quote_count != 0 && opening_quote_count != 2).then(|| OpenText {
            quote_count: opening_quote_count,
            brace_count: prefix_text.matches('$').count(),
            is_verbatim,
            code_depth: 0,
        })
    }

    /// Goes through a text up to its end or up to the code inside it. Returns whether it stops at that code.
    fn skip_to_code(&mut self, open_text: &OpenText) -> bool {
        let is_raw = open_text.quote_count > 1;
        let is_plain_text = !is_raw && !open_text.is_verbatim;
        while let Some(next_byte) = self.unread_byte_at(0) {
            let repeated_count =
                self.count_repeated(|text_byte| text_byte == next_byte && matches!(text_byte, b'"' | b'{'));
            self.next_byte += repeated_count.max(1);
            match next_byte {
                // a plain text ends with its line, even if its last quote is missing
                b'\n' if is_plain_text => return false,
                b'\\' if is_plain_text => self.next_byte += 1,

                // two quotes stand for one in a verbatim text. a raw text can hold fewer quotes than end it
                b'"' if open_text.is_verbatim && repeated_count.is_multiple_of(2) => {}
                b'"' if repeated_count >= open_text.quote_count => return false,

                // two braces stand for one, and a raw text can hold fewer braces than start its code
                b'{' if is_raw && open_text.brace_count > 0 && repeated_count >= open_text.brace_count => return true,
                b'{' if !is_raw && open_text.brace_count > 0 && repeated_count % 2 == 1 => return true,
                _ => {}
            }
        }
        false
    }

    /// Goes through the code inside a text up to the next text. Returns a text that starts inside the code, or nothing
    /// if the code ends.
    fn skip_to_text(&mut self, outer_text: &mut OpenText) -> Option<OpenText> {
        while let Some(next_byte) = self.unread_byte_at(0) {
            match next_byte {
                b'"' | b'$' | b'@' => {
                    if let Some(inner_text) = self.open_text() {
                        return Some(inner_text);
                    }
                }
                b'\'' => self.skip_character(),
                b'/' if self.skip_comment() => {}
                b'}' if outer_text.code_depth == 0 => {
                    // the code ends with as many braces as it starts with
                    let brace_count = self.count_repeated(|text_byte| text_byte == b'}');
                    self.next_byte += brace_count.min(outer_text.brace_count);
                    return None;
                }
                _ => {
                    // the code can hold braces of its own
                    outer_text.code_depth += usize::from(next_byte == b'{');
                    outer_text.code_depth -= usize::from(next_byte == b'}');
                    // go on to the next byte
                    self.next_byte += 1;
                }
            }
        }
        None
    }
}

/// Says whether a character can stand in a name.
fn is_word_character(text_character: char) -> bool {
    text_character.is_alphanumeric() || text_character == '_'
}

/// Returns the name of a preprocessor line, such as `endif`, or no text for any other line.
fn to_directive_name(line_text: &str) -> &str {
    let directive_text = line_text
        .trim_start()
        .strip_prefix('#')
        .unwrap_or_default()
        .trim_start();

    // a comment or a condition can follow the name
    let name_end = directive_text.find(|text_character: char| !text_character.is_ascii_lowercase());
    directive_text
        .get(..name_end.unwrap_or(directive_text.len()))
        .unwrap_or_default()
}
