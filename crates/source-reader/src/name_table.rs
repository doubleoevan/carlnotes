//! Holds each name that the files of a read write once. A file's facts hold a name as its place here.

use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::sync::{Mutex, MutexGuard, PoisonError};

use crate::shared_text::SharedText;

/// Marks a place in one of a file's lists, or a name of the read.
pub type FactId = u32;

/// Marks a missing place in a list.
pub const NO_FACT: FactId = u32::MAX;

/// Holds a value for each name of a rule list by the name's place.
pub type NameMap<Value> = HashMap<FactId, Value, BuildHasherDefault<FactIdHasher>>;

/// Spreads the places of names over a table with one multiplication. Only names of the rule lists fill such a table, so
/// no repository can choose places with the same hash.
#[derive(Default)]
pub struct FactIdHasher(u64);

impl Hasher for FactIdHasher {
    /// Returns the hash of the places so far.
    fn finish(&self) -> u64 {
        self.0
    }

    /// Adds bytes one by one. A place comes as a number, so no name map uses it.
    fn write(&mut self, key_bytes: &[u8]) {
        for key_byte in key_bytes {
            self.write_u32(u32::from(*key_byte));
        }
    }

    /// Adds the place of a name.
    fn write_u32(&mut self, fact_id: u32) {
        let hash_product = (self.0 ^ u64::from(fact_id)).wrapping_mul(0x9E37_79B9_7F4A_7C15);
        self.0 = hash_product ^ (hash_product >> 32);
    }
}

/// Collects the names of a language's files while the reading threads walk them.
#[derive(Debug, Default)]
pub struct SharedNames {
    /// Holds the names behind a lock that each thread takes once for each new name of a file.
    name_table: Mutex<NameTable>,
}

/// Holds the names in the order that the read first met them.
#[derive(Clone, Debug, Default)]
pub struct NameTable {
    /// Finds a name's place.
    name_ids: HashMap<SharedText, FactId>,
    /// Lists the names by their places.
    name_texts: Vec<SharedText>,
}

impl SharedNames {
    /// Locks the names for this thread. A panic of another thread loses none of them.
    pub fn lock_names(&self) -> MutexGuard<'_, NameTable> {
        self.name_table.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Returns the place of a name and adds a new name.
    pub fn intern(&self, name: &str) -> FactId {
        self.lock_names().intern(name)
    }

    /// Takes the names once every file is read. The collection is empty afterward.
    pub fn take_name_table(&self) -> NameTable {
        std::mem::take(&mut *self.lock_names())
    }
}

impl NameTable {
    /// Returns the place of a name and adds a new name.
    pub fn intern(&mut self, name: &str) -> FactId {
        self.find(name).unwrap_or_else(|| self.add_name(SharedText::from(name)))
    }

    /// Returns the place of a shared text and adds a new text with no copy of it.
    pub fn intern_shared(&mut self, shared_name: &SharedText) -> FactId {
        self.find(shared_name)
            .unwrap_or_else(|| self.add_name(shared_name.clone()))
    }

    /// Adds a new name. Both directions keep the same text.
    fn add_name(&mut self, shared_name: SharedText) -> FactId {
        let Ok(name_id) = FactId::try_from(self.name_texts.len()) else {
            return NO_FACT;
        };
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
        let shared_names = SharedNames::default();
        let first_id = shared_names.intern("findAll");
        let second_id = shared_names.intern("save");
        assert_eq!(shared_names.intern("findAll"), first_id);
        assert_ne!(first_id, second_id);

        // read the names back by their places
        let name_table = shared_names.take_name_table();
        assert_eq!(name_table.text(second_id), "save");
        assert_eq!(name_table.find("findAll"), Some(first_id));
        assert_eq!(name_table.find("delete"), None);
        assert_eq!(name_table.text(NO_FACT), "");
    }
}
