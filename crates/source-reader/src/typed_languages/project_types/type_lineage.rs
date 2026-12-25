//! Finds what a declared type inherits: the types that it extends or implements, their members, and the classes outside
//! the selection that it extends.

use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::project_types::ProjectTypes;
use crate::typed_languages::project_types::type_members::{FoundMember, WantedMember};
use crate::typed_languages::value_types::ValueType;

/// Limits the supertypes that a lookup follows from one type.
pub const MAXIMUM_SUPERTYPES: usize = 8;

/// Limits the declarations of all these supertypes together. A C# type can have a part in each of many files.
const MAXIMUM_SUPERTYPE_PARTS: usize = 64;

/// Limits the classes outside the selection that one type extends.
const MAXIMUM_OUTSIDE_ANCESTORS: usize = 64;

impl ProjectTypes {
    /// Lists a type and the declared types that it extends or implements, the nearest first. A type of several parts
    /// is in the list with each of them.
    pub fn list_lineage(&self, type_id: u32) -> Vec<u32> {
        // read the supertypes of each listed type in turn. the type itself comes first
        let mut type_lineage = self.list_type_parts(type_id);
        let mut free_part_count = MAXIMUM_SUPERTYPE_PARTS;
        let mut supertype_count = 0;
        let mut next_index = 0;
        while let Some(current_type) = type_lineage.get(next_index).copied() {
            next_index += 1;
            for supertype in self.list_supertypes(current_type) {
                // add each declared supertype once, up to the limits
                let Some(super_id) = supertype.base_type.to_project() else {
                    continue;
                };
                if type_lineage.contains(&super_id) {
                    continue;
                }

                // add each part of a partial supertype
                let mut super_parts = self.list_type_parts(super_id);
                super_parts.truncate(free_part_count);
                free_part_count -= super_parts.len();
                type_lineage.append(&mut super_parts);

                // nothing more can join a full list
                supertype_count += 1;
                if supertype_count == MAXIMUM_SUPERTYPES || free_part_count == 0 {
                    return type_lineage;
                }
            }
        }

        type_lineage
    }

    /// Says whether a type can have a member that only a file of another part of a split read declares.
    pub fn has_unread_members(&self, type_id: u32) -> bool {
        self.has_unread_types()
            && self
                .list_lineage(type_id)
                .into_iter()
                .any(|lineage_type| self.is_unread(lineage_type))
    }

    /// Finds a method or a field that a type declares or inherits from a declared type of the read. The first member
    /// of the name is found if none fits exactly.
    pub fn find_member(&self, type_id: u32, member_name: FactId, wanted_member: WantedMember) -> Option<FoundMember> {
        self.find_member_among(self.list_lineage(type_id), member_name, wanted_member)
    }

    /// Finds a method or a field among types, the nearest first.
    pub fn find_member_among(
        &self,
        owner_types: Vec<u32>,
        member_name: FactId,
        wanted_member: WantedMember,
    ) -> Option<FoundMember> {
        let mut first_found = None;
        let mut unread_type = NO_FACT;
        for owner_id in owner_types {
            // a type with no known members can hide the members of the types above it, but none of its own other parts
            if unread_type != NO_FACT && self.to_first_type_part(owner_id) != unread_type {
                break;
            }
            if self.is_unread(owner_id) {
                unread_type = self.to_first_type_part(owner_id);
                continue;
            }

            // read the owner's methods of the name, or its field of the name
            let named_members = self.list_members(owner_id, member_name).iter();
            for type_member in named_members.filter(|type_member| wanted_member.takes(type_member)) {
                // return the member that fits exactly. keep the first member otherwise
                let found_member = FoundMember {
                    type_member: *type_member,
                    owner_id,
                };
                if wanted_member.fits_exactly(type_member) {
                    return Some(found_member);
                }
                first_found = first_found.or(Some(found_member));
            }
        }

        first_found
    }

    /// Lists the classes outside the selection that a value's type is or extends, with the type arguments as written.
    /// The list of a declared type also has what its declared supertypes extend. The list of an unread value is empty.
    pub fn list_outside_ancestors(&self, value_type: ValueType) -> Vec<ValueType> {
        // return a class outside the selection alone and nothing for no type
        let Some(type_id) = value_type.base_type.to_project() else {
            return if value_type.base_type.is_none() || value_type.is_unread() {
                Vec::new()
            } else {
                vec![value_type]
            };
        };

        // list the classes outside the selection that the type or a declared supertype of it extends
        let type_lineage = self.list_lineage(type_id).into_iter();
        let every_supertype = type_lineage.flat_map(|lineage_type| self.list_supertypes(lineage_type));
        let outside_supertypes = every_supertype.filter(|supertype| supertype.base_type.to_outside().is_some());
        outside_supertypes.take(MAXIMUM_OUTSIDE_ANCESTORS).copied().collect()
    }
}
