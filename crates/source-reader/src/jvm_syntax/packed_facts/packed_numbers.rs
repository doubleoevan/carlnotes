//! Writes and reads the numbers of a file's packed facts. A number takes as few bytes as it needs. A line is kept as
//! its distance from the line before it, and true and false values share the bits of one number.

use crate::jvm_syntax::facts::FactId;

/// Writes numbers in as few bytes as each needs.
#[derive(Default)]
pub(super) struct FactWriter {
    /// Holds the bytes so far.
    pub(super) packed_bytes: Vec<u8>,
    /// Holds the last written line. A line is written as its distance from the line before it.
    pub(super) previous_line: u32,
}

impl FactWriter {
    /// Writes a number seven bits at a time, lowest bits first. A set high bit says that another byte follows.
    pub(super) fn write_number(&mut self, mut packed_number: u32) {
        while packed_number >= 0x80 {
            self.packed_bytes.push(0x80 | low_seven_bits(packed_number));
            packed_number >>= 7;
        }
        self.packed_bytes.push(low_seven_bits(packed_number));
    }

    /// Writes a place in a list or a name. The missing place takes one byte.
    pub(super) fn write_id(&mut self, fact_id: FactId) {
        self.write_number(fact_id.wrapping_add(1));
    }

    /// Writes an expression's id. The lowest bit says whether the id stands for a use's result.
    pub(super) fn write_expression_id(&mut self, expression_id: FactId) {
        self.write_number(expression_id.wrapping_add(1).rotate_left(1));
    }

    /// Writes a line as its distance from the last written line, with the direction in the lowest bit.
    pub(super) fn write_line(&mut self, line: u32) {
        let line_distance = line.wrapping_sub(self.previous_line).cast_signed();
        self.write_number((line_distance.wrapping_shl(1) ^ line_distance.wrapping_shr(31)).cast_unsigned());
        self.previous_line = line;
    }

    /// Writes true and false values as the bits of one number, the first value lowest.
    pub(super) fn write_flags(&mut self, flag_values: &[bool]) {
        let flag_bits = flag_values
            .iter()
            .rev()
            .fold(0, |flag_bits, flag_value| (flag_bits << 1) | u32::from(*flag_value));
        self.write_number(flag_bits);
    }

    /// Writes how many items follow.
    pub(super) fn write_count(&mut self, item_count: usize) {
        self.write_number(u32::try_from(item_count).unwrap_or(u32::MAX));
    }

    /// Writes a list as its length and its items.
    pub(super) fn write_list<Item>(&mut self, list_items: &[Item], write_item: impl Fn(&mut Self, &Item)) {
        self.write_count(list_items.len());
        self.previous_line = 0;
        for list_item in list_items {
            write_item(self, list_item);
        }
    }

    /// Writes a list of places.
    pub(super) fn write_ids(&mut self, fact_ids: &[FactId]) {
        self.write_count(fact_ids.len());
        for fact_id in fact_ids {
            self.write_id(*fact_id);
        }
    }

    /// Writes a rising list of places as the distance of each place from the place before it.
    pub(super) fn write_rising_ids(&mut self, fact_ids: &[FactId]) {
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
pub(super) struct FactReader<'bytes> {
    /// Holds the bytes that are still unread.
    packed_bytes: &'bytes [u8],
    /// Holds the last read line.
    pub(super) previous_line: u32,
}

impl<'bytes> FactReader<'bytes> {
    /// Starts at the first byte.
    pub(super) fn new(packed_bytes: &'bytes [u8]) -> Self {
        Self {
            packed_bytes,
            previous_line: 0,
        }
    }

    /// Reads one number.
    pub(super) fn read_number(&mut self) -> u32 {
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
    pub(super) fn read_id(&mut self) -> FactId {
        self.read_number().wrapping_sub(1)
    }

    /// Reads an expression's id.
    pub(super) fn read_expression_id(&mut self) -> FactId {
        self.read_number().rotate_right(1).wrapping_sub(1)
    }

    /// Reads a line from its distance to the last read line.
    pub(super) fn read_line(&mut self) -> u32 {
        let packed_distance = self.read_number();
        let line_distance = (packed_distance >> 1).cast_signed() ^ -(packed_distance & 1).cast_signed();
        self.previous_line = self.previous_line.wrapping_add(line_distance.cast_unsigned());
        self.previous_line
    }

    /// Reads true and false values from the bits of one number, the first value lowest.
    pub(super) fn read_flags<const COUNT: usize>(&mut self) -> [bool; COUNT] {
        let flag_bits = self.read_number();
        std::array::from_fn(|flag_place| {
            let bit_shift = u32::try_from(flag_place).unwrap_or(u32::MAX);
            flag_bits.checked_shr(bit_shift).unwrap_or(0) & 1 == 1
        })
    }

    /// Reads how many items follow. Every item takes at least one byte, so the unread bytes limit the count.
    pub(super) fn read_count(&mut self) -> usize {
        usize::try_from(self.read_number())
            .unwrap_or(usize::MAX)
            .min(self.packed_bytes.len())
    }

    /// Reads a list from its length and its items.
    pub(super) fn read_list<Item>(&mut self, read_item: impl Fn(&mut Self) -> Item) -> Vec<Item> {
        let item_count = self.read_count();
        self.previous_line = 0;
        (0..item_count).map(|_| read_item(self)).collect()
    }

    /// Reads a list of places.
    pub(super) fn read_ids(&mut self) -> Vec<FactId> {
        let id_count = self.read_count();
        (0..id_count).map(|_| self.read_id()).collect()
    }

    /// Reads a rising list of places.
    pub(super) fn read_rising_ids(&mut self) -> Vec<FactId> {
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
