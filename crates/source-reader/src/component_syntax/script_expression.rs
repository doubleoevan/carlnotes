//! Finds where an expression between braces ends and which words stand outside its brackets.

/// Says whether a slash behind this byte starts a pattern and divides nothing.
fn can_start_pattern(earlier_byte: Option<u8>) -> bool {
    earlier_byte.is_none_or(|byte| b"(,=:[!&|?{};+-*%<>~^".contains(&byte))
}

/// Holds what a walk through an expression met.
#[derive(Debug, Default)]
pub struct ExpressionScan {
    /// Holds the offset of the brace that closes the expression.
    pub end: usize,
    /// Holds the offset and the text's end of each word outside every bracket and text.
    pub outer_words: Vec<(usize, usize)>,
    /// Locate a trailing keyed each expression outside any binding pattern.
    pub last_outer_parenthesis: Option<usize>,
}

/// Walks an expression from the byte behind its opening brace to its closing brace. Returns nothing if no brace
/// closes it.
pub fn scan_expression(source: &[u8], start_offset: usize) -> Option<ExpressionScan> {
    let mut expression_scan = ExpressionScan::default();
    let mut open_brackets: Vec<u8> = Vec::new();
    let mut earlier_byte = None;
    let mut offset = start_offset;

    // Limit all pattern searches together, including ones that find no closing slash.
    let mut remaining_pattern_bytes = source.len().saturating_sub(start_offset);

    // walk byte by byte. a text, a comment and a pattern are one step
    while let Some(&byte) = source.get(offset) {
        // inside a template text only a value and the closing mark count
        if open_brackets.last() == Some(&b'`') {
            match byte {
                b'\\' => offset += 1,
                b'`' => {
                    open_brackets.pop();

                    earlier_byte = Some(b')');
                }
                b'$' if source.get(offset + 1) == Some(&b'{') => {
                    open_brackets.push(b'{');

                    earlier_byte = Some(b'{');
                    offset += 1;
                }
                _ => {}
            }
            offset += 1;
            continue;
        }

        match byte {
            b'\'' | b'"' => {
                offset = skip_quoted_text(source, offset);
                earlier_byte = Some(b')');
                continue;
            }

            b'(' if open_brackets.is_empty() => {
                expression_scan.last_outer_parenthesis = Some(offset);
                open_brackets.push(byte);
            }
            b'`' | b'(' | b'[' | b'{' => open_brackets.push(byte),
            b')' | b']' | b'}' => {
                if byte == b'}' && open_brackets.is_empty() {
                    expression_scan.end = offset;

                    return Some(expression_scan);
                }
                open_brackets.pop();
            }

            b'/' => {
                // Skip complete comments and patterns in one step.
                if let Some(end_offset) =
                    skip_comment_or_pattern(source, offset, earlier_byte, &mut remaining_pattern_bytes)
                {
                    offset = end_offset;
                    continue;
                }
                // Stop instead of searching the same unclosed pattern again.
                if remaining_pattern_bytes == 0 {
                    return None;
                }
            }
            // note a whole word outside every bracket
            _ if is_word_byte(byte) => {
                let rest = &source[offset..];
                let word_length = rest.iter().take_while(|byte| is_word_byte(**byte)).count();
                if open_brackets.is_empty() {
                    expression_scan.outer_words.push((offset, offset + word_length));
                }

                earlier_byte = Some(if is_operator_word(&rest[..word_length]) {
                    b'('
                } else {
                    b'a'
                });

                offset += word_length;
                continue;
            }
            _ => {}
        }

        if !byte.is_ascii_whitespace() {
            earlier_byte = Some(byte);
        }
        offset += 1;
    }
    None
}

/// Says whether a byte belongs to a name. A letter outside ASCII does.
fn is_word_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$') || !byte.is_ascii()
}

/// Says whether a value follows the word, so that a slash behind it starts a pattern.
fn is_operator_word(word: &[u8]) -> bool {
    matches!(
        word,
        b"return" | b"typeof" | b"in" | b"of" | b"case" | b"void" | b"await" | b"instanceof" | b"new" | b"delete"
    )
}

/// Returns the offset behind a quoted text. A text that no quote closes ends at its line.
fn skip_quoted_text(source: &[u8], start_offset: usize) -> usize {
    let quote = source[start_offset];
    let mut offset = start_offset + 1;

    while let Some(&byte) = source.get(offset) {
        match byte {
            b'\\' => offset += 1,
            b'\n' => return offset,
            _ if byte == quote => return offset + 1,
            _ => {}
        }

        offset += 1;
    }
    offset
}

/// Returns the offset behind a comment or a pattern, or nothing if the slash divides.
fn skip_comment_or_pattern(
    source: &[u8],
    start_offset: usize,
    earlier_byte: Option<u8>,
    remaining_pattern_bytes: &mut usize,
) -> Option<usize> {
    let find_end = |wanted_text: &[u8]| {
        let rest = source.get(start_offset + 2..)?;
        let position = rest
            .windows(wanted_text.len())
            .position(|window| window == wanted_text)?;
        Some(start_offset + 2 + position)
    };

    match source.get(start_offset + 1) {
        Some(b'/') => return Some(find_end(b"\n").unwrap_or(source.len())),
        Some(b'*') => return Some(find_end(b"*/").map_or(source.len(), |end_offset| end_offset + 2)),
        _ if !can_start_pattern(earlier_byte) => return None,
        _ => {}
    }

    // read a pattern up to its closing slash. a slash in a class of characters closes nothing
    let mut is_in_class = false;
    let mut offset = start_offset + 1;

    // Charge only pattern lookahead. Comments and division already advance the main scan.
    while let Some(&byte) = source.get(offset) {
        *remaining_pattern_bytes = remaining_pattern_bytes.checked_sub(1)?;
        match byte {
            b'\\' => offset += 1,
            b'\n' => return None,
            b'[' => is_in_class = true,
            b']' => is_in_class = false,
            b'/' if !is_in_class => return Some(offset + 1),
            _ => {}
        }

        offset += 1;
    }
    None
}
