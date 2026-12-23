//! Finds the members and the Kotlin top-level declarations that a use can name and gives a use its declaration.

use crate::jvm_syntax::declared_names::{DeclaredName, list_declaring_files};
use crate::jvm_syntax::facts::{FactId, NO_FACT};
use crate::jvm_syntax::project_types::{FoundMember, MAXIMUM_SUPERTYPES, WantedMember};
use crate::jvm_syntax::value_types::{TypeRef, ValueType};
use crate::jvm_syntax::value_typing::{FileTyping, MemberLookup, UseResolution};

impl FileTyping<'_, '_> {
    /// Finds a member among the types whose members a use can name.
    pub(super) fn find_member(&self, member_lookup: MemberLookup, wanted_member: WantedMember) -> Option<FoundMember> {
        let project_types = &self.file_scope.link_index.project_types;
        self.list_owner_types(member_lookup)
            .into_iter()
            .find_map(|owner_type| project_types.find_member(owner_type, member_lookup.member_name, wanted_member))
    }

    /// Lists the types whose members a use can name. The receiver's type comes first. Code inside a type can also
    /// name a member of the types around that type.
    fn list_owner_types(&self, member_lookup: MemberLookup) -> Vec<u32> {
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

    /// Lists the Kotlin extensions of a name that can extend a receiver. An extension of a known type that the
    /// receiver's type is not is left out.
    pub(super) fn list_extensions(&mut self, receiver_type: ValueType, extension_name: FactId) -> Vec<DeclaredName> {
        let link_index = self.file_scope.link_index;
        let mut declared_extensions = self.file_scope.resolve_extension(extension_name).to_vec();
        if declared_extensions.is_empty() || receiver_type.base_type.is_none() {
            return declared_extensions;
        }

        // list the receiver's type and its declared supertypes
        let mut receiver_types = vec![receiver_type.base_type];
        if let Some(type_id) = receiver_type.base_type.to_project() {
            let type_lineage = link_index.project_types.list_lineage(type_id);
            receiver_types.extend(type_lineage.into_iter().map(TypeRef::project));
        }

        // add the outside classes that those types extend
        let outside_ancestors = link_index.project_types.list_outside_ancestors(receiver_type);
        for ancestor_type in outside_ancestors {
            receiver_types.push(ancestor_type.base_type);
        }

        // keep only the extensions that can extend any of those types
        declared_extensions.retain(|declared_name| {
            let extended_types = link_index
                .extension_receivers
                .get(&(declared_name.type_id, extension_name));
            extended_types.is_none_or(|extended_types| {
                // an extension whose extended type the read cannot settle can extend any receiver
                extended_types.iter().any(|extension_receiver| {
                    extension_receiver.receiver_type.is_none()
                        || receiver_types.contains(&extension_receiver.receiver_type)
                })
            })
        });
        declared_extensions
    }

    /// Gives a use the top-level declaration that its name stands for. Declarations in one file settle the name.
    /// The file references each candidate file of a name that several files declare.
    pub(super) fn set_callable(
        &mut self,
        use_resolution: &mut UseResolution,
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

        // find the declaration among the file's top-level members. a call takes the function of the name
        let link_index = self.file_scope.link_index;
        let top_level_members = link_index
            .project_types
            .list_members(declared_name.type_id, callable_name);
        let type_member = top_level_members
            .iter()
            .find(|type_member| wanted_member.takes(type_member))
            .or_else(|| top_level_members.first());

        // keep a file with no such member as a candidate
        let Some(type_member) = type_member else {
            self.candidate_files.push(declared_name.file_id);
            return;
        };

        // give the use the member that it calls or reads
        let found_member = FoundMember {
            type_member: *type_member,
            owner_id: declared_name.type_id,
        };
        match wanted_member {
            WantedMember::Method { .. } => self.set_called_member(use_resolution, found_member),
            WantedMember::Field => use_resolution.set_member(found_member),
        }
    }

    /// Gives a use the member that it calls. A field that holds a function is no method, so the map records no call.
    pub(super) fn set_called_member(&self, use_resolution: &mut UseResolution, found_member: FoundMember) {
        use_resolution.set_member(found_member);
        if found_member.type_member.is_method() {
            // record the call under the file of the type that declares the method
            let project_types = &self.file_scope.link_index.project_types;
            use_resolution.call_file = project_types
                .get(found_member.owner_id)
                .map_or(NO_FACT, |owner_type| owner_type.file_id);
            use_resolution.call_name = found_member.type_member.name;
        }
    }
}
