//! Finds the line of a byte offset in a manifest's text.

/// Counts the lines of a text up to each byte offset that a reader asks for. The offsets have to grow from one call
/// to the next, so the counter reads each byte once.
pub struct LineCounter<'text> {
    /// Holds the text's bytes.
    text_bytes: &'text [u8],
    /// Holds the offset that the lines are counted up to.
    counted_offset: usize,
    /// Holds the line of the counted offset. The first line is 1.
    counted_line: usize,
}

impl<'text> LineCounter<'text> {
    /// Starts at the first line of a text.
    pub fn new(counted_text: &'text str) -> Self {
        Self {
            text_bytes: counted_text.as_bytes(),
            counted_offset: 0,
            counted_line: 1,
        }
    }

    /// Returns the line of a byte offset. An offset before the last offset returns the last line.
    pub fn to_line(&mut self, text_offset: usize) -> usize {
        // count the line breaks between the last offset and this offset
        let text_offset = text_offset.clamp(self.counted_offset, self.text_bytes.len());
        let new_bytes = &self.text_bytes[self.counted_offset..text_offset];
        self.counted_line += new_bytes.iter().filter(|text_byte| **text_byte == b'\n').count();
        self.counted_offset = text_offset;
        self.counted_line
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_line_of_each_growing_offset() {
        let mut line_counter = LineCounter::new("one\ntwo\n\nfour");
        let counted_lines = [0, 3, 4, 7, 8, 9, 12, 99].map(|text_offset| line_counter.to_line(text_offset));
        assert_eq!(counted_lines, [1, 1, 2, 2, 3, 4, 4, 4]);
    }

    #[test]
    fn returns_the_last_line_for_an_earlier_offset() {
        let mut line_counter = LineCounter::new("one\ntwo\nthree");
        assert_eq!([line_counter.to_line(9), line_counter.to_line(0)], [3, 3]);
    }
}
