//! Lists the words and the signs of a Swift file without parsing it. Comments, the texts of strings and regular
//! expressions hold no code, so a rule on tokens never changes them.

/// Limits the length of a regular expression between number signs. A crafted file can open thousands without an end.
const PATTERN_LIMIT: usize = 4_000;

/// Says what a token is.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TokenKind {
    /// A name, a keyword or a number.
    Word,
    /// An attribute with its at sign, such as `@available`.
    Attribute,
    /// A word after a number sign, such as `#if` or `#Preview`.
    Directive,
    /// The quote that opens a string. The code of its interpolations follows as tokens.
    Text,
    /// A whole regular expression between its slashes.
    Pattern,
    /// An arrow, or one other punctuation mark or operator character.
    Sign,
}

/// Holds a token and its place in the file.
#[derive(Clone, Copy, Debug)]
pub struct CodeToken {
    /// Says what the token is.
    pub kind: TokenKind,
    /// Marks the token's first byte.
    pub start: usize,
    /// Marks the byte after the token.
    pub end: usize,
    /// Tells whether only spaces and comments stand between the token and the start of its line.
    pub is_line_start: bool,
}

/// Holds one piece of a string's text, from a quote or an interpolation up to the next one.
#[derive(Clone, Copy, Debug)]
pub struct TextPart {
    /// Marks the first byte of the text.
    pub start: usize,
    /// Marks the byte after the text, where the closing quote or the interpolation starts.
    pub end: usize,
    /// Counts the number signs around the string's quotes.
    pub sign_count: usize,
    /// Tells whether an interpolation ends the piece.
    pub is_before_interpolation: bool,
    /// Tells whether the string opens right before the piece.
    pub is_first: bool,
}

/// Holds a string or an interpolation that is open at the position of the scan.
enum OpenPart {
    /// A string with the number signs around its quotes.
    Text {
        /// Counts the number signs on each side.
        sign_count: usize,
        /// Marks a string of three quotes. No other one goes over several lines.
        is_multiline: bool,
    },
    /// The code of an interpolation.
    Interpolation {
        /// Counts the open brackets inside the interpolation.
        open_brackets: usize,
    },
}

/// Scans one file.
struct TokenScanner<'source> {
    /// Holds the file's bytes. Every sign that the scan looks for is one byte.
    source_bytes: &'source [u8],
    /// Marks the position of the scan.
    position: usize,
    /// Holds the strings and the interpolations around the position. A stack of its own can't overflow the thread's.
    open_parts: Vec<OpenPart>,
    /// Tells whether a token starts its line.
    is_line_start: bool,
    /// Lists the tokens so far.
    code_tokens: Vec<CodeToken>,
    /// Lists the pieces of the strings so far.
    text_parts: Vec<TextPart>,
}

/// Lists the tokens of a Swift file and the pieces of its strings.
pub fn list_tokens(source_text: &str) -> (Vec<CodeToken>, Vec<TextPart>) {
    let mut token_scanner = TokenScanner {
        source_bytes: source_text.as_bytes(),
        position: 0,
        open_parts: Vec::new(),
        is_line_start: true,
        code_tokens: Vec::with_capacity(source_text.len() / 8),
        text_parts: Vec::new(),
    };

    // read the text of an open string, or the code outside of every string
    while token_scanner.position < source_text.len() {
        if let Some(OpenPart::Text {
            sign_count,
            is_multiline,
        }) = token_scanner.open_parts.last()
        {
            token_scanner.read_text(*sign_count, *is_multiline);
        } else {
            token_scanner.read_code();
        }
    }

    (token_scanner.code_tokens, token_scanner.text_parts)
}

/// Tells whether a byte belongs to a name. Every byte of a letter outside ASCII does.
fn is_name_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$' || byte >= 0x80
}

impl TokenScanner<'_> {
    /// Returns the byte at a distance from the position, or zero past the end.
    fn peek(&self, distance: usize) -> u8 {
        self.source_bytes
            .get(self.position + distance)
            .copied()
            .unwrap_or_default()
    }

    /// Tells whether a text stands at the position.
    fn starts_with(&self, expected_text: &str) -> bool {
        self.source_bytes[self.position..].starts_with(expected_text.as_bytes())
    }

    /// Counts the bytes from the position on that a test accepts.
    fn count_while(&self, is_accepted: impl Fn(u8) -> bool) -> usize {
        let next_bytes = &self.source_bytes[self.position..];
        next_bytes
            .iter()
            .position(|byte| !is_accepted(*byte))
            .unwrap_or(next_bytes.len())
    }

    /// Adds a token and goes on after it.
    fn add_token(&mut self, kind: TokenKind, length: usize) {
        let end = (self.position + length).min(self.source_bytes.len());
        self.code_tokens.push(CodeToken {
            kind,
            start: self.position,
            end,
            is_line_start: self.is_line_start,
        });
        self.is_line_start = false;
        self.position = end;
    }

    /// Reads one piece of code: a comment, a space, the start of a string or a token.
    fn read_code(&mut self) {
        match self.peek(0) {
            b'\n' => {
                self.is_line_start = true;
                self.position += 1;
            }
            byte if byte.is_ascii_whitespace() => self.position += 1,
            b'/' if self.peek(1) == b'/' => self.position += self.count_while(|byte| byte != b'\n'),
            b'/' if self.peek(1) == b'*' => self.skip_block_comment(),
            b'"' => self.open_text(0),
            b'#' => self.read_number_sign(),
            b'@' if is_name_byte(self.peek(1)) => {
                self.position += 1;
                let name_length = self.count_while(is_name_byte);
                self.position -= 1;
                self.add_token(TokenKind::Attribute, name_length + 1);
            }
            // a keyword between backticks is a name
            b'`' => {
                self.position += 1;
                let name_length = self.count_while(|byte| byte != b'`' && byte != b'\n');
                self.position -= 1;
                self.add_token(TokenKind::Word, name_length + 2);
            }
            // read a name, a keyword or a number
            byte if is_name_byte(byte) => {
                let name_length = self.count_while(is_name_byte);
                self.add_token(TokenKind::Word, name_length);
            }
            // a slash starts a pattern or divides
            b'/' => match self.measure_pattern() {
                Some(pattern_length) => self.add_token(TokenKind::Pattern, pattern_length),
                None => self.add_token(TokenKind::Sign, 1),
            },
            b'-' if self.peek(1) == b'>' => self.add_token(TokenKind::Sign, 2),
            byte => self.read_sign(byte),
        }
    }

    /// Reads a sign and counts the brackets of an interpolation, whose last bracket goes back to the string.
    fn read_sign(&mut self, byte: u8) {
        if let Some(OpenPart::Interpolation { open_brackets }) = self.open_parts.last_mut() {
            match byte {
                b'(' => *open_brackets += 1,
                b')' if *open_brackets == 0 => {
                    self.open_parts.pop();
                    self.position += 1;
                    return;
                }
                b')' => *open_brackets -= 1,
                _ => {}
            }
        }
        self.add_token(TokenKind::Sign, 1);
    }

    /// Skips a comment of one or more lines. Swift's comments hold comments.
    fn skip_block_comment(&mut self) {
        let mut open_comments = 0_usize;

        // go on up to the end of the outermost comment
        while self.position < self.source_bytes.len() {
            if self.starts_with("/*") {
                // count a comment inside the comment
                open_comments += 1;
                self.position += 2;
            } else if self.starts_with("*/") {
                // end at the partner of the first opening signs
                open_comments -= 1;
                self.position += 2;
                if open_comments == 0 {
                    return;
                }
            } else {
                // a line that ends inside the comment ends for the next token too
                self.is_line_start |= self.peek(0) == b'\n';
                self.position += 1;
            }
        }
    }

    /// Reads what starts with a number sign: a raw string, a regular expression or a directive.
    fn read_number_sign(&mut self) {
        let sign_count = self.count_while(|byte| byte == b'#');
        match self.peek(sign_count) {
            b'"' => self.open_text(sign_count),
            b'/' => {
                // such a pattern ends with a slash and as many signs, on any line
                let closing_text = format!("/{}", "#".repeat(sign_count));
                let pattern_start = self.position + sign_count + 1;
                let pattern_end = (pattern_start + PATTERN_LIMIT).min(self.source_bytes.len());

                // measure the pattern up to its closing signs
                let pattern_bytes = &self.source_bytes[pattern_start..pattern_end];
                let pattern_length = pattern_bytes
                    .windows(closing_text.len())
                    .position(|window| window == closing_text.as_bytes())
                    .map_or(sign_count, |distance| sign_count + 1 + distance + closing_text.len());
                self.add_token(TokenKind::Pattern, pattern_length);
            }
            // Consume an unmatched run together, without recounting its suffixes.
            _ if sign_count > 1 => self.add_token(TokenKind::Directive, sign_count),
            // read the name of a directive or a macro
            _ => {
                self.position += 1;
                let name_length = self.count_while(is_name_byte);
                self.position -= 1;
                self.add_token(TokenKind::Directive, name_length + 1);
            }
        }
    }

    /// Opens a string after its number signs.
    fn open_text(&mut self, sign_count: usize) {
        self.position += sign_count;

        // the text of several lines starts on the next line. #"""# holds one quote
        let is_multiline = self.starts_with("\"\"\"")
            && self.source_bytes[self.position + 3..]
                .iter()
                .find(|byte| !matches!(byte, b' ' | b'\t' | b'\r'))
                .is_none_or(|byte| *byte == b'\n');
        self.position -= sign_count;

        // add the signs and the quotes as one token and read the text after it
        let quote_count = if is_multiline {
            3
        } else {
            1
        };
        self.add_token(TokenKind::Text, sign_count + quote_count);
        self.open_parts.push(OpenPart::Text {
            sign_count,
            is_multiline,
        });
    }

    /// Reads a string up to its end or to its next interpolation.
    fn read_text(&mut self, sign_count: usize, is_multiline: bool) {
        let is_followed_by_signs =
            |scanner: &Self, distance: usize| (0..sign_count).all(|index| scanner.peek(distance + index) == b'#');

        // start a piece of the text. the first one follows the quote
        let start = self.position;
        let last_token = self.code_tokens.last();
        let is_first =
            last_token.is_some_and(|code_token| code_token.kind == TokenKind::Text && code_token.end == start);
        let mut text_part = TextPart {
            start,
            end: self.source_bytes.len(),
            sign_count,
            is_before_interpolation: false,
            is_first,
        };

        // go on to the end of the string, to an interpolation or to the end of the file
        while self.position < self.source_bytes.len() {
            match self.peek(0) {
                // end the piece at an interpolation and pass over any other sign after a backslash
                b'\\' if is_followed_by_signs(self, 1) => {
                    self.position += 1 + sign_count;
                    if self.peek(0) == b'(' {
                        text_part.end = self.position - 1 - sign_count;
                        text_part.is_before_interpolation = true;
                        self.text_parts.push(text_part);
                        self.open_parts.push(OpenPart::Interpolation { open_brackets: 0 });
                    }

                    // go on after the bracket or the sign
                    self.position += 1;
                    if text_part.is_before_interpolation {
                        return;
                    }
                }
                // end the string at as many quotes and signs as opened it
                b'"' if !is_multiline && is_followed_by_signs(self, 1) => {
                    self.close_text(text_part, 1);
                    return;
                }
                b'"' if is_multiline && self.starts_with("\"\"\"") && is_followed_by_signs(self, 3) => {
                    self.close_text(text_part, 3);
                    return;
                }
                // nothing closes the string on its line
                b'\n' if !is_multiline => {
                    self.open_parts.pop();
                    return;
                }
                _ => self.position += 1,
            }
        }
    }

    /// Ends the last piece of a string and goes on after its quotes and number signs.
    fn close_text(&mut self, mut text_part: TextPart, quote_count: usize) {
        text_part.end = self.position;
        self.position += quote_count + text_part.sign_count;
        self.text_parts.push(text_part);
        self.open_parts.pop();
    }

    /// Returns the length of a regular expression between slashes, if one starts at the position. A division follows a
    /// value, and a pattern neither starts nor ends with a space.
    fn measure_pattern(&self) -> Option<usize> {
        let is_after_value = self
            .code_tokens
            .last()
            .is_some_and(|code_token| self.ends_value(code_token));
        if is_after_value || matches!(self.peek(1), b' ' | b'\t' | b'\n' | b'=' | b')' | 0) {
            return None;
        }

        // look for the closing slash on the same line
        let mut distance = 1;
        loop {
            if distance > PATTERN_LIMIT {
                return None;
            }
            match self.peek(distance) {
                0 | b'\n' => return None,
                b'\\' => distance += 2,
                b'/' if !matches!(self.peek(distance - 1), b' ' | b'\t') => return Some(distance + 1),
                b'/' => return None,
                _ => distance += 1,
            }
        }
    }

    /// Tells whether a token can end a value, so that a slash after it divides.
    fn ends_value(&self, code_token: &CodeToken) -> bool {
        let token_bytes = &self.source_bytes[code_token.start..code_token.end];
        match code_token.kind {
            TokenKind::Word => !matches!(
                token_bytes,
                b"return" | b"in" | b"case" | b"where" | b"if" | b"guard" | b"while" | b"try" | b"await" | b"is"
            ),
            TokenKind::Text | TokenKind::Pattern => true,
            TokenKind::Attribute | TokenKind::Directive => false,
            TokenKind::Sign => matches!(token_bytes, b")" | b"]" | b"}" | b"!" | b"?"),
        }
    }
}
