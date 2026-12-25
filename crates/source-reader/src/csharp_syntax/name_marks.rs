//! Holds marks of names by each name's index, so that one lookup rules out a name that no list holds.

use crate::name_table::{FactId, NO_FACT};

/// Holds the marks of the names of a read.
#[derive(Debug, Default)]
pub struct NameMarks {
    /// Lists the marks by the indexes of the names. A name of a later index has none.
    marks_by_name: Vec<u16>,
}

impl NameMarks {
    /// Adds marks to a name. A missing name gets none.
    pub fn add(&mut self, name_id: FactId, name_marks: u16) {
        if name_id == NO_FACT {
            return;
        }

        // make room for the name
        let name_index = name_id as usize;
        if self.marks_by_name.len() <= name_index {
            self.marks_by_name.resize(name_index + 1, 0);
        }
        self.marks_by_name[name_index] |= name_marks;
    }

    /// Says whether a name has one of some marks.
    pub fn has_any_mark(&self, name_id: FactId, name_marks: u16) -> bool {
        self.marks_by_name
            .get(name_id as usize)
            .is_some_and(|own_marks| own_marks & name_marks != 0)
    }
}
