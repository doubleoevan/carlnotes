//! Writes and reads the numbers of a file's packed facts. A number takes as few bytes as it needs. A line is kept as
//! its distance from the line before it, and true and false values share the bits of one number.

use crate::name_table::{FactId, NO_FACT};

/// Writes numbers in as few bytes as each needs.
#[derive(Default)]
pub struct FactWriter {
    /// Holds the bytes so far.
    pub packed_bytes: Vec<u8>,
    /// Holds the last written line. A line is written as its distance from the line before it.
    pub previous_line: u32,
}

impl FactWriter {
    /// Writes a number seven bits at a time, lowest bits first. A set high bit says that another byte follows.
    pub fn write_number(&mut self, mut packed_number: u32) {
        while packed_number >= 0x80 {
            self.packed_bytes.push(0x80 | low_seven_bits(packed_number));
            packed_number >>= 7;
        }
        self.packed_bytes.push(low_seven_bits(packed_number));
    }

    /// Writes a place in a list or a name. The missing place takes one byte.
    pub fn write_id(&mut self, fact_id: FactId) {
        self.write_number(fact_id.wrapping_add(1));
    }

    /// Writes an expression's id. The lowest bit says whether the id stands for a use's result.
    pub fn write_expression_id(&mut self, expression_id: FactId) {
        self.write_number(expression_id.wrapping_add(1).rotate_left(1));
    }

    /// Writes a line as its distance from the last written line, with the direction in the lowest bit.
    pub fn write_line(&mut self, line_number: u32) {
        let line_distance = line_number.wrapping_sub(self.previous_line).cast_signed();
        self.write_number((line_distance.wrapping_shl(1) ^ line_distance.wrapping_shr(31)).cast_unsigned());
        self.previous_line = line_number;
    }

    /// Writes true and false values as the bits of one number, the first value lowest.
    pub fn write_flags(&mut self, flag_values: &[bool]) {
        let flag_bits = flag_values
            .iter()
            .rev()
            .fold(0, |flag_bits, flag_value| (flag_bits << 1) | u32::from(*flag_value));
        self.write_number(flag_bits);
    }

    /// Writes how many items follow.
    pub fn write_count(&mut self, item_count: usize) {
        self.write_number(u32::try_from(item_count).unwrap_or(u32::MAX));
    }

    /// Writes a list as its length and its items.
    pub fn write_list<Item>(&mut self, list_items: &[Item], mut write_item: impl FnMut(&mut Self, &Item)) {
        self.write_count(list_items.len());
        self.previous_line = 0;
        for list_item in list_items {
            write_item(self, list_item);
        }
    }

    /// Writes a list of places.
    pub fn write_ids(&mut self, fact_ids: &[FactId]) {
        self.write_count(fact_ids.len());
        for fact_id in fact_ids {
            self.write_id(*fact_id);
        }
    }

    /// Writes a rising list of places as the distance of each place from the place before it.
    pub fn write_rising_ids(&mut self, fact_ids: &[FactId]) {
        self.write_count(fact_ids.len());

        // write each place as what it adds to the place before it
        let mut previous_id = 0;
        for fact_id in fact_ids {
            self.write_number(fact_id.wrapping_sub(previous_id));
            previous_id = *fact_id;
        }
    }
}

/// Returns a number's lowest seven bits.
fn low_seven_bits(packed_number: u32) -> u8 {
    u8::try_from(packed_number & 0x7f).unwrap_or(0x7f)
}

/// Reads the numbers that a `FactWriter` wrote. Past the end of the bytes every number is zero.
pub struct FactReader<'bytes> {
    /// Holds the bytes that are still unread.
    packed_bytes: &'bytes [u8],
    /// Holds the last read line.
    pub previous_line: u32,
    /// Lists the shared index of each name that the facts have used so far. A fact refers to a name by its index in
    /// this list.
    name_ids: Vec<FactId>,
}

impl<'bytes> FactReader<'bytes> {
    /// Starts at the first byte.
    pub fn new(packed_bytes: &'bytes [u8]) -> Self {
        Self {
            packed_bytes,
            previous_line: 0,
            name_ids: Vec::new(),
        }
    }

    /// Returns the bytes that are still unread.
    pub fn unread_bytes(&self) -> &'bytes [u8] {
        self.packed_bytes
    }

    /// Goes on with other bytes, whose facts use the same names.
    pub fn continue_with(self, packed_bytes: &[u8]) -> FactReader<'_> {
        FactReader {
            name_ids: self.name_ids,
            ..FactReader::new(packed_bytes)
        }
    }

    /// Reads one number.
    pub fn read_number(&mut self) -> u32 {
        let mut packed_number = 0;
        let mut bit_shift = 0;

        // add seven bits a byte until a byte's high bit is clear
        while let Some((number_byte, unread_bytes)) = self.packed_bytes.split_first() {
            self.packed_bytes = unread_bytes;
            packed_number |= u32::from(number_byte & 0x7f).wrapping_shl(bit_shift);
            bit_shift += 7;

            // stop at the number's last byte
            if number_byte & 0x80 == 0 {
                break;
            }
        }
        packed_number
    }

    /// Reads a place in a list or a name.
    pub fn read_id(&mut self) -> FactId {
        self.read_number().wrapping_sub(1)
    }

    /// Reads the shared indexes of the names that the next facts use for the first time.
    pub fn read_new_names(&mut self) {
        let name_count = self.read_count();
        self.name_ids.reserve_exact(name_count);
        for _ in 0..name_count {
            let name_id = self.read_id();
            self.name_ids.push(name_id);
        }
    }

    /// Reads a name by its index among the names of the file's facts, and returns its shared index.
    pub fn read_name(&mut self) -> FactId {
        let written_name_index = self.read_id();
        self.name_ids
            .get(written_name_index as usize)
            .copied()
            .unwrap_or(NO_FACT)
    }

    /// Reads a list of names.
    pub fn read_names(&mut self) -> Vec<FactId> {
        let name_count = self.read_count();
        (0..name_count).map(|_| self.read_name()).collect()
    }

    /// Reads an expression's id.
    pub fn read_expression_id(&mut self) -> FactId {
        self.read_number().rotate_right(1).wrapping_sub(1)
    }

    /// Reads a line from its distance to the last read line.
    pub fn read_line(&mut self) -> u32 {
        let packed_distance = self.read_number();
        let line_distance = (packed_distance >> 1).cast_signed() ^ -(packed_distance & 1).cast_signed();
        self.previous_line = self.previous_line.wrapping_add(line_distance.cast_unsigned());
        self.previous_line
    }

    /// Reads true and false values from the bits of one number, the first value lowest.
    pub fn read_flags<const COUNT: usize>(&mut self) -> [bool; COUNT] {
        let flag_bits = self.read_number();
        std::array::from_fn(|flag_place| {
            let bit_shift = u32::try_from(flag_place).unwrap_or(u32::MAX);
            flag_bits.checked_shr(bit_shift).unwrap_or(0) & 1 == 1
        })
    }

    /// Reads how many items follow. Every item takes at least one byte, so the unread bytes limit the count.
    pub fn read_count(&mut self) -> usize {
        usize::try_from(self.read_number())
            .unwrap_or(usize::MAX)
            .min(self.packed_bytes.len())
    }

    /// Reads bytes as they are, or fewer at the end.
    pub fn read_bytes(&mut self, byte_count: usize) -> &'bytes [u8] {
        let byte_count = byte_count.min(self.packed_bytes.len());
        let (read_bytes, unread_bytes) = self.packed_bytes.split_at(byte_count);
        self.packed_bytes = unread_bytes;
        read_bytes
    }

    /// Reads a list from its length and its items.
    pub fn read_list<Item>(&mut self, read_item: impl Fn(&mut Self) -> Item) -> Vec<Item> {
        let item_count = self.read_count();
        self.previous_line = 0;
        (0..item_count).map(|_| read_item(self)).collect()
    }

    /// Reads a list of places.
    pub fn read_ids(&mut self) -> Vec<FactId> {
        let id_count = self.read_count();
        (0..id_count).map(|_| self.read_id()).collect()
    }

    /// Reads a rising list of places.
    pub fn read_rising_ids(&mut self) -> Vec<FactId> {
        let id_count = self.read_count();

        // add each read distance to the place before it
        let mut previous_id: FactId = 0;
        let read_id = |_| {
            previous_id = previous_id.wrapping_add(self.read_number());
            previous_id
        };
        (0..id_count).map(read_id).collect()
    }
}
