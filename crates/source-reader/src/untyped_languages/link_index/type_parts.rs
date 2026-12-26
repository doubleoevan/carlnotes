//! Joins the parts of a type that several files open. Ruby lets each file add members to a class or a module.

use std::collections::{HashMap, HashSet};

use super::{LinkedItems, LinkedType};
use crate::name_table::FactId;
use crate::untyped_languages::facts::to_fact_id;

/// Says what kind of member a part declares.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(super) enum MemberKind {
    /// Marks a method.
    Function,
    /// Marks a property.
    Property,
    /// Marks a constant.
    Constant,
}

/// Holds the types with several parts. One part stands for the whole type.
#[derive(Clone, Debug, Default)]
pub(super) struct TypeParts {
    /// Finds the main part of each other part.
    main_types: HashMap<u32, u32>,
    /// Lists the other parts of each main part.
    joined_types: HashMap<u32, Vec<u32>>,
    /// Finds a member of the other parts by the main part and by the key of the member's name.
    part_members: HashMap<(u32, MemberKind, FactId), u32>,
    /// Lists what the other parts of a main part extend by name, until every file is added.
    pub(super) ancestor_names: HashMap<u32, Vec<FactId>>,
    /// Marks the main parts of the types that no single file stands for, such as a namespace in every file of a gem.
    shared_types: HashSet<u32>,
}

impl TypeParts {
    /// Lists the other parts of a main part.
    pub(super) fn list_joined_types(&self, type_id: u32) -> &[u32] {
        self.joined_types.get(&type_id).map(Vec::as_slice).unwrap_or_default()
    }

    /// Says whether no single file stands for a type.
    pub(super) fn is_shared_type(&self, type_id: u32) -> bool {
        self.shared_types.contains(&type_id)
    }
}

impl LinkedItems<'_> {
    /// Returns the part that stands for the whole type.
    pub fn main_type(&self, type_id: u32) -> u32 {
        self.type_parts.main_types.get(&type_id).copied().unwrap_or(type_id)
    }

    /// Lists each type of the read once, by the part that stands for it.
    pub fn list_main_types(&self) -> impl Iterator<Item = (u32, &LinkedType)> {
        self.list_types()
            .filter(|(type_id, _)| self.main_type(*type_id) == *type_id)
    }

    /// Finds a member that another part of a type declares.
    pub(super) fn find_part_member(
        &self,
        type_id: u32,
        linked_type: &LinkedType,
        member_kind: MemberKind,
        member_name: FactId,
    ) -> Option<u32> {
        // rule out most types without a search
        if !linked_type.has_other_parts {
            return None;
        }
        let member_key = (type_id, member_kind, member_name);
        self.type_parts.part_members.get(&member_key).copied()
    }

    /// Lists the types of one name in one project, for each name that several files open.
    pub fn list_repeated_types(&self) -> Vec<Vec<u32>> {
        self.declared_types.list_repeated_declarations()
    }

    /// Lists the names of what a type extends, before the names are resolved.
    pub fn list_ancestor_names(&self, type_id: u32) -> &[FactId] {
        let linked_type = self.linked_type(type_id);
        let ancestor_names =
            linked_type.and_then(|linked_type| self.ancestor_names.get(linked_type.ancestors.item_indexes()));
        ancestor_names.unwrap_or_default()
    }

    /// Says whether a type declares a member itself.
    pub fn has_own_members(&self, type_id: u32) -> bool {
        self.linked_type(type_id).is_some_and(|linked_type| {
            let member_ranges = [linked_type.functions, linked_type.properties, linked_type.constants];
            member_ranges
                .iter()
                .any(|member_range| !member_range.item_indexes().is_empty())
        })
    }

    /// Joins the other parts of a type to its main one, with the parts that are joined to those already. `is_shared_type`
    /// says that no single file stands for the type.
    pub fn join_type_parts(&mut self, main_type_id: u32, other_type_ids: &[u32], is_shared_type: bool) {
        for other_type_id in other_type_ids {
            let earlier_parts = self.type_parts.joined_types.remove(other_type_id);
            let part_ids = [*other_type_id].into_iter().chain(earlier_parts.into_iter().flatten());
            for part_id in part_ids {
                self.join_part(main_type_id, part_id);
            }
        }

        // remember that several files stand for the type
        if is_shared_type {
            self.type_parts.shared_types.insert(main_type_id);
        }
    }

    /// Gives the other parts of each type the ancestors, the roles and the loaded relations of the main part. The link
    /// of a file reads the part that the file declares.
    pub(super) fn copy_joined_types(&mut self) {
        for (main_type_id, part_ids) in &self.type_parts.joined_types {
            let main_type = self.linked_types[*main_type_id as usize].clone();

            // write over what each part had
            for part_id in part_ids {
                let part_type = &mut self.linked_types[*part_id as usize];
                part_type.ancestors = main_type.ancestors;
                part_type.roles = main_type.roles;
                part_type.relation_set_id = main_type.relation_set_id;
            }
        }
    }

    /// Joins one part to the main one.
    fn join_part(&mut self, main_type_id: u32, part_id: u32) {
        if let Some(main_type) = self.linked_types.get_mut(main_type_id as usize) {
            main_type.has_other_parts = true;
        }

        // remember which types stand for one
        self.type_parts.main_types.insert(part_id, main_type_id);
        self.type_parts
            .joined_types
            .entry(main_type_id)
            .or_default()
            .push(part_id);
        self.add_part_members(main_type_id, part_id);

        // keep what the part extends for the whole type
        let ancestor_names = self.list_ancestor_names(part_id).to_vec();
        if !ancestor_names.is_empty() {
            let joined_names = self.type_parts.ancestor_names.entry(main_type_id).or_default();
            joined_names.extend(ancestor_names);
        }
    }

    /// Adds the members of a part to the whole type. The first part that declares a member keeps it.
    fn add_part_members(&mut self, main_type_id: u32, part_type_id: u32) {
        let Some(linked_type) = self.linked_types.get(part_type_id as usize).cloned() else {
            return;
        };
        let function_names = linked_type.functions.item_indexes().map(|function_index| {
            (
                MemberKind::Function,
                self.name_key(self.linked_functions.function_name(function_index)),
                function_index,
            )
        });

        // name the properties and the constants with their kinds
        let property_names = linked_type.properties.item_indexes().map(|property_index| {
            (
                MemberKind::Property,
                self.linked_properties[property_index].name,
                property_index,
            )
        });
        let constant_names = linked_type.constants.item_indexes().map(|constant_index| {
            (
                MemberKind::Constant,
                self.linked_constants[constant_index].name,
                constant_index,
            )
        });

        // read the names first, because the parts change with the index
        let part_members: Vec<(MemberKind, FactId, usize)> =
            function_names.chain(property_names).chain(constant_names).collect();

        // keep the first member of each name
        for (member_kind, member_name, member_index) in part_members {
            let member_key = (main_type_id, member_kind, member_name);
            let known_member = self.type_parts.part_members.entry(member_key);
            known_member.or_insert(to_fact_id(member_index));
        }
    }
}
