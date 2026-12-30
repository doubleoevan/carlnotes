//! Joins the declarations that make one C# type together. A `partial` type can have a part in each of several files.

use std::collections::HashMap;

use crate::typed_languages::facts::FactId;

/// Limits the parts of one type that a lookup reads.
pub const MAXIMUM_TYPE_PARTS: usize = 64;

/// Names a type by what all of its parts share.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(super) struct PartialTypeKey {
    /// Marks the project of a type at the top of a file, or nothing for a nested type.
    pub(super) workspace_id: u32,
    /// Marks the first part of the type around a nested type.
    pub(super) container_id: u32,
    /// Names the namespace of a type at the top of a file.
    pub(super) package_name: FactId,
    /// Holds the type's own name.
    pub(super) type_name: FactId,
}

/// Holds the parts of each type that several declarations make together.
#[derive(Debug, Default)]
pub(super) struct TypeParts {
    /// Finds the first part of a type by what its parts share.
    first_parts: HashMap<PartialTypeKey, u32>,
    /// Finds the first part of a type by any later part.
    first_part_by_later: HashMap<u32, u32>,
    /// Lists the parts of a type by its first part.
    parts_by_first: HashMap<u32, Vec<u32>>,
}

impl TypeParts {
    /// Adds a part. Returns the first part of the type if the added part is a later one.
    pub(super) fn add_type_part(&mut self, partial_type_key: PartialTypeKey, type_id: u32) -> Option<u32> {
        let first_part = *self.first_parts.entry(partial_type_key).or_insert(type_id);
        if first_part == type_id {
            return None;
        }

        // a part past the limit still leads to the first part
        self.first_part_by_later.insert(type_id, first_part);
        let listed_parts = self.parts_by_first.entry(first_part);
        let type_parts = listed_parts.or_insert_with(|| vec![first_part]);
        if type_parts.len() < MAXIMUM_TYPE_PARTS {
            type_parts.push(type_id);
        }
        Some(first_part)
    }

    /// Adds a part to a type whose first part is known.
    pub(super) fn add_later_part(&mut self, first_part: u32, type_id: u32) {
        self.first_part_by_later.insert(type_id, first_part);
        self.add_shared_part(first_part, type_id);
    }

    /// Adds a part that still belongs to another type to a type whose first part is known.
    pub(super) fn add_shared_part(&mut self, first_part: u32, type_id: u32) {
        let type_parts = self
            .parts_by_first
            .entry(first_part)
            .or_insert_with(|| vec![first_part]);

        // stop at the limit, so that no type has endless parts
        if type_parts.len() < MAXIMUM_TYPE_PARTS {
            type_parts.push(type_id);
        }
    }

    /// Returns the first part of the type that a part belongs to.
    pub(super) fn to_first_type_part(&self, type_id: u32) -> u32 {
        self.first_part_by_later.get(&type_id).copied().unwrap_or(type_id)
    }

    /// Lists the parts of a type by any of them, the first part first and up to the limit of one type.
    pub(super) fn list_type_parts(&self, type_id: u32) -> &[u32] {
        self.parts_by_first
            .get(&self.to_first_type_part(type_id))
            .map_or(&[], Vec::as_slice)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::typed_languages::facts::NO_FACT;

    /// Names a type of a project by the number of its name.
    fn to_partial_type_key(workspace_id: u32, type_name: FactId) -> PartialTypeKey {
        PartialTypeKey {
            workspace_id,
            container_id: NO_FACT,
            package_name: NO_FACT,
            type_name,
        }
    }

    #[test]
    fn joins_the_parts_of_one_project() {
        // give one project two parts of a type and another project a type of the same name
        let mut type_parts = TypeParts::default();
        assert_eq!(type_parts.add_type_part(to_partial_type_key(0, 7), 3), None);
        assert_eq!(type_parts.add_type_part(to_partial_type_key(1, 7), 4), None);
        assert_eq!(type_parts.add_type_part(to_partial_type_key(0, 7), 9), Some(3));

        // any part leads to every part
        assert_eq!(type_parts.list_type_parts(9), [3, 9]);
        assert_eq!(type_parts.list_type_parts(3), [3, 9]);
        assert_eq!(type_parts.to_first_type_part(9), 3);
        assert!(type_parts.list_type_parts(4).is_empty());
    }

    #[test]
    fn lists_no_part_past_the_limit() {
        let mut type_parts = TypeParts::default();
        for type_id in 0..65 {
            type_parts.add_type_part(to_partial_type_key(0, 7), type_id);
        }

        // the 65th part still belongs to the type
        assert_eq!(type_parts.list_type_parts(0).len(), MAXIMUM_TYPE_PARTS);
        assert!(!type_parts.list_type_parts(0).contains(&64));
        assert_eq!(type_parts.to_first_type_part(64), 0);
    }
}
