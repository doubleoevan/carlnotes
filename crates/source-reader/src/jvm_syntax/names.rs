//! Holds each name of a read's Java and Kotlin files once. A file's facts hold a name as its place here.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use crate::jvm_syntax::facts::{FactId, NO_FACT};
use crate::shared_text::SharedText;

/// Collects the names of every Java and Kotlin file while the reading threads walk the files.
#[derive(Debug, Default)]
pub struct JvmNames {
    /// Holds the names behind a lock that each thread takes once for each new name of a file.
    name_table: Mutex<NameTable>,
}

/// Holds the names in the order that the read first met them.
#[derive(Debug, Default)]
pub struct NameTable {
    /// Finds a name's place.
    name_ids: HashMap<SharedText, FactId>,
    /// Lists the names by their places.
    name_texts: Vec<SharedText>,
}

impl JvmNames {
    /// Returns the place of a name and adds a new name.
    pub fn intern(&self, name: &str) -> FactId {
        // keep the names of the other threads if one thread stopped on a file
        let mut name_table = self.name_table.lock().unwrap_or_else(PoisonError::into_inner);
        name_table.intern(name)
    }

    /// Takes the names once every file is read. The collection is empty afterward.
    pub fn take_name_table(&self) -> NameTable {
        let mut name_table = self.name_table.lock().unwrap_or_else(PoisonError::into_inner);
        std::mem::take(&mut *name_table)
    }
}

impl NameTable {
    /// Returns the place of a name and adds a new name.
    pub fn intern(&mut self, name: &str) -> FactId {
        if let Some(name_id) = self.name_ids.get(name) {
            return *name_id;
        }
        let Ok(name_id) = FactId::try_from(self.name_texts.len()) else {
            return NO_FACT;
        };

        // keep one copy of the text for both directions
        let shared_name = SharedText::from(name);
        self.name_texts.push(shared_name.clone());
        self.name_ids.insert(shared_name, name_id);
        name_id
    }

    /// Returns the place of a name that some file wrote.
    pub fn find(&self, name: &str) -> Option<FactId> {
        self.name_ids.get(name).copied()
    }

    /// Returns a name, or no text for a missing name.
    pub fn text(&self, name_id: FactId) -> &str {
        self.name_texts.get(name_id as usize).map_or("", |name| name)
    }

    /// Returns a name as a text that a result can share, or nothing for a missing name.
    pub fn shared_text(&self, name_id: FactId) -> Option<SharedText> {
        self.name_texts.get(name_id as usize).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_a_name_one_place() {
        // intern a name twice and another name once
        let jvm_names = JvmNames::default();
        let first_id = jvm_names.intern("findAll");
        let second_id = jvm_names.intern("save");
        assert_eq!(jvm_names.intern("findAll"), first_id);
        assert_ne!(first_id, second_id);

        // read the names back by their places
        let name_table = jvm_names.take_name_table();
        assert_eq!(name_table.text(second_id), "save");
        assert_eq!(name_table.find("findAll"), Some(first_id));
        assert_eq!(name_table.find("delete"), None);
        assert_eq!(name_table.text(NO_FACT), "");
    }
}
