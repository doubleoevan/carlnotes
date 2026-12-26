//! Names the types of the link index, and compares names by their keys. A key of PHP has no letter case.

use std::sync::atomic::{AtomicU32, Ordering};

use super::{LinkedItems, LinkedType};
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::name_words::to_last_part;

/// Marks a name whose key the link has not looked for yet.
const UNREAD_NAME: FactId = NO_FACT - 1;

/// Holds the keys of the names by the places of the names. Several threads can look for one key, and each of them finds
/// the same one.
#[derive(Debug, Default)]
pub(super) struct NameKeys(Vec<AtomicU32>);

impl Clone for NameKeys {
    fn clone(&self) -> Self {
        let name_keys = self.0.iter();
        Self(
            name_keys
                .map(|name_key| name_key.load(Ordering::Relaxed).into())
                .collect(),
        )
    }
}

impl NameKeys {
    /// Starts with no known key.
    pub(super) fn new(name_count: usize) -> Self {
        Self((0..name_count).map(|_| UNREAD_NAME.into()).collect())
    }

    /// Lets the link look again for each name that no declaration and no rule had.
    pub(super) fn forget_missing_names(&mut self) {
        for name_key in &mut self.0 {
            if *name_key.get_mut() == NO_FACT {
                *name_key.get_mut() = UNREAD_NAME;
            }
        }
    }
}

impl LinkedItems<'_> {
    /// Returns the own name of a class, such as `Order` for `App\Models\Order`. A language whose code writes the types
    /// around a class keeps them, as in `Net::HTTP`. An anonymous class has no name.
    pub fn own_class_name(&self, class_type: TypeRef) -> &str {
        let has_compact_type_names = self.language_data.has_compact_type_names;
        let linked_type = class_type.to_project().and_then(|type_id| self.linked_type(type_id));
        match (linked_type, class_type.to_outside()) {
            (Some(linked_type), _) if has_compact_type_names => self.compact_type_name(linked_type),
            (Some(linked_type), _) => self.own_name(linked_type.name),
            (None, Some(class_name)) if has_compact_type_names => self.name_table.text(class_name),
            (None, Some(class_name)) => self.own_name(class_name),
            (None, None) => "",
        }
    }

    /// Names a member with its class, such as `OrderRepository->find`. A member of an anonymous class has its own name
    /// alone.
    pub fn describe_member(&self, class_type: TypeRef, member_name: FactId) -> String {
        let (class_text, member_text) = (self.own_class_name(class_type), self.own_name(member_name));
        if class_text.is_empty() {
            return member_text.to_owned();
        }
        format!("{class_text}{}{member_text}", self.language_data.object_member_sign)
    }

    /// Returns the name of a type as its file writes it, without the types that the file opens around it.
    fn compact_type_name(&self, linked_type: &LinkedType) -> &str {
        let full_name = self.name_table.text(linked_type.name);
        let name_separator = self.language_data.name_separator;
        let mut outer_name = full_name;

        // take off the last part until the file declares the type around it
        while let Some((shorter_name, _)) = outer_name.rsplit_once(name_separator) {
            outer_name = shorter_name;
            let Some(outer_key) = self.name_table.find(outer_name) else {
                continue;
            };

            // return the parts after the name of that type
            if self.find_type(linked_type.file_id, outer_key).is_some() {
                return &full_name[outer_name.len() + name_separator.len()..];
            }
        }
        full_name
    }

    /// Returns the last part of a name.
    pub fn own_name(&self, name_id: FactId) -> &str {
        to_last_part(self.name_table.text(name_id))
    }

    /// Returns the index of the key by which the link compares a name, or none if no declaration and no rule has the
    /// name.
    pub fn name_key(&self, name_id: FactId) -> FactId {
        let Some(known_name) = self.name_keys.0.get(name_id as usize) else {
            return name_id;
        };

        // look for the key once for each name
        let known_key = known_name.load(Ordering::Relaxed);
        if known_key != UNREAD_NAME {
            return known_key;
        }
        let name_key = self.find_name_key(self.name_table.text(name_id));
        known_name.store(name_key, Ordering::Relaxed);
        name_key
    }

    /// Finds the index of a text's key, or none if no declaration and no rule has the name.
    pub fn find_name_key(&self, name_text: &str) -> FactId {
        self.name_table
            .find(&self.language_data.to_name_key(name_text))
            .unwrap_or(NO_FACT)
    }

    /// Adds the key of a declared name and returns its index.
    pub(super) fn intern_name_key(&mut self, name_id: FactId) -> FactId {
        let Some(known_name) = self.name_keys.0.get(name_id as usize) else {
            return name_id;
        };
        let known_key = known_name.load(Ordering::Relaxed);
        if ![UNREAD_NAME, NO_FACT].contains(&known_key) {
            return known_key;
        }

        // write the name as the language compares it
        let key_text = self
            .language_data
            .to_name_key(self.name_table.text(name_id))
            .into_owned();

        // add the key, and keep its index for every later file with the same name
        let name_key = self.name_table.intern(&key_text);
        *self.name_keys.0[name_id as usize].get_mut() = name_key;
        name_key
    }
}
