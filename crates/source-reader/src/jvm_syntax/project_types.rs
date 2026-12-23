//! Holds every declared type of a read with its supertypes and members, once their written types are resolved.

use std::collections::HashMap;

use crate::jvm_syntax::declared_names::FileId;
use crate::jvm_syntax::facts::{FactId, JvmFileFacts, NO_FACT};
use crate::jvm_syntax::value_types::ValueType;

/// Limits the supertypes that a lookup follows from one type.
pub const MAXIMUM_SUPERTYPES: usize = 8;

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

/// Marks a method. A member without the mark is a field or a property.
pub const MEMBER_METHOD: u16 = 1;
/// Marks a relation that loads when code first reads it.
pub const MEMBER_LAZY_RELATION: u16 = 1 << 1;
/// Marks a query method whose rows come with their relations.
pub const MEMBER_FETCHES_RELATIONS: u16 = 1 << 2;
/// Marks a method with a parameter that limits the rows.
pub const MEMBER_BOUNDED: u16 = 1 << 3;
/// Marks a compile-time constant.
pub const MEMBER_CONSTANT: u16 = 1 << 4;
/// Marks a Kotlin suspending function.
pub const MEMBER_SUSPEND: u16 = 1 << 5;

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

/// Holds one method, field or property of a type.
#[derive(Clone, Copy, Debug)]
pub struct TypeMember {
    /// Holds the member's name.
    pub name: FactId,
    /// Holds the declared type of a field or the declared return type of a method.
    pub value_type: ValueType,
    /// Holds the marks of the member.
    pub flags: u16,
    /// Counts the parameters of a method. A field has none.
    pub parameter_count: u8,
}

impl TypeMember {
    /// Says whether the member is a method.
    pub fn is_method(&self) -> bool {
        self.flags & MEMBER_METHOD != 0
    }
}

/// Says which kind of member a lookup wants.
#[derive(Clone, Copy, Debug)]
pub enum WantedMember {
    /// Wants a field or a property.
    Field,
    /// Wants a method. A method that takes this many arguments comes before another method of the name.
    Method {
        /// Counts the arguments of the call, or nothing for a call with more arguments than its use keeps.
        argument_count: Option<u8>,
    },
}

impl WantedMember {
    /// Says whether a member is of the wanted kind.
    pub fn takes(self, type_member: &TypeMember) -> bool {
        type_member.is_method() == matches!(self, Self::Method { .. })
    }

    /// Says whether no other member of the name can fit the lookup better.
    fn fits_exactly(self, type_member: &TypeMember) -> bool {
        match self {
            Self::Method {
                argument_count: Some(argument_count),
            } => argument_count == type_member.parameter_count,
            _ => true,
        }
    }
}

/// Holds a member with the type that declares it.
#[derive(Clone, Copy, Debug)]
pub struct FoundMember {
    /// Holds the member.
    pub type_member: TypeMember,
    /// Marks the declaring type.
    pub owner_id: u32,
}

/// Holds the declared types of every file, in the order of the files.
#[derive(Debug, Default)]
pub struct ProjectTypes {
    /// Lists the types. A nested type follows its container.
    types: Vec<ProjectType>,
    /// Finds a nested type by the type around it and by its own name.
    nested_types: HashMap<(u32, FactId), u32>,
    /// Lists the supertypes of every type, one type after another.
    supertypes: Vec<ValueType>,
    /// Lists the members of every type, one type after another and by name inside a type.
    members: Vec<TypeMember>,
}

impl ProjectTypes {
    /// Adds the types of one file with no supertypes and no members yet. Returns the place of the file's first type.
    pub fn add_file(&mut self, file_id: FileId, file_facts: &JvmFileFacts) -> u32 {
        let first_type_id = to_type_id(self.types.len());
        for jvm_type in &file_facts.types {
            // mark a private type and a companion object
            let mut type_flags = 0;
            if jvm_type.is_private {
                type_flags |= TYPE_PRIVATE;
            }
            if jvm_type.is_companion {
                type_flags |= TYPE_COMPANION;
            }
            self.push_type(
                file_id,
                jvm_type.name,
                to_global_id(first_type_id, jvm_type.container),
                type_flags,
            );
        }
        first_type_id
    }

    /// Adds the type that holds a Kotlin file's top-level functions and properties. Returns the type's place.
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

    /// Finds a type that another type directly contains.
    pub fn find_nested(&self, container_id: u32, type_name: FactId) -> Option<u32> {
        self.nested_types.get(&(container_id, type_name)).copied()
    }

    /// Lists the resolved supertypes of a type.
    pub fn list_supertypes(&self, type_id: u32) -> &[ValueType] {
        let Some(project_type) = self.get(type_id) else {
            return &[];
        };

        // read the type's supertypes among the supertypes of every type
        let first_place = project_type.first_supertype as usize;
        self.supertypes
            .get(first_place..first_place + usize::from(project_type.supertype_count))
            .unwrap_or_default()
    }

    /// Lists the members of a type that have one name, up to the limit of overloads. A field comes before the methods.
    pub fn list_members(&self, type_id: u32, member_name: FactId) -> &[TypeMember] {
        let Some(project_type) = self.get(type_id) else {
            return &[];
        };

        // read the type's members among the members of every type
        let first_place = project_type.first_member as usize;
        let type_members = self
            .members
            .get(first_place..first_place + project_type.member_count as usize)
            .unwrap_or_default();

        // find the run of members with the name
        let first_named = type_members.partition_point(|type_member| type_member.name < member_name);
        let named_count = type_members
            .get(first_named..)
            .unwrap_or_default()
            .iter()
            .take_while(|type_member| type_member.name == member_name)
            .take(MAXIMUM_OVERLOADS)
            .count();

        type_members
            .get(first_named..first_named + named_count)
            .unwrap_or_default()
    }

    /// Lists a type and the declared types that it extends or implements, the nearest first.
    pub fn list_lineage(&self, type_id: u32) -> Vec<u32> {
        // read the supertypes of each listed type in turn. the type itself comes first
        let mut type_lineage = vec![type_id];
        let mut next_place = 0;
        while let Some(current_type) = type_lineage.get(next_place).copied() {
            next_place += 1;
            for supertype in self.list_supertypes(current_type) {
                // add each declared supertype once, up to the limit
                let Some(super_id) = supertype.base_type.to_project() else {
                    continue;
                };
                if type_lineage.len() <= MAXIMUM_SUPERTYPES && !type_lineage.contains(&super_id) {
                    type_lineage.push(super_id);
                }
            }
        }

        type_lineage
    }

    /// Finds a method or a field that a type declares or inherits from a declared type of the read. The first member
    /// of the name is found if none fits exactly.
    pub fn find_member(&self, type_id: u32, member_name: FactId, wanted_member: WantedMember) -> Option<FoundMember> {
        let mut first_found = None;
        for owner_id in self.list_lineage(type_id) {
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

    /// Lists the classes outside the selection that a type is. A class outside the selection is itself one. A declared
    /// type is each one that it or a declared supertype extends, with the type arguments as the declaration writes
    /// them.
    pub fn list_outside_ancestors(&self, value_type: ValueType) -> Vec<ValueType> {
        // return a class outside the selection alone and nothing for no type
        let Some(type_id) = value_type.base_type.to_project() else {
            return if value_type.base_type.is_none() {
                Vec::new()
            } else {
                vec![value_type]
            };
        };

        // list the classes outside the selection that the type or a declared supertype of it extends
        self.list_lineage(type_id)
            .into_iter()
            .flat_map(|lineage_type| self.list_supertypes(lineage_type))
            .filter(|supertype| supertype.base_type.to_outside().is_some())
            .copied()
            .collect()
    }
}

/// Returns a count as a type's place.
fn to_type_id(type_count: usize) -> u32 {
    u32::try_from(type_count).unwrap_or(NO_FACT)
}

/// Returns the place among every type of a type that a file's facts name by its place in the file.
pub fn to_global_id(first_type_id: u32, local_type_id: FactId) -> u32 {
    if local_type_id == NO_FACT {
        NO_FACT
    } else {
        first_type_id.saturating_add(local_type_id)
    }
}
