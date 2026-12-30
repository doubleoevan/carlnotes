//! Holds every declared type of a read with its supertypes and members, once their written types are resolved.

// the types that several declarations make together
mod type_parts;

// the members of a type, its own and the ones that it inherits
mod type_lineage;
mod type_members;

use std::collections::HashMap;

use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::project_types::type_parts::{PartialTypeKey, TypeParts};
use crate::typed_languages::value_types::ValueType;

pub use crate::typed_languages::project_types::type_lineage::MAXIMUM_SUPERTYPES;
pub use crate::typed_languages::project_types::type_members::{
    FoundMember, MEMBER_BOUNDED, MEMBER_CONSTANT, MEMBER_EXTENSION, MEMBER_FETCHES_RELATIONS, MEMBER_FIXED_RESULT,
    MEMBER_FIXED_SIZE_LIST, MEMBER_INTERNAL, MEMBER_LAZY_RELATION, MEMBER_METHOD, MEMBER_NO_CODE, MEMBER_PRIVATE,
    MEMBER_STATIC, MEMBER_SUSPEND, MEMBER_UNLIMITED_SELECT, MEMBER_VARIABLE_ARGUMENTS, MEMBER_VIRTUAL, TypeMember,
    WantedMember,
};
pub use crate::typed_languages::project_types::type_parts::MAXIMUM_TYPE_PARTS;

/// Limits the members of one name that a lookup compares.
pub const MAXIMUM_OVERLOADS: usize = 256;

/// Marks a type that only its own file can name.
pub const TYPE_PRIVATE: u8 = 1;
/// Marks a Kotlin companion object.
pub const TYPE_COMPANION: u8 = 1 << 1;
/// Marks the type that holds a Kotlin file's top-level functions and properties.
pub const TYPE_FACADE: u8 = 1 << 2;
/// Marks a type that maps to database rows.
pub const TYPE_ENTITY: u8 = 1 << 3;
/// Marks a part of a C# type that has more parts.
pub const TYPE_PART: u8 = 1 << 4;
/// Marks a C# type that a file of another part of a split read declares. The read knows its name and none of its
/// members.
pub const TYPE_UNREAD: u8 = 1 << 5;

/// Holds one declared type.
#[derive(Clone, Copy, Debug)]
pub struct ProjectType {
    /// Marks the declaring file.
    pub file_id: FileId,
    /// Holds the type's own name, or nothing for an anonymous class and for a file's top level.
    pub name: FactId,
    /// Marks the type that contains this type.
    pub container_id: u32,
    /// Holds the marks of the type.
    pub flags: u8,
    /// Counts the supertypes.
    supertype_count: u8,
    /// Marks the first supertype among every type's supertypes.
    first_supertype: u32,
    /// Marks the first member among every type's members.
    first_member: u32,
    /// Counts the members.
    member_count: u32,
}

/// Holds the declared types of every file, in the order of the files.
#[derive(Debug, Default)]
pub struct ProjectTypes {
    /// Lists the types. A nested type follows its container.
    types: Vec<ProjectType>,
    /// Finds a nested type by the type around it and by its own name.
    nested_types: HashMap<(u32, FactId), u32>,
    /// Holds the parts of each C# type that several declarations make together.
    type_parts: TypeParts,
    /// Lists the supertypes of every type, one type after another.
    supertypes: Vec<ValueType>,
    /// Lists the members of every type, one type after another and by name inside a type.
    members: Vec<TypeMember>,
    /// Counts the fields and functions of the added files, which become the members.
    declared_member_count: usize,
    /// Counts the C# types that the read knows by their names alone. Files outside its part of a split read declare
    /// them.
    pub unread_type_count: usize,
}

impl ProjectTypes {
    /// Adds the types of one file with no supertypes and no members yet. Returns the index of the file's first type.
    pub fn add_file(&mut self, file_id: FileId, file_facts: &FileFacts) -> u32 {
        self.declared_member_count += file_facts.fields.len() + file_facts.functions.len();
        let first_type_id = to_type_id(self.types.len());
        for type_fact in &file_facts.types {
            // mark a type with no known members
            let mut type_flags = 0;
            if file_facts.has_declared_names_only {
                type_flags |= TYPE_UNREAD;
                self.unread_type_count += 1;
            }

            // mark a private type and a companion object
            if type_fact.is_private {
                type_flags |= TYPE_PRIVATE;
            }
            if type_fact.is_companion {
                type_flags |= TYPE_COMPANION;
            }

            // a type inside another one names the type around it
            self.push_type(
                file_id,
                type_fact.name,
                to_global_id(first_type_id, type_fact.container),
                type_flags,
            );
        }
        first_type_id
    }

    /// Joins the partial types of a C# file with their parts in the files before it. The parts of a type at the top of
    /// a file share a project, a namespace and a name. The parts of a nested type share the type around them.
    pub fn join_parts(&mut self, workspace_id: u32, first_type_id: u32, file_facts: &FileFacts) {
        for (type_id, type_fact) in (first_type_id..).zip(&file_facts.types) {
            if !type_fact.is_partial || type_fact.is_private {
                continue;
            }
            let partial_type_key = if type_fact.container == NO_FACT {
                PartialTypeKey {
                    workspace_id,
                    container_id: NO_FACT,
                    package_name: type_fact.package_name,
                    type_name: type_fact.name,
                }
            } else {
                PartialTypeKey {
                    workspace_id: NO_FACT,
                    container_id: self.to_first_type_part(to_global_id(first_type_id, type_fact.container)),
                    package_name: NO_FACT,
                    type_name: type_fact.name,
                }
            };

            // pass over the first part of a type, which has no other part yet
            let Some(first_part) = self.type_parts.add_type_part(partial_type_key, type_id) else {
                continue;
            };

            // mark both parts, so the lookup of any other type asks for no parts
            for part_id in [first_part, type_id] {
                if let Some(part_type) = self.types.get_mut(part_id as usize) {
                    part_type.flags |= TYPE_PART;
                }
            }
        }
    }

    /// Joins a Swift extension with the type that it extends. The type's own declaration stays the first part.
    pub fn join_extension(&mut self, extended_type: u32, extension_type: u32) {
        self.type_parts.add_later_part(extended_type, extension_type);
        for part_id in [extended_type, extension_type] {
            if let Some(part_type) = self.types.get_mut(part_id as usize) {
                part_type.flags |= TYPE_PART;
            }
        }
    }

    /// Adds a Swift extension to one more type that it extends. Another target of the extension's file declares that type
    /// in a file of its own.
    pub fn share_extension(&mut self, extended_type: u32, extension_type: u32) {
        self.type_parts.add_shared_part(extended_type, extension_type);
        if let Some(part_type) = self.types.get_mut(extended_type as usize) {
            part_type.flags |= TYPE_PART;
        }
    }

    /// Gives a member the type that a later pass has found for it.
    pub fn set_member_type(&mut self, type_id: u32, member_name: FactId, value_type: ValueType) {
        let Some(project_type) = self.get(type_id).copied() else {
            return;
        };

        // find the members of the type in the list of all members
        let first_index = project_type.first_member as usize;
        let member_range = first_index..first_index + project_type.member_count as usize;
        let type_members = self.members.get_mut(member_range).unwrap_or_default();
        // Seek directly to this name in the sorted declarations.
        let first = type_members.partition_point(|member| member.name < member_name);
        let named_members = type_members[first..]
            .iter_mut()
            .take_while(|member| member.name == member_name);

        // only a property has a type of its own
        for type_member in named_members.filter(|type_member| !type_member.is_method()) {
            type_member.value_type = value_type;
        }
    }

    /// Adds the type that holds a Kotlin or a Swift file's top-level functions and properties. Returns the type's
    /// index.
    pub fn add_facade(&mut self, file_id: FileId) -> u32 {
        let facade_type = to_type_id(self.types.len());
        self.push_type(file_id, NO_FACT, NO_FACT, TYPE_FACADE);
        facade_type
    }

    /// Adds one type with no supertypes and no members.
    fn push_type(&mut self, file_id: FileId, type_name: FactId, container_id: u32, type_flags: u8) {
        // keep the first of the nested types with one name
        if container_id != NO_FACT && type_name != NO_FACT {
            let type_id = to_type_id(self.types.len());
            self.nested_types.entry((container_id, type_name)).or_insert(type_id);
        }

        // add the type to the end of the list
        self.types.push(ProjectType {
            file_id,
            name: type_name,
            container_id,
            flags: type_flags,
            supertype_count: 0,
            first_supertype: 0,
            first_member: 0,
            member_count: 0,
        });
    }

    /// Counts the types.
    pub fn len(&self) -> usize {
        self.types.len()
    }

    /// Says whether the read declares no type.
    pub fn is_empty(&self) -> bool {
        self.types.is_empty()
    }

    /// Makes room for the members of all added files at once. A list that doubles while it grows ends with room for up
    /// to twice its members, which takes many megabytes in a large repository.
    pub fn reserve_members(&mut self) {
        self.members.reserve_exact(self.declared_member_count);
    }

    /// Gives a type its resolved supertypes and members. The members can be in any order.
    pub fn set_declarations(
        &mut self,
        type_id: u32,
        type_supertypes: &[ValueType],
        mut type_members: Vec<TypeMember>,
        type_flags: u8,
    ) {
        let (first_supertype, first_member) = (to_type_id(self.supertypes.len()), to_type_id(self.members.len()));
        let Some(project_type) = self.types.get_mut(type_id as usize) else {
            return;
        };

        // keep the first supertypes and sort the members for the search by name. a method follows a field of its name
        let kept_supertypes = type_supertypes
            .get(..type_supertypes.len().min(MAXIMUM_SUPERTYPES))
            .unwrap_or_default();
        type_members.sort_by_key(|type_member| (type_member.name, type_member.flags & MEMBER_METHOD));

        // add the supertypes and the members to the end of the lists and point the type at them
        project_type.flags |= type_flags;
        project_type.first_supertype = first_supertype;
        project_type.supertype_count = u8::try_from(kept_supertypes.len()).unwrap_or(0);
        project_type.first_member = first_member;
        project_type.member_count = to_type_id(type_members.len());
        self.supertypes.extend(kept_supertypes);
        self.members.append(&mut type_members);
    }

    /// Returns a type.
    pub fn get(&self, type_id: u32) -> Option<&ProjectType> {
        self.types.get(type_id as usize)
    }

    /// Says whether a type is one of several parts.
    fn has_other_parts(&self, type_id: u32) -> bool {
        self.get(type_id)
            .is_some_and(|project_type| project_type.flags & TYPE_PART != 0)
    }

    /// Returns the part that stands for a whole type. A type with no other part stands for itself.
    pub fn to_first_type_part(&self, type_id: u32) -> u32 {
        if self.has_other_parts(type_id) {
            self.type_parts.to_first_type_part(type_id)
        } else {
            type_id
        }
    }

    /// Lists the parts of a type, the first part first. A type with no other part is its own only part.
    pub fn list_type_parts(&self, type_id: u32) -> Vec<u32> {
        if self.has_other_parts(type_id) {
            self.type_parts.list_type_parts(type_id).to_vec()
        } else {
            vec![type_id]
        }
    }

    /// Finds a type that another type or one of its parts directly contains.
    pub fn find_nested(&self, container_id: u32, type_name: FactId) -> Option<u32> {
        if !self.has_other_parts(container_id) {
            return self.find_nested_in_part(container_id, type_name);
        }
        let mut type_parts = self.type_parts.list_type_parts(container_id).iter();
        type_parts.find_map(|part_id| self.find_nested_in_part(*part_id, type_name))
    }

    /// Finds a type that one part of a type directly contains.
    pub fn find_nested_in_part(&self, part_id: u32, type_name: FactId) -> Option<u32> {
        let nested_type = *self.nested_types.get(&(part_id, type_name))?;
        Some(self.to_first_type_part(nested_type))
    }

    /// Lists the resolved supertypes of a type.
    pub fn list_supertypes(&self, type_id: u32) -> &[ValueType] {
        let Some(project_type) = self.get(type_id) else {
            return &[];
        };

        // read the type's supertypes among the supertypes of every type
        let first_index = project_type.first_supertype as usize;
        self.supertypes
            .get(first_index..first_index + usize::from(project_type.supertype_count))
            .unwrap_or_default()
    }

    /// Lists every member of a type.
    pub fn list_every_member(&self, type_id: u32) -> &[TypeMember] {
        let Some(project_type) = self.get(type_id) else {
            return &[];
        };

        // read the type's members among the members of every type
        let first_index = project_type.first_member as usize;
        self.members
            .get(first_index..first_index + project_type.member_count as usize)
            .unwrap_or_default()
    }

    /// Lists the members of a type that have one name, up to the limit of overloads. A field comes before the methods.
    pub fn list_members(&self, type_id: u32, member_name: FactId) -> &[TypeMember] {
        // find the run of members with the name
        let type_members = self.list_every_member(type_id);
        let first_named = type_members.partition_point(|type_member| type_member.name < member_name);
        let later_members = type_members.get(first_named..).unwrap_or_default();

        // stop at the first member with another name
        let named_members = later_members.iter().take(MAXIMUM_OVERLOADS);
        let named_count = named_members
            .take_while(|type_member| type_member.name == member_name)
            .count();
        later_members.get(..named_count).unwrap_or_default()
    }

    /// Says whether the read has any type that it knows by its name alone.
    pub fn has_unread_types(&self) -> bool {
        self.unread_type_count > 0
    }

    /// Says whether a type is known by its name alone.
    pub fn is_unread(&self, type_id: u32) -> bool {
        self.get(type_id)
            .is_some_and(|project_type| project_type.flags & TYPE_UNREAD != 0)
    }
}

/// Returns a count as a type's index.
fn to_type_id(type_count: usize) -> u32 {
    u32::try_from(type_count).unwrap_or(NO_FACT)
}

/// Returns the index of a type among every type of the read. The file's facts name the type by its index in the file.
pub fn to_global_id(first_type_id: u32, local_type_id: FactId) -> u32 {
    if local_type_id == NO_FACT {
        NO_FACT
    } else {
        first_type_id.saturating_add(local_type_id)
    }
}
