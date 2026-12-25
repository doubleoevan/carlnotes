//! Reads tags, attributes and comments of a component's markup.

use std::ops::Range;

/// Holds one attribute.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarkupAttribute {
    /// Holds where the name stands.
    pub name: Range<usize>,
    /// Holds where the value stands, without its quotes.
    pub value: Option<Range<usize>>,
    /// Holds the offset behind the attribute, after a closing quote.
    pub end: usize,
}

/// Holds an opening tag.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpeningTag {
    /// Holds where the name stands.
    pub name: Range<usize>,
    /// Holds the attributes in their order.
    pub attributes: Vec<MarkupAttribute>,
    /// Holds the offset behind the tag.
    pub end: usize,
    /// Says whether the tag closes itself with a slash.
    pub is_self_closing: bool,
}

/// Lists the elements of HTML that have no closing tag.
const VOID_ELEMENTS: [&str; 16] = [
    "area", "base", "br", "col", "command", "embed", "hr", "img", "input", "keygen", "link", "meta", "param", "source",
    "track", "wbr",
];

/// Says whether an element has no closing tag.
pub fn is_void_element(tag_name: &str) -> bool {
    VOID_ELEMENTS.contains(&tag_name)
}

/// Finds the next place of a byte.
pub fn find_byte(source: &[u8], start_offset: usize, wanted_byte: u8) -> Option<usize> {
    let rest = source.get(start_offset..)?;
    rest.iter()
        .position(|byte| *byte == wanted_byte)
        .map(|position| start_offset + position)
}

/// Finds the next place of a short text.
pub fn find_text(source: &[u8], start_offset: usize, wanted_text: &[u8]) -> Option<usize> {
    let first_byte = *wanted_text.first()?;
    let mut offset = start_offset;
    // jump from one place of the first byte to the next
    while let Some(found_offset) = find_byte(source, offset, first_byte) {
        if source[found_offset..].starts_with(wanted_text) {
            return Some(found_offset);
        }
        offset = found_offset + 1;
    }
    None
}

/// Returns the offset behind a comment that starts at the offset, or nothing if no comment starts there.
pub fn skip_comment(source: &[u8], start_offset: usize) -> Option<usize> {
    source
        .get(start_offset..)?
        .starts_with(b"<!--")
        .then(|| find_text(source, start_offset + 4, b"-->").map_or(source.len(), |end_offset| end_offset + 3))
}

/// Finds the closing tag of an element whose content is plain text, in any letter case.
pub fn find_closing_tag(source: &[u8], start_offset: usize, tag_name: &str) -> Option<usize> {
    let mut offset = start_offset;
    while let Some(tag_offset) = find_text(source, offset, b"</") {
        let name_start = tag_offset + 2;
        let name_end = name_start + tag_name.len();

        // the name has to end there, because `</scripts>` closes another element
        let is_named = source
            .get(name_start..name_end)
            .is_some_and(|name| name.eq_ignore_ascii_case(tag_name.as_bytes()));
        if is_named && source.get(name_end).is_none_or(|byte| is_name_end(*byte)) {
            return Some(tag_offset);
        }

        offset = name_start;
    }
    None
}

/// Says whether a byte ends the name of a tag.
pub fn is_name_end(byte: u8) -> bool {
    byte.is_ascii_whitespace() || matches!(byte, b'/' | b'>')
}

/// Returns the offset of the first byte that is no whitespace.
pub fn skip_whitespace(source: &[u8], start_offset: usize) -> usize {
    let rest = source.get(start_offset..).unwrap_or_default();
    let whitespace_length = rest.iter().take_while(|byte| byte.is_ascii_whitespace()).count();
    start_offset + whitespace_length
}

/// Returns the offset behind a tag's name.
pub fn find_name_end(source: &[u8], start_offset: usize) -> usize {
    let rest = source.get(start_offset..).unwrap_or_default();
    let name_length = rest.iter().take_while(|byte| !is_name_end(**byte)).count();
    start_offset + name_length
}

/// Reads an HTML tag as Vue does. The offset is the one of `<`.
pub fn read_opening_tag(source: &[u8], tag_offset: usize) -> OpeningTag {
    let name_end = find_name_end(source, tag_offset + 1);
    let mut opening_tag = OpeningTag {
        name: tag_offset + 1..name_end,
        attributes: Vec::new(),
        end: source.len(),
        is_self_closing: false,
    };

    // read one attribute after the other up to the end of the tag
    let mut offset = name_end;
    loop {
        offset = skip_whitespace(source, offset);
        match source.get(offset) {
            None => return opening_tag,
            Some(b'>') => {
                opening_tag.end = offset + 1;

                return opening_tag;
            }
            Some(b'/') => {
                opening_tag.is_self_closing = source.get(offset + 1) == Some(&b'>');

                offset += 1;
            }
            Some(_) => {
                let attribute = read_attribute(source, offset);
                offset = attribute.end;

                opening_tag.attributes.push(attribute);
            }
        }
    }
}

/// Reads one attribute of an HTML tag.
fn read_attribute(source: &[u8], start_offset: usize) -> MarkupAttribute {
    // the name can hold brackets with any text in them, as `:[key]` does. it has one byte at least
    let mut name_end = start_offset + 1;
    let mut open_brackets = usize::from(source[start_offset] == b'[');

    while let Some(byte) = source.get(name_end) {
        match byte {
            b'[' => open_brackets += 1,
            b']' => open_brackets = open_brackets.saturating_sub(1),
            b'=' if open_brackets == 0 => break,
            b'>' => break,
            _ if open_brackets == 0 && is_name_end(*byte) => break,
            _ => {}
        }

        name_end += 1;
    }

    // read the value behind an equals sign, which can have whitespace around it
    let name = start_offset..name_end;
    let equals_offset = skip_whitespace(source, name_end);

    if source.get(equals_offset) != Some(&b'=') {
        return MarkupAttribute {
            name,
            value: None,
            end: name_end,
        };
    }

    let value_offset = skip_whitespace(source, equals_offset + 1);
    let (value, end) = match source.get(value_offset) {
        Some(quote @ (b'"' | b'\'')) => {
            let value_end = find_byte(source, value_offset + 1, *quote).unwrap_or(source.len());
            (value_offset + 1..value_end, (value_end + 1).min(source.len()))
        }
        // a value without quotes ends at whitespace or at the end of the tag
        _ => {
            let rest = source.get(value_offset..).unwrap_or_default();
            let is_value_byte = |byte: &&u8| !byte.is_ascii_whitespace() && **byte != b'>';
            let value_end = value_offset + rest.iter().take_while(is_value_byte).count();
            (value_offset..value_end, value_end)
        }
    };

    MarkupAttribute {
        name,
        value: Some(value),
        end,
    }
}
