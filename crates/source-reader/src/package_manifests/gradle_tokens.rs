//! Splits a Gradle script into tokens. The Groovy DSL and the Kotlin DSL share every token that a literal
//! declaration of a build file uses.

mod text_tokens;

/// Names the kinds of token.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TokenKind {
    /// Holds a name or a keyword. A Kotlin name in backticks holds the name without the backticks.
    Name,
    /// Holds a quoted text as written, without its quotes. A template such as `$name` stays a template. A Groovy
    /// text between slashes is a text too.
    Text,
    /// Holds a number, such as `21` or `1.8`.
    Number,
    /// Holds one character of punctuation.
    Symbol,
    /// Marks the end of a line.
    LineBreak,
}

/// Holds one token of a Gradle script.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct GradleToken<'text> {
    /// Says what the token is.
    pub kind: TokenKind,
    /// Holds the token's text. A quoted text holds what is between its quotes.
    pub text: &'text str,
    /// Holds the line that the token starts on.
    pub line: usize,
    /// Holds the byte offset of the token's first character in the script.
    pub start: usize,
    /// Holds the byte offset after the token's last character.
    pub end: usize,
}

impl GradleToken<'_> {
    /// Says whether the token is a name with this text.
    pub fn is_name(&self, name: &str) -> bool {
        self.kind == TokenKind::Name && self.text == name
    }

    /// Says whether the token is this character of punctuation.
    pub fn is_symbol(&self, symbol: &str) -> bool {
        self.kind == TokenKind::Symbol && self.text == symbol
    }

    /// Says whether the token is a quoted text.
    pub fn is_text(&self) -> bool {
        self.kind == TokenKind::Text
    }

    /// Says whether the token ends a value. A name, a text, a number and a closing bracket do.
    fn ends_value(&self) -> bool {
        // ponytail: a keyword such as `return` counts as a value, so a slash after it divides. list the keywords
        // if a build file opens a text between slashes after a keyword
        match self.kind {
            TokenKind::Name | TokenKind::Text | TokenKind::Number => true,
            TokenKind::Symbol => matches!(self.text, ")" | "]" | "}"),
            TokenKind::LineBreak => false,
        }
    }
}

/// Reads the tokens of a Gradle script in order.
pub struct GradleTokens<'text> {
    /// Holds the script.
    script_text: &'text str,
    /// Holds the byte offset of the next token.
    offset: usize,
    /// Holds the line of the next token. The first line is 1.
    line: usize,
    /// Says whether the script is a Kotlin script. A Kotlin block comment ends only once every comment inside it has
    /// ended. A Groovy script can hold a text between slashes.
    is_kotlin_script: bool,
    /// Says whether the last token ends a value. A slash after a value divides. Any other slash can open a Groovy
    /// text between slashes.
    is_after_value: bool,
    /// Holds the last line that closed no text for one of its slashes. The value is 0 before the first such line.
    unclosed_slash_line: usize,
}

impl<'text> GradleTokens<'text> {
    /// Starts at the first token of a script. A path that ends in `.kts` names a Kotlin script.
    pub fn new(script_path: &str, script_text: &'text str) -> Self {
        Self {
            script_text,
            offset: 0,
            line: 1,
            is_kotlin_script: script_path.ends_with(".kts"),
            is_after_value: false,
            unclosed_slash_line: 0,
        }
    }
}

impl<'text> Iterator for GradleTokens<'text> {
    type Item = GradleToken<'text>;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            // skip a blank. a byte order mark at the start of a file is a blank too
            let script_rest = &self.script_text[self.offset..];
            let first_character = script_rest.chars().next()?;
            let is_blank = first_character.is_whitespace() || first_character == '\u{feff}';
            if is_blank && first_character != '\n' {
                self.offset += first_character.len_utf8();
                continue;
            }

            // skip a comment or return the token at the offset
            match script_rest.get(..2) {
                Some("//") => self.offset += script_rest.find('\n').unwrap_or(script_rest.len()),
                Some("/*") => self.skip_block_comment(),
                _ => return Some(self.read_token(first_character, script_rest)),
            }
        }
    }
}

impl<'text> GradleTokens<'text> {
    /// Reads the token that starts with a character.
    fn read_token(&mut self, first_character: char, script_rest: &'text str) -> GradleToken<'text> {
        let script_token = match first_character {
            '\n' => {
                let line_break = self.take_token(TokenKind::LineBreak, 1);
                self.line += 1;
                line_break
            }
            '"' | '\'' => self.read_text(first_character),
            '`' => self.read_backtick_name(script_rest),
            '/' if !self.is_kotlin_script && !self.is_after_value => self.read_text_between_slashes(script_rest),
            _ if first_character.is_ascii_digit() => self.take_token(TokenKind::Number, to_number_length(script_rest)),
            _ if is_name_character(first_character) => {
                let name_end = script_rest.find(|character| !is_name_character(character));
                self.take_token(TokenKind::Name, name_end.unwrap_or(script_rest.len()))
            }
            _ => self.take_token(TokenKind::Symbol, first_character.len_utf8()),
        };

        // remember whether a slash after the token divides
        self.is_after_value = script_token.ends_value();
        script_token
    }

    /// Reads a Kotlin name in backticks, such as `java-library`. A backtick that no backtick closes is punctuation.
    fn read_backtick_name(&mut self, script_rest: &'text str) -> GradleToken<'text> {
        let name_length = script_rest[1..].find(['`', '\n']);
        let Some(name_length) = name_length.filter(|name_length| script_rest[1 + name_length..].starts_with('`'))
        else {
            return self.take_token(TokenKind::Symbol, 1);
        };

        // keep the name without its backticks
        let backtick_name = self.take_token(TokenKind::Name, name_length + 2);
        GradleToken {
            text: &backtick_name.text[1..=name_length],
            ..backtick_name
        }
    }

    /// Returns a token of a kind that starts at the next offset. Moves the offset past the token.
    fn take_token(&mut self, token_kind: TokenKind, token_length: usize) -> GradleToken<'text> {
        let token_start = self.offset;
        self.offset += token_length;
        GradleToken {
            kind: token_kind,
            text: &self.script_text[token_start..self.offset],
            line: self.line,
            start: token_start,
            end: self.offset,
        }
    }

    /// Moves past a block comment and counts its lines.
    fn skip_block_comment(&mut self) {
        let script_bytes = self.script_text.as_bytes();
        let mut open_comment_count = 1_usize;
        let mut comment_offset = self.offset + 2;
        while open_comment_count > 0 && comment_offset < script_bytes.len() {
            // close a comment or open a comment inside a Kotlin comment
            let comment_bytes = &script_bytes[comment_offset..];
            if comment_bytes.starts_with(b"*/") {
                open_comment_count -= 1;
                comment_offset += 2;
            } else if self.is_kotlin_script && comment_bytes.starts_with(b"/*") {
                open_comment_count += 1;
                comment_offset += 2;
            } else {
                // step over one byte and count a line break
                self.line += usize::from(comment_bytes[0] == b'\n');
                comment_offset += 1;
            }
        }
        self.offset = comment_offset;
    }
}

/// Says whether a character can be part of a name. Groovy allows a dollar sign in a name.
fn is_name_character(character: char) -> bool {
    character.is_alphanumeric() || character == '_' || character == '$'
}

/// Counts the bytes of a number. A point is part of the number only before a digit, so `1.8` is one number.
fn to_number_length(script_rest: &str) -> usize {
    let number_bytes = script_rest.as_bytes();
    let mut number_length = 0;
    while let Some(&number_byte) = number_bytes.get(number_length) {
        // end the number before a byte that is no digit, no letter and no point before a digit
        let has_next_digit = number_bytes.get(number_length + 1).is_some_and(u8::is_ascii_digit);
        if !(number_byte.is_ascii_alphanumeric() || number_byte == b'_' || number_byte == b'.' && has_next_digit) {
            break;
        }
        number_length += 1;
    }
    number_length
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the tokens of a Kotlin script as their kinds and texts.
    pub(super) fn list_tokens(script_text: &str) -> Vec<(TokenKind, &str)> {
        GradleTokens::new("build.gradle.kts", script_text)
            .map(|script_token| (script_token.kind, script_token.text))
            .collect()
    }

    #[test]
    fn reads_names_texts_numbers_and_punctuation() {
        assert_eq!(
            list_tokens("implementation(\"g:a:1\") // why\nsourceCompatibility = 1.8\n`java-library`"),
            [
                (TokenKind::Name, "implementation"),
                (TokenKind::Symbol, "("),
                (TokenKind::Text, "g:a:1"),
                (TokenKind::Symbol, ")"),
                (TokenKind::LineBreak, "\n"),
                (TokenKind::Name, "sourceCompatibility"),
                (TokenKind::Symbol, "="),
                (TokenKind::Number, "1.8"),
                (TokenKind::LineBreak, "\n"),
                (TokenKind::Name, "java-library"),
            ]
        );
    }

    #[test]
    fn nests_block_comments_in_kotlin_alone() {
        let script_text = "/* one /* two */ three */ four\n/* five\n */ six";
        let list_names = |script_path: &str| -> Vec<(&str, usize)> {
            GradleTokens::new(script_path, script_text)
                .filter(|script_token| script_token.kind == TokenKind::Name)
                .map(|script_token| (script_token.text, script_token.line))
                .collect()
        };

        // end the outer comment at its own end in Kotlin and at the first end in Groovy
        assert_eq!(list_names("build.gradle.kts"), [("four", 1), ("six", 3)]);
        assert_eq!(list_names("build.gradle"), [("three", 1), ("four", 1), ("six", 3)]);
    }

    #[test]
    fn skips_a_byte_order_mark_and_reads_other_characters_as_punctuation() {
        assert_eq!(
            list_tokens("\u{feff}héllo → x"),
            [
                (TokenKind::Name, "héllo"),
                (TokenKind::Symbol, "→"),
                (TokenKind::Name, "x")
            ]
        );
    }
}
