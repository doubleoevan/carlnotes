//! Finds the methods and the fields that a `using static` brings in, as in `using static System.Math`.

use crate::typed_languages::facts::FactId;
use crate::typed_languages::file_scope::ResolvedType;
use crate::typed_languages::project_types::{FoundMember, WantedMember};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

/// Says whether a type that a `using static` names declares a member.
enum StaticMember {
    /// Holds the declared member.
    Found(FoundMember),
    /// Says that a file of another part of a split read can declare the member.
    Unread,
    /// Says that the type has no such member.
    Missing,
}

impl<'paths> FileTyping<'_, 'paths> {
    /// Gives a call with no value before its name the static method of a type that a `using static` names. Returns
    /// whether one of those types declares the method or can declare it in a file of another part of a split read.
    pub(super) fn set_static_method(
        &mut self,
        operation_resolution: &mut OperationResolution,
        method_name: FactId,
        wanted_method: WantedMember,
    ) -> bool {
        for scope_index in 0..self.file_scope.visible_names.name_scopes.len() {
            for owner_type in self.list_static_types(scope_index) {
                // take the method of the nearest type that has it
                match self.find_static_member(&owner_type, method_name, wanted_method) {
                    StaticMember::Found(found_member) => {
                        operation_resolution.receiver_type = owner_type.value_type;
                        self.set_called_member(operation_resolution, found_member);
                        self.candidate_files.push(owner_type.using_file);
                        return true;
                    }
                    // leave the call open if another part of a split read can have the method
                    StaticMember::Unread => {
                        operation_resolution.value_type = ValueType::UNREAD;
                        return true;
                    }
                    // go on with the next type
                    StaticMember::Missing => {}
                }
            }
        }
        false
    }

    /// Finds a member that a `using static` brings in. The members of a base type do not come with it.
    fn find_static_member(
        &self,
        owner_type: &ResolvedType<'_>,
        member_name: FactId,
        wanted_member: WantedMember,
    ) -> StaticMember {
        let Some(type_id) = owner_type.value_type.base_type.to_project() else {
            return StaticMember::Missing;
        };
        let project_types = &self.link_index().project_types;
        let type_parts = project_types.list_type_parts(type_id);
        let has_unread_part = type_parts.iter().any(|part_id| project_types.is_unread(*part_id));
        match project_types.find_member_among(type_parts, member_name, wanted_member) {
            Some(found_member) => StaticMember::Found(found_member),
            None if has_unread_part => StaticMember::Unread,
            None => StaticMember::Missing,
        }
    }

    /// Lists the types whose static members the usings of one step of the search bring in.
    pub(super) fn list_static_types(&mut self, scope_index: usize) -> Vec<ResolvedType<'paths>> {
        let name_scope = self.file_scope.visible_names.name_scopes.get(scope_index);
        let static_usings = name_scope
            .map(|name_scope| name_scope.static_types.clone())
            .unwrap_or_default();
        static_usings
            .into_iter()
            .map(|static_using| ResolvedType {
                using_file: static_using.using_file,
                ..self.file_scope.resolve_type(static_using.name).clone()
            })
            .collect()
    }

    /// Gives a read with no value before its name the static field of a type that a `using static` names.
    pub(super) fn set_static_field(&mut self, operation_resolution: &mut OperationResolution, field_name: FactId) {
        for scope_index in 0..self.file_scope.visible_names.name_scopes.len() {
            for owner_type in self.list_static_types(scope_index) {
                // take the field of the nearest type that has it
                match self.find_static_member(&owner_type, field_name, WantedMember::Field) {
                    StaticMember::Found(found_member) => {
                        operation_resolution.set_member(found_member);
                        self.candidate_files.push(owner_type.using_file);
                        return;
                    }
                    // leave the name open if another part of a split read can have the field
                    StaticMember::Unread => {
                        operation_resolution.value_type = ValueType::UNREAD;
                        return;
                    }
                    // go on with the next type
                    StaticMember::Missing => {}
                }
            }
        }
    }
}
