//! Keeps the code of a text in its place and blanks everything else.

use std::ops::Range;

/// Holds a text of the same length and lines as the source, with blanks in the place of what is no code.
pub struct CodeInPlace<'text> {
    /// Holds the source.
    source: &'text [u8],
    /// Holds the code so far.
    code: Vec<u8>,
}

impl<'text> CodeInPlace<'text> {
    /// Starts with a blank text that has the source's lines.
    pub fn new(source_text: &'text str) -> Self {
        let source = source_text.as_bytes();
        let mut code = source.to_vec();

        // a blank keeps each offset, and a line end keeps each line
        for byte in &mut code {
            if !matches!(byte, b'\n' | b'\r') {
                *byte = b' ';
            }
        }
        Self { source, code }
    }

    /// Keeps a range of the source as it stands.
    pub fn keep(&mut self, kept_range: Range<usize>) {
        if let (Some(code), Some(source)) = (self.code.get_mut(kept_range.clone()), self.source.get(kept_range)) {
            code.copy_from_slice(source);
        }
    }

    /// Blanks a range again.
    pub fn blank(&mut self, blank_range: Range<usize>) {
        for byte in self.code.get_mut(blank_range).unwrap_or_default() {
            if !matches!(byte, b'\n' | b'\r') {
                *byte = b' ';
            }
        }
    }

    /// Writes punctuation that ends before an offset, and says whether the place was free.
    pub fn write_before(&mut self, end_offset: usize, punctuation: &str) -> bool {
        end_offset
            .checked_sub(punctuation.len())
            .is_some_and(|start_offset| self.write(start_offset, punctuation))
    }

    /// Writes punctuation at an offset, and says whether the place was free. A line's end is never free.
    pub fn write(&mut self, start_offset: usize, punctuation: &str) -> bool {
        let Some(place) = self.code.get_mut(start_offset..start_offset + punctuation.len()) else {
            return false;
        };
        let is_free = place.iter().all(|byte| *byte == b' ');

        if is_free {
            place.copy_from_slice(punctuation.as_bytes());
        }
        is_free
    }

    /// Writes one byte in the place of another.
    pub fn replace(&mut self, offset: usize, punctuation: &str) {
        self.blank(offset..offset + punctuation.len());
        self.write(offset, punctuation);
    }

    /// Returns the finished code, or nothing if a range did not start and end at whole characters.
    pub fn into_code(self) -> Option<String> {
        String::from_utf8(self.code).ok()
    }
}
