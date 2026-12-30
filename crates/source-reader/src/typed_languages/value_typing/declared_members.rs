//! Finds the members, the Kotlin top-level declarations and the extension methods that an operation can name and gives
//! an operation its declaration.

use crate::typed_languages::declared_names::{DeclaredName, list_declaring_files};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::project_types::{FoundMember, MAXIMUM_SUPERTYPES, WantedMember};
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::{FileTyping, MemberLookup, OperationResolution};

impl FileTyping<'_, '_> {
    /// Finds a member among the types whose members an operation can name.
    pub(crate) fn find_member(&self, member_lookup: MemberLookup, wanted_member: WantedMember) -> Option<FoundMember> {
        let project_types = &self.file_scope.link_index.project_types;
        for owner_type in self.list_owner_types(member_lookup) {
            let found_member = project_types.find_member(owner_type, member_lookup.member_name, wanted_member);

            // an unread member of the type can hide a member of the types around it
            if found_member.is_some() || project_types.has_unread_members(owner_type) {
                return found_member;
            }
        }
        None
    }

    /// Says whether an operation can name a member that only a file of another part of a split read declares.
    pub(crate) fn has_unread_members(&self, member_lookup: MemberLookup) -> bool {
        if member_lookup.receiver_type.is_unread() {
            return true;
        }

        // most reads know every member
        let project_types = &self.file_scope.link_index.project_types;
        if !project_types.has_unread_types() {
            return false;
        }

        // look for a type that the read knows by its name alone
        let owner_types = self.list_owner_types(member_lookup);
        owner_types
            .iter()
            .any(|owner_type| project_types.has_unread_members(*owner_type))
    }

    /// Lists the types whose members an operation can name. The receiver's type comes first. Code inside a type can
    /// also name a member of the types around that type.
    pub(crate) fn list_owner_types(&self, member_lookup: MemberLookup) -> Vec<u32> {
        // start at the receiver's type. only a declared type of the read has members to name
        let project_types = &self.file_scope.link_index.project_types;
        let mut owner_types = Vec::new();
        let mut next_type = member_lookup.receiver_type.base_type.to_project();
        while let Some(type_id) = next_type {
            // add the type. only code inside a type reads the type around that type too
            owner_types.push(type_id);
            if !member_lookup.is_own || owner_types.len() >= MAXIMUM_SUPERTYPES {
                break;
            }

            // go on with the type around the type
            let container_id = project_types.get(type_id).map(|project_type| project_type.container_id);
            next_type = container_id.filter(|container_id| *container_id != NO_FACT);
        }
        owner_types
    }

    /// Lists the Kotlin extensions of a name that can extend a receiver.
    pub(crate) fn list_extensions(&mut self, receiver_type: ValueType, extension_name: FactId) -> Vec<DeclaredName> {
        let declared_extensions = self.file_scope.resolve_extension(extension_name).to_vec();
        self.keep_fitting_extensions(receiver_type, extension_name, declared_extensions)
    }

    /// Keeps the extensions of a name that can extend a receiver. An extension of a known type that the receiver's type
    /// is not is left out.
    pub(crate) fn keep_fitting_extensions(
        &self,
        receiver_type: ValueType,
        extension_name: FactId,
        mut declared_extensions: Vec<DeclaredName>,
    ) -> Vec<DeclaredName> {
        let link_index = self.file_scope.link_index;
        if declared_extensions.is_empty() || receiver_type.base_type.is_none() {
            return declared_extensions;
        }

        // keep only the extensions that can extend the receiver's type or one of its supertypes
        let receiver_types = self.list_receiver_types(receiver_type);
        declared_extensions.retain(|declared_name| {
            let extended_types = link_index
                .extension_receivers
                .get(&(declared_name.type_id, extension_name));
            extended_types.is_none_or(|extended_types| {
                // an extension whose extended type the read cannot settle can extend any receiver
                extended_types.iter().any(|extension_receiver| {
                    let extended_type = extension_receiver.receiver_type.base_type;
                    extended_type.is_none() || receiver_types.contains(&extended_type)
                })
            })
        });
        declared_extensions
    }

    /// Lists the types that a value is of: its own type, the declared supertypes and the outside types above them.
    pub(crate) fn list_receiver_types(&self, receiver_type: ValueType) -> Vec<TypeRef> {
        let mut receiver_types = vec![receiver_type.base_type];
        if let Some(type_id) = receiver_type.base_type.to_project() {
            let type_lineage = self.file_scope.link_index.project_types.list_lineage(type_id);
            receiver_types.extend(type_lineage.into_iter().map(TypeRef::project));
        }

        // add the outside classes that those types extend
        let outside_names = self.list_outside_names(receiver_type);
        receiver_types.extend(outside_names.into_iter().map(TypeRef::outside));
        receiver_types
    }

    /// Gives an operation the top-level declaration that its name stands for. Declarations in one file settle the name.
    /// The file references each candidate file of a name that several files declare.
    pub(crate) fn set_callable(
        &mut self,
        operation_resolution: &mut OperationResolution,
        declared_names: &[DeclaredName],
        callable_name: FactId,
        wanted_member: WantedMember,
    ) {
        // only declarations in one file settle the name. keep several declaring files as candidates
        let declaring_files = list_declaring_files(declared_names);
        let ([_], Some(declared_name)) = (declaring_files.as_slice(), declared_names.first()) else {
            self.candidate_files.extend(declaring_files);
            return;
        };

        // list the file's top-level members of the name, and those of the wanted kind
        let link_index = self.file_scope.link_index;
        let top_level_members = link_index
            .project_types
            .list_members(declared_name.type_id, callable_name);
        let wanted_members = top_level_members
            .iter()
            .filter(|type_member| wanted_member.takes(type_member));

        // prefer the function with the call's number of arguments, then any member of the wanted kind
        let type_member = wanted_members
            .clone()
            .find(|type_member| wanted_member.fits_exactly(type_member))
            .or_else(|| wanted_members.clone().next())
            .or_else(|| top_level_members.first());

        // keep a file with no such member as a candidate
        let Some(type_member) = type_member else {
            self.candidate_files.push(declared_name.file_id);
            return;
        };

        // give the operation the member that it calls or reads
        let found_member = FoundMember {
            type_member: *type_member,
            owner_id: declared_name.type_id,
        };
        match wanted_member {
            WantedMember::Method { .. } | WantedMember::CSharpMethod { .. } => {
                self.set_called_member(operation_resolution, found_member);
            }
            WantedMember::Field => operation_resolution.set_member(found_member),
        }
    }

    /// Gives an operation the member that it calls. A field that holds a function is no method, so the map records no
    /// call.
    pub(crate) fn set_called_member(&self, operation_resolution: &mut OperationResolution, found_member: FoundMember) {
        operation_resolution.set_member(found_member);
        if found_member.type_member.is_method() {
            // record the call under the file of the type that declares the method
            let project_types = &self.file_scope.link_index.project_types;
            operation_resolution.call_file = project_types
                .get(found_member.owner_id)
                .map_or(NO_FACT, |owner_type| owner_type.file_id);
            operation_resolution.call_name = found_member.type_member.name;
        }
    }
}
