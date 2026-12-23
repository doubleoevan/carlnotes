//! Reads the quoted texts, the texts in three quotes and the Groovy texts between slashes of a Gradle script.

use crate::package_manifests::gradle_tokens::{GradleToken, GradleTokens, TokenKind};

impl<'text> GradleTokens<'text> {
    /// Reads a quoted text. Three quotes open a text that runs over lines.
    pub(super) fn read_text(&mut self, quote_character: char) -> GradleToken<'text> {
        // find where the text starts, where it ends and where its closing quotes end
        let script_text = self.script_text;
        let triple_quote = match quote_character {
            '"' => "\"\"\"",
            _ => "'''",
        };
        let (text_start, (text_end, token_end)) = if script_text[self.offset..].starts_with(triple_quote) {
            let text_start = self.offset + triple_quote.len();
            (text_start, find_triple_quote_end(script_text, text_start, triple_quote))
        } else {
            let text_start = self.offset + 1;
            (
                text_start,
                find_text_end(script_text.as_bytes(), text_start, quote_character),
            )
        };

        // move past the text and count the lines that it runs over
        let text_token = GradleToken {
            kind: TokenKind::Text,
            text: &script_text[text_start..text_end],
            line: self.line,
            start: self.offset,
            end: token_end,
        };
        self.line += script_text[self.offset..token_end].matches('\n').count();
        self.offset = token_end;
        text_token
    }

    /// Reads a Groovy text between slashes, such as the pattern `/-rc\d+/`. A backslash keeps a slash in the text.
    /// A slash that no slash closes on its line is punctuation.
    pub(super) fn read_text_between_slashes(&mut self, script_rest: &'text str) -> GradleToken<'text> {
        // a line that closes no text for one slash closes none for a later slash
        if self.unclosed_slash_line == self.line {
            return self.take_token(TokenKind::Symbol, 1);
        }

        // find the slash that closes the text on its line. a slash after a backslash closes nothing
        let closed_text_length = script_rest
            .as_bytes()
            .windows(2)
            .take_while(|byte_pair| byte_pair[1] != b'\n')
            .position(|byte_pair| byte_pair[1] == b'/' && byte_pair[0] != b'\\');

        // remember a line that closes no text. keep the text without its slashes otherwise
        let Some(text_length) = closed_text_length else {
            self.unclosed_slash_line = self.line;
            return self.take_token(TokenKind::Symbol, 1);
        };
        let slash_text = self.take_token(TokenKind::Text, text_length + 2);
        GradleToken {
            text: &slash_text.text[1..=text_length],
            ..slash_text
        }
    }
}

/// Finds where a text in three quotes ends. Returns the offset of its closing quotes and the offset after the
/// closing quotes. A text that no quotes close ends at the end of the script.
fn find_triple_quote_end(script_text: &str, text_start: usize, triple_quote: &str) -> (usize, usize) {
    match script_text[text_start..].find(triple_quote) {
        Some(text_length) => (text_start + text_length, text_start + text_length + triple_quote.len()),
        None => (script_text.len(), script_text.len()),
    }
}

/// Finds where a text on one line ends. Returns the offset of its closing quote and the offset after that quote.
/// A text that no quote closes ends at the end of its line.
fn find_text_end(script_bytes: &[u8], text_start: usize, quote_character: char) -> (usize, usize) {
    // ponytail: a quoted text inside a template is skipped as plain text. a template inside that text can end the
    // outer text early. track the templates on a stack if a build file ever nests templates
    let mut byte_offset = text_start;
    let mut open_brace_count = 0_usize;
    let mut template_quote = None;
    while let Some(&script_byte) = script_bytes.get(byte_offset) {
        // stop at the end of the line. skip the character after a backslash
        if script_byte == b'\n' {
            break;
        }
        if script_byte == b'\\' {
            byte_offset += 2;
            continue;
        }

        // skip a text inside a template up to its closing quote
        if let Some(open_quote) = template_quote {
            template_quote = (script_byte != open_quote).then_some(open_quote);
            byte_offset += 1;
            continue;
        }

        // end the text at its closing quote. a `${` in double quotes opens a template that ends at its brace
        match script_byte {
            b'{' if open_brace_count > 0 => open_brace_count += 1,
            b'}' if open_brace_count > 0 => open_brace_count -= 1,
            b'"' | b'\'' if open_brace_count > 0 => template_quote = Some(script_byte),
            _ if open_brace_count > 0 => {}
            _ if char::from(script_byte) == quote_character => return (byte_offset, byte_offset + 1),
            b'$' if quote_character == '"' && script_bytes.get(byte_offset + 1) == Some(&b'{') => {
                open_brace_count = 1;
                byte_offset += 1;
            }
            _ => {}
        }
        byte_offset += 1;
    }

    // end a text that no quote closes where its line ends
    let text_end = byte_offset.min(script_bytes.len());
    (text_end, text_end)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::package_manifests::gradle_tokens::tests::list_tokens;
    use std::time::{Duration, Instant};

    #[test]
    fn keeps_a_template_as_written() {
        assert_eq!(
            list_tokens(r#"a("g:a:${libs.versions.x.get()}") b("g:a:${project.property("v")}") c('$v') d("\"q\"")"#)
                .into_iter()
                .filter(|(kind, _)| *kind == TokenKind::Text)
                .map(|(_, text)| text)
                .collect::<Vec<_>>(),
            [
                "g:a:${libs.versions.x.get()}",
                r#"g:a:${project.property("v")}"#,
                "$v",
                r#"\"q\""#
            ]
        );
    }

    #[test]
    fn reads_texts_in_three_quotes_and_counts_their_lines() {
        let script_text = "a = '''one\ntwo'''\nb = \"\"\"three\"\"\"\nc";
        let texts_and_lines: Vec<_> = GradleTokens::new("build.gradle", script_text)
            .filter(|script_token| script_token.kind != TokenKind::LineBreak)
            .map(|script_token| (script_token.text, script_token.line))
            .collect();
        assert_eq!(
            texts_and_lines,
            [
                ("a", 1),
                ("=", 1),
                ("one\ntwo", 1),
                ("b", 3),
                ("=", 3),
                ("three", 3),
                ("c", 4)
            ]
        );
    }

    #[test]
    fn reads_a_groovy_text_between_slashes() {
        // list the texts of one script as Groovy and as Kotlin
        let script_text = "found = line =~ /[\"(]\\/x/\nhalf = total / 2 / parts\nopen = /x";
        let list_texts = |script_path: &str| -> Vec<&str> {
            GradleTokens::new(script_path, script_text)
                .filter(GradleToken::is_text)
                .map(|script_token| script_token.text)
                .collect()
        };

        // read the pattern as one text in Groovy. a slash after a value divides
        assert_eq!(list_texts("build.gradle"), ["[\"(]\\/x"]);

        // read the quote of the pattern as the start of a text in Kotlin. Kotlin has no text between slashes
        assert_eq!(list_texts("build.gradle.kts"), ["(]\\/x/"]);
    }

    #[test]
    fn reads_a_line_of_escaped_slashes_and_a_line_of_short_texts_in_one_pass() {
        // no slash of the first line closes a text. each text of the second line ends at its own slash
        let script_text = format!("{}\n{}", "\\/".repeat(100_000), "/a/,".repeat(50_000));
        let started_at = Instant::now();
        let text_count = GradleTokens::new("build.gradle", &script_text)
            .filter(GradleToken::is_text)
            .count();

        // a read that searches the whole line again for each slash takes minutes
        assert_eq!(text_count, 50_000);
        assert!(started_at.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn ends_a_text_that_no_quote_closes_at_its_line() {
        assert_eq!(
            list_tokens("a \"open\nb '\\"),
            [
                (TokenKind::Name, "a"),
                (TokenKind::Text, "open"),
                (TokenKind::LineBreak, "\n"),
                (TokenKind::Name, "b"),
                (TokenKind::Text, "\\"),
            ]
        );
    }
}
