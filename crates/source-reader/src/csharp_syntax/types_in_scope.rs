//! Finds a type name among the types of the file itself and among those that they and their base types nest.

use crate::csharp_syntax::project_names::NESTED_TYPE_NAME;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::FileScope;

/// Limits the types of one file whose members and nested types the file can name by their own names. Each part of a
/// type counts.
const MAXIMUM_NESTING_TYPES: usize = 128;

impl FileScope<'_, '_> {
    /// Finds a type of the file itself, or a type that another part or a base type of the file's types nests.
    pub(super) fn find_own_type_id(&mut self, own_name: FactId) -> Option<u32> {
        let project_types = &self.link_index.project_types;
        if let Some(own_type) = self.local_types.get(&own_name) {
            return Some(project_types.to_first_type_part(*own_type));
        }
        if !self.link_index.project_names.has_mark(own_name, NESTED_TYPE_NAME) {
            return None;
        }

        let mut types_in_scope = self.list_types_in_scope().iter();
        types_in_scope.find_map(|type_in_scope| project_types.find_nested_in_part(*type_in_scope, own_name))
    }

    /// Lists the types whose members and nested types the file can name: each part of its types, and their base types
    /// unless a pass before the link reads the names. The list is made once.
    pub(crate) fn list_types_in_scope(&mut self) -> &[u32] {
        if self.types_in_scope.is_none() {
            let project_types = &self.link_index.project_types;
            let mut types_in_scope = Vec::new();

            // list the types above each type of the file, because they can nest types too
            for local_type in 0..self.file_facts.types.len() {
                let type_id = self.to_type_id(FactId::try_from(local_type).unwrap_or(NO_FACT));
                let type_lineage = if self.should_follow_supertypes {
                    project_types.list_lineage(type_id)
                } else {
                    project_types.list_type_parts(type_id)
                };

                // stop once the list is full
                if !add_new_types(&mut types_in_scope, type_lineage) {
                    break;
                }
            }
            self.types_in_scope = Some(types_in_scope);
        }
        self.types_in_scope.as_deref().unwrap_or_default()
    }

    /// Adds the parts of base types to the types whose nested types the file can name. The pass that adds the
    /// declarations gives the direct base types this way. Those of a later file are still missing then.
    pub(crate) fn add_nesting_types(&mut self, base_types: impl Iterator<Item = u32>) {
        let project_types = &self.link_index.project_types;
        let mut types_in_scope = self.list_types_in_scope().to_vec();

        // stop once the list is full
        for base_type in base_types {
            if !add_new_types(&mut types_in_scope, project_types.list_type_parts(base_type)) {
                break;
            }
        }
        self.types_in_scope = Some(types_in_scope);
    }
}

/// Adds the types that a list does not have yet. Returns whether the list had room for them.
fn add_new_types(listed_types: &mut Vec<u32>, other_types: Vec<u32>) -> bool {
    for other_type in other_types {
        if listed_types.len() == MAXIMUM_NESTING_TYPES {
            return false;
        }

        // add each type once
        if !listed_types.contains(&other_type) {
            listed_types.push(other_type);
        }
    }
    true
}
