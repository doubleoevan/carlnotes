//! Finds what the types extend once every file is added, and gives each type its roles.

use super::{ItemRange, LinkIndex};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::to_fact_id;
use crate::untyped_languages::name_roles::ClassRoles;

/// Limits the passes over the types that give each one the roles of what it extends. Each pass reaches at least one
/// more level of parents, and a longer chain of parents is rare.
const MAXIMUM_ROLE_PASSES: usize = 32;

impl LinkIndex<'_> {
    /// Finds what every type extends and gives each type its roles. The language calls it once the names of the types can
    /// be found.
    pub fn resolve_types(&mut self) {
        self.linked_ancestors = self.resolve_ancestors();

        // free the names, because the types mark their ancestors now
        self.ancestor_names = Vec::new();
        self.type_parts.ancestor_names.clear();
        self.set_type_roles();
        self.copy_joined_types();

        // forget the names of a type that something asked for before the types knew what they extend
        self.type_names.take();
    }

    /// Finds the classes that the types extend. A type with several parts extends what each part names.
    fn resolve_ancestors(&mut self) -> Vec<TypeRef> {
        let mut type_ancestors = Vec::with_capacity(self.ancestor_names.len());
        for type_index in 0..self.linked_types.len() {
            let type_id = to_fact_id(type_index);
            let first_index = to_fact_id(type_ancestors.len());
            let part_ancestor_names = self.type_parts.ancestor_names.get(&type_id);

            // start with the modules that the other parts add, because the parent class of the main part comes last
            let part_ancestor_names = part_ancestor_names.into_iter().flatten();
            let found_ancestors = part_ancestor_names
                .chain(self.list_ancestor_names(type_id))
                .map(|ancestor_name| self.linked_language.find_ancestor(self, type_id, *ancestor_name));
            type_ancestors.extend(found_ancestors);

            // mark the range of the type
            let ancestor_count = type_ancestors.len() - first_index as usize;
            self.linked_types[type_index].ancestors = ItemRange {
                first_index,
                item_count: u16::try_from(ancestor_count).unwrap_or(u16::MAX),
            };
        }
        type_ancestors
    }

    /// Gives each type the roles of its own name and of everything that it extends.
    fn set_type_roles(&mut self) {
        // give the listed roles to the types that a framework in the repository declares itself
        for type_index in 0..self.linked_types.len() {
            let type_name = self.name_key(self.linked_types[type_index].name);
            let listed_roles = self.linked_rules.class_roles(type_name);
            let linked_type = &mut self.linked_types[type_index];
            linked_type.roles = linked_type.roles.join(listed_roles);
        }

        // go over the types again until no type gets a new role
        for _ in 0..MAXIMUM_ROLE_PASSES {
            let mut has_role_change = false;
            for type_index in 0..self.linked_types.len() {
                let linked_type = &self.linked_types[type_index];
                let own_roles = linked_type.roles;

                // add the roles of what the type extends
                let ancestor_roles = self
                    .list_ancestors(linked_type)
                    .iter()
                    .map(|type_ancestor| self.class_roles(*type_ancestor));
                let joined_roles = ancestor_roles.fold(own_roles, ClassRoles::join);

                // note a changed role, because an ancestor that comes later in the file order needs another pass
                has_role_change |= joined_roles != own_roles;
                self.linked_types[type_index].roles = joined_roles;
            }

            // leave the passes once every role is given
            if !has_role_change {
                break;
            }
        }
    }
}
