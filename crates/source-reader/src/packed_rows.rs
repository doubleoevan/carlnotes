//! Lists the rows of a file, such as its symbols or its uses of packages. A read holds millions of rows until it writes
//! its result, so a list can pack its finished rows into one run of bytes.

use std::borrow::Cow;
use std::collections::HashMap;
use std::iter;

use serde::{Serialize, Serializer};

use crate::packed_numbers::{FactReader, FactWriter};
use crate::shared_text::SharedText;

/// Writes itself into the bytes of a list and reads itself back.
pub trait PackedRow: Clone {
    /// Writes the row at the end of the list.
    fn write_row(&self, row_writer: &mut RowWriter);

    /// Reads the next row.
    fn read_row(row_reader: &mut RowReader<'_>) -> Self;
}

/// Writes the rows of one list, with each text once.
#[derive(Default)]
pub struct RowWriter {
    /// Writes the numbers of the rows.
    pub fact_writer: FactWriter,
    /// Holds the index of each text among the texts of the list.
    text_indexes: HashMap<SharedText, usize>,
}

impl RowWriter {
    /// Writes a text at its first use and its index at every later one.
    pub fn write_text(&mut self, row_text: &SharedText) {
        if let Some(text_index) = self.text_indexes.get(row_text) {
            self.fact_writer.write_count(text_index + 1);
            return;
        }

        // write zero before a new text
        self.fact_writer.write_count(0);
        self.fact_writer.write_count(row_text.len());
        self.fact_writer.packed_bytes.extend_from_slice(row_text.as_bytes());
        self.text_indexes.insert(row_text.clone(), self.text_indexes.len());
    }
}

/// Reads the rows that a `RowWriter` wrote.
pub struct RowReader<'bytes> {
    /// Reads the numbers of the rows.
    pub fact_reader: FactReader<'bytes>,
    /// Lists the texts so far.
    texts: Vec<SharedText>,
}

impl RowReader<'_> {
    /// Reads the next text.
    pub fn read_text(&mut self) -> SharedText {
        let text_number = self.fact_reader.read_number() as usize;
        if let Some(text_index) = text_number.checked_sub(1) {
            return self.texts.get(text_index).cloned().unwrap_or_default();
        }

        // keep a new text for its later uses
        let text_length = self.fact_reader.read_count();
        let text_bytes = self.fact_reader.read_bytes(text_length);
        let new_text = SharedText::from(str::from_utf8(text_bytes).unwrap_or_default());
        self.texts.push(new_text.clone());
        new_text
    }
}

/// Lists the rows of one file. The packed rows stand before the open ones.
#[derive(Clone, Debug)]
pub struct RowList<Row> {
    /// Holds the number of packed rows and then the rows.
    packed_rows: Box<[u8]>,
    /// Lists the rows that the reader of the file can still change.
    pub unpacked_rows: Vec<Row>,
}

impl<Row> Default for RowList<Row> {
    fn default() -> Self {
        Self::from(Vec::new())
    }
}

impl<Row> From<Vec<Row>> for RowList<Row> {
    fn from(unpacked_rows: Vec<Row>) -> Self {
        Self {
            packed_rows: Box::default(),
            unpacked_rows,
        }
    }
}

impl<Row> RowList<Row> {
    /// Returns the list whose rows were packed into these bytes.
    pub fn from_packed_rows(packed_rows: &[u8]) -> Self {
        Self {
            packed_rows: packed_rows.into(),
            unpacked_rows: Vec::new(),
        }
    }

    /// Adds a row and leaves it unpacked.
    pub fn push(&mut self, unpacked_row: Row) {
        self.unpacked_rows.push(unpacked_row);
    }
}

impl<Row: PackedRow> RowList<Row> {
    /// Packs the rows of a finished list.
    pub fn pack(finished_rows: &[Row]) -> Self {
        if finished_rows.is_empty() {
            return Self::default();
        }

        // write one row after another
        let mut row_writer = RowWriter::default();
        row_writer.fact_writer.write_count(finished_rows.len());
        for finished_row in finished_rows {
            finished_row.write_row(&mut row_writer);
        }
        Self {
            packed_rows: row_writer.fact_writer.packed_bytes.into_boxed_slice(),
            unpacked_rows: Vec::new(),
        }
    }

    /// Returns every row in one run of bytes.
    pub fn into_packed_rows(self) -> Box<[u8]> {
        if self.unpacked_rows.is_empty() {
            return self.packed_rows;
        }
        let all_rows: Vec<Row> = self.iter().map(Cow::into_owned).collect();
        Self::pack(&all_rows).packed_rows
    }

    /// Lists every row in its order.
    pub fn iter(&self) -> impl Iterator<Item = Cow<'_, Row>> {
        let mut row_reader = RowReader {
            fact_reader: FactReader::new(&self.packed_rows),
            texts: Vec::new(),
        };
        let packed_row_count = row_reader.fact_reader.read_count();
        let packed_rows = iter::repeat_with(move || Row::read_row(&mut row_reader)).take(packed_row_count);

        // go on with the unpacked rows
        let unpacked_rows = self.unpacked_rows.iter().map(Cow::Borrowed);
        packed_rows.map(Cow::Owned).chain(unpacked_rows)
    }
}

impl<Row: PackedRow + Serialize> Serialize for RowList<Row> {
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        serializer.collect_seq(self.iter())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    impl PackedRow for SharedText {
        fn write_row(&self, row_writer: &mut RowWriter) {
            row_writer.write_text(self);
        }

        fn read_row(row_reader: &mut RowReader<'_>) -> Self {
            row_reader.read_text()
        }
    }

    #[test]
    fn lists_the_open_rows_after_the_packed_ones() {
        let mut name_list = RowList::pack(&["rental", "bike", "rental", ""].map(SharedText::from));
        name_list.push("station".into());
        let listed_names: Vec<String> = name_list.iter().map(|listed_name| listed_name.to_string()).collect();
        assert_eq!(listed_names, ["rental", "bike", "rental", "", "station"]);
        assert_eq!(
            serde_json::to_string(&name_list).unwrap(),
            r#"["rental","bike","rental","","station"]"#
        );
    }

    #[test]
    fn keeps_a_repeated_text_once() {
        let long_name = SharedText::from("a".repeat(1_000).as_str());
        let name_list = RowList::pack(&vec![long_name; 100]);

        // expect four bytes of numbers, the text and one byte for each later use
        assert_eq!(name_list.packed_rows.len(), 1_000 + 4 + 99);
        assert_eq!(name_list.iter().count(), 100);
    }

    #[test]
    fn takes_no_memory_for_an_empty_list() {
        let empty_list = RowList::<SharedText>::pack(&[]);
        assert!(empty_list.packed_rows.is_empty());
        assert_eq!(empty_list.iter().count(), 0);
        assert_eq!(serde_json::to_string(&empty_list).unwrap(), "[]");
    }
}
