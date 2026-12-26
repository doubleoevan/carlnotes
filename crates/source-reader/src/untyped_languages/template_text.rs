//! Finds the ends of brackets and quoted texts in the code of a template.

/// Finds the bracket that closes the one before a text. A bracket inside a quoted text does not count.
pub fn find_closing_bracket(source_text: &str, opening_bracket: char) -> Option<usize> {
    let closing_bracket = match opening_bracket {
        '(' => ')',
        '[' => ']',
        _ => '}',
    };
    let mut open_brackets = 1_usize;
    let mut text_offset = 0;
    while let Some(text_byte) = source_text.as_bytes().get(text_offset) {
        match char::from(*text_byte) {
            '\'' | '"' => text_offset = find_text_end(source_text, text_offset)?,
            found_bracket if found_bracket == opening_bracket => open_brackets += 1,
            found_bracket if found_bracket == closing_bracket => open_brackets -= 1,
            _ => {}
        }

        // stop at the bracket that closes the first one
        if open_brackets == 0 {
            return Some(text_offset);
        }
        text_offset += 1;
    }
    None
}

/// Finds the quote that closes a quoted text.
pub fn find_text_end(source_text: &str, quote_offset: usize) -> Option<usize> {
    let source_bytes = source_text.as_bytes();
    let opening_quote = source_bytes.get(quote_offset)?;
    let mut text_offset = quote_offset + 1;
    while let Some(text_byte) = source_bytes.get(text_offset) {
        if text_byte == opening_quote {
            return Some(text_offset);
        }

        // skip a backslash with the character after it
        text_offset += if *text_byte == b'\\' {
            2
        } else {
            1
        };
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_bracket_that_closes_the_one_before_the_text() {
        assert_eq!(find_closing_bracket("a, b(c)) + d", '('), Some(7));
        assert_eq!(find_closing_bracket("a: ')', b: \"\\\")\") c", '('), Some(16));
        assert_eq!(find_closing_bracket("title: { a: [1] } }", '{'), Some(18));
        assert_eq!(find_closing_bracket("a, 'b)", '('), None);
    }
}
