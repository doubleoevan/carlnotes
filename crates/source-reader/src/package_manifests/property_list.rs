//! Reads the text form of a property list, in which Xcode writes a project file: `{ key = value; }`, `( a, b )` and
//! texts with or without quotes. It reads one value at a time, so a caller never holds the whole file.

use std::borrow::Cow;

use crate::package_manifests::line_counter::LineCounter;

/// Limits how deep values nest. A project file nests about six deep.
const DEPTH_LIMIT: usize = 32;

/// Limits the values of one text. The largest project file of 82 public apps has 110,000.
const VALUE_LIMIT: usize = 500_000;

/// Holds one value.
#[derive(Debug, PartialEq, Eq)]
pub enum PropertyValue<'text> {
    /// A text.
    Text(Cow<'text, str>),
    /// A list.
    List(Vec<PropertyValue<'text>>),
    /// A dictionary.
    Dictionary(PropertyDictionary<'text>),
}

/// Holds the entries of a dictionary.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PropertyDictionary<'text> {
    /// Lists the entries by their names, so that a search in a long dictionary stays short.
    entries: Vec<PropertyEntry<'text>>,
}

/// Holds one entry of a dictionary.
#[derive(Debug, PartialEq, Eq)]
struct PropertyEntry<'text> {
    /// Holds the name of the entry.
    key: Cow<'text, str>,
    /// Holds what stands behind the name.
    value: PropertyValue<'text>,
    /// Holds the line of the name.
    line: usize,
}

impl<'text> PropertyDictionary<'text> {
    /// Returns the value of a name.
    pub fn value(&self, key: &str) -> Option<&PropertyValue<'text>> {
        self.find_entry(key).map(|entry| &entry.value)
    }

    /// Returns the text of a name.
    pub fn text(&self, key: &str) -> Option<&str> {
        match self.value(key) {
            Some(PropertyValue::Text(value_text)) => Some(value_text),
            _ => None,
        }
    }

    /// Lists the texts of a name's list.
    pub fn texts(&self, key: &str) -> impl Iterator<Item = &str> {
        let list_values = match self.value(key) {
            Some(PropertyValue::List(list_values)) => list_values.as_slice(),
            _ => &[],
        };
        list_values.iter().filter_map(|list_value| match list_value {
            PropertyValue::Text(value_text) => Some(value_text.as_ref()),
            _ => None,
        })
    }

    /// Returns the dictionary of a name.
    pub fn dictionary(&self, key: &str) -> Option<&PropertyDictionary<'text>> {
        match self.value(key) {
            Some(PropertyValue::Dictionary(dictionary)) => Some(dictionary),
            _ => None,
        }
    }

    /// Returns the line of a name.
    pub fn line(&self, key: &str) -> Option<usize> {
        self.find_entry(key).map(|entry| entry.line)
    }

    /// Returns the first entry of a name.
    fn find_entry(&self, key: &str) -> Option<&PropertyEntry<'text>> {
        let entry_index = self.entries.partition_point(|entry| entry.key.as_ref() < key);
        self.entries.get(entry_index).filter(|entry| entry.key == key)
    }
}

/// Reads a property list from its start to its end. Each function returns nothing where the text breaks the format.
pub struct PropertyListReader<'text> {
    /// Holds the whole text.
    source_text: &'text str,
    /// Holds the offset of the next character.
    position: usize,
    /// Counts the lines up to the position.
    line_counter: LineCounter<'text>,
    /// Counts the values that can still be read.
    remaining_values: usize,
}

impl<'text> PropertyListReader<'text> {
    /// Starts at the first character of a text.
    pub fn new(source_text: &'text str) -> Self {
        Self {
            source_text,
            position: 0,
            line_counter: LineCounter::new(source_text),
            remaining_values: VALUE_LIMIT,
        }
    }

    /// Reads a dictionary and calls the function behind each name, which has to read the value.
    pub fn read_entries(
        &mut self,
        mut read_entry: impl FnMut(&mut Self, Cow<'text, str>, usize) -> Option<()>,
    ) -> Option<()> {
        self.take_sign(b'{')?;
        while self.take_sign(b'}').is_none() {
            // find the line of the name, which stands behind blanks and comments
            self.skip_blanks()?;
            let entry_line = self.line_counter.to_line(self.position);
            let key = self.read_text()?;

            // read `= value;`
            self.take_sign(b'=')?;
            read_entry(self, key, entry_line)?;
            self.take_sign(b';')?;
        }
        Some(())
    }

    /// Reads one value of any kind.
    pub fn read_value(&mut self) -> Option<PropertyValue<'text>> {
        self.read_nested_value(0)
    }

    /// Reads one value below others.
    fn read_nested_value(&mut self, depth: usize) -> Option<PropertyValue<'text>> {
        if depth > DEPTH_LIMIT {
            return None;
        }
        self.remaining_values = self.remaining_values.checked_sub(1)?;

        // the first character says what the value is
        self.skip_blanks()?;
        match self.next_byte()? {
            b'{' => {
                let mut entries = Vec::new();

                // keep the line of each entry
                self.read_entries(|list_reader, key, line| {
                    let value = list_reader.read_nested_value(depth + 1)?;
                    entries.push(PropertyEntry { key, value, line });
                    Some(())
                })?;

                // sort the entries for the search
                entries.sort_by(|first_entry, second_entry| first_entry.key.cmp(&second_entry.key));
                Some(PropertyValue::Dictionary(PropertyDictionary { entries }))
            }
            b'(' => self.read_list(depth).map(PropertyValue::List),
            _ => self.read_text().map(PropertyValue::Text),
        }
    }

    /// Reads a list. A comma can stand behind its last value.
    fn read_list(&mut self, depth: usize) -> Option<Vec<PropertyValue<'text>>> {
        let mut list_values = Vec::new();
        self.take_sign(b'(')?;
        while self.take_sign(b')').is_none() {
            list_values.push(self.read_nested_value(depth + 1)?);

            // go on behind a comma, or end at the bracket
            if self.take_sign(b',').is_none() {
                self.take_sign(b')')?;
                break;
            }
        }
        Some(list_values)
    }

    /// Reads a text with or without quotes.
    fn read_text(&mut self) -> Option<Cow<'text, str>> {
        self.skip_blanks()?;
        let open_text = &self.source_text[self.position..];
        if let quote_sign @ (b'"' | b'\'') = self.next_byte()? {
            return self.read_quoted_text(quote_sign);
        }

        // take everything up to a sign of the format
        let text_length = open_text
            .find(|character: char| character.is_whitespace() || "{}()=;,\"".contains(character))
            .unwrap_or(open_text.len());
        self.position += text_length;
        (text_length > 0).then_some(Cow::Borrowed(&open_text[..text_length]))
    }

    /// Reads a text in quotes. A backslash writes the character behind it, or a line break as `\n`.
    fn read_quoted_text(&mut self, quote_sign: u8) -> Option<Cow<'text, str>> {
        self.position += 1;
        let quoted_text = &self.source_text[self.position..];

        // find the closing quote
        let mut has_escape = false;
        let mut is_escaped = false;
        let text_length = quoted_text.bytes().position(|text_byte| {
            let is_end = text_byte == quote_sign && !is_escaped;
            is_escaped = text_byte == b'\\' && !is_escaped;
            has_escape |= is_escaped;
            is_end
        })?;

        // go on behind it
        self.position += text_length + 1;

        // take the text as it stands, or without its backslashes
        let written_text = &quoted_text[..text_length];
        if !has_escape {
            return Some(Cow::Borrowed(written_text));
        }
        Some(Cow::Owned(strip_escapes(written_text)))
    }

    /// Takes a sign behind blanks and comments, or returns nothing if another character stands there.
    fn take_sign(&mut self, expected_sign: u8) -> Option<()> {
        self.skip_blanks()?;
        (self.next_byte()? == expected_sign).then(|| self.position += 1)
    }

    /// Goes to the next character that is no blank and no part of a comment.
    fn skip_blanks(&mut self) -> Option<()> {
        loop {
            let open_text = &self.source_text[self.position..];
            let blank_length = open_text.len() - open_text.trim_start().len();
            self.position += blank_length;

            // skip `/* a note */` and the rest of a line behind `//`
            let next_text = &open_text[blank_length..];
            let comment_length = if next_text.starts_with("/*") {
                next_text.find("*/")? + 2
            } else if next_text.starts_with("//") {
                next_text.find('\n').unwrap_or(next_text.len())
            } else {
                return Some(());
            };

            // blanks and another comment can follow
            self.position += comment_length;
        }
    }

    /// Returns the byte at the position, or nothing at the end of the text.
    fn next_byte(&self) -> Option<u8> {
        self.source_text.as_bytes().get(self.position).copied()
    }
}

/// Returns a text without the backslashes that write its quotes and its line breaks.
fn strip_escapes(written_text: &str) -> String {
    let mut plain_text = String::with_capacity(written_text.len());
    let mut characters = written_text.chars();
    while let Some(character) = characters.next() {
        if character != '\\' {
            plain_text.push(character);
            continue;
        }

        // write what the backslash stands for
        match characters.next() {
            Some('n') => plain_text.push('\n'),
            Some('t') => plain_text.push('\t'),
            Some(escaped_character) => plain_text.push(escaped_character),
            None => {}
        }
    }
    plain_text
}
