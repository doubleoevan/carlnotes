//! Gives each declared type of a read its supertypes and members, once the names of every file are known.

pub mod performance_marks;

use crate::jvm_syntax::declarations::performance_marks::{
    fetches_relations, has_bound_parameter, has_listed_annotation, is_lazy_relation, share_relation_marks,
};
use crate::jvm_syntax::declared_names::FileId;
use crate::jvm_syntax::facts::{FactId, JvmFileFacts, NO_FACT};
use crate::jvm_syntax::file_scope::FileScope;
use crate::jvm_syntax::link_index::{ExtensionReceiver, LinkIndex};
use crate::jvm_syntax::project_types::{
    MAXIMUM_OVERLOADS, MEMBER_BOUNDED, MEMBER_CONSTANT, MEMBER_FETCHES_RELATIONS, MEMBER_LAZY_RELATION, MEMBER_METHOD,
    MEMBER_SUSPEND, TYPE_ENTITY, TypeMember,
};
use crate::jvm_syntax::value_types::ValueType;

/// Starts the name of the method that reads a field of the same name.
const GETTER_PREFIX: &str = "get";

/// Holds what one file's types declare, before the index takes it.
struct FileDeclarations {
    /// Lists the supertypes of each type of the file. The last entry belongs to the file's top level.
    type_supertypes: Vec<Vec<ValueType>>,
    /// Lists the members of each type.
    type_members: Vec<Vec<TypeMember>>,
    /// Holds the marks of each type.
    type_flags: Vec<u8>,
    /// Lists the top-level extensions by their name, with the type that each one extends.
    extension_receivers: Vec<(FactId, ExtensionReceiver)>,
}

impl FileDeclarations {
    /// Says whether the type at a place maps to database rows.
    fn is_entity(&self, type_place: usize) -> bool {
        self.type_flags
            .get(type_place)
            .is_some_and(|type_flags| type_flags & TYPE_ENTITY != 0)
    }
}

/// Resolves the type that each Kotlin type alias of a file stands for. No alias resolves through another alias here,
/// so the order of the files never changes a type.
pub fn add_aliased_types(link_index: &mut LinkIndex<'_>, file_id: FileId, file_facts: &JvmFileFacts) {
    // resolve each alias in a scope that follows no alias
    let aliased_types: Vec<(FactId, ValueType)> = {
        let mut file_scope = FileScope::new(link_index, file_id, file_facts).without_aliases();
        file_facts
            .type_aliases
            .iter()
            .map(|type_alias| (type_alias.name, file_scope.type_of_written(type_alias.written_type)))
            .collect()
    };

    // keep the type of each alias for its file
    for (alias_name, aliased_type) in aliased_types {
        link_index.aliased_types.insert((file_id, alias_name), aliased_type);
    }
}

/// Gives each type of a file its resolved supertypes and members.
pub fn add_declarations(link_index: &mut LinkIndex<'_>, file_id: FileId, file_facts: &JvmFileFacts) {
    // resolve what the file's types declare in the file's scope
    let Some(linked_file) = link_index.linked_file(file_id).copied() else {
        return;
    };
    let file_declarations = {
        let mut file_scope = FileScope::new(link_index, file_id, file_facts);
        read_declarations(&mut file_scope)
    };

    // give the index the file's types in their order. the type after them holds a Kotlin file's top level
    let FileDeclarations {
        type_supertypes,
        type_members,
        type_flags,
        extension_receivers,
    } = file_declarations;
    let type_declarations = type_supertypes
        .into_iter()
        .zip(type_members)
        .zip(type_flags)
        .enumerate();
    for (type_place, ((type_supertypes, type_members), type_flags)) in type_declarations {
        // pass over the top level of a file that declares nothing there
        let is_top_level = type_place == file_facts.types.len();
        if is_top_level && linked_file.facade_type == NO_FACT {
            continue;
        }

        // find the type among every type of the read
        let type_id = linked_file
            .first_type_id
            .saturating_add(u32::try_from(type_place).unwrap_or(NO_FACT));
        link_index
            .project_types
            .set_declarations(type_id, &type_supertypes, type_members, type_flags);
    }

    // keep the type that each top-level extension extends, up to the limit of overloads
    for (extension_name, extension_receiver) in extension_receivers {
        let extension_key = (linked_file.facade_type, extension_name);
        let named_receivers = link_index.extension_receivers.entry(extension_key).or_default();
        if named_receivers.len() < MAXIMUM_OVERLOADS {
            named_receivers.push(extension_receiver);
        }
    }
}

/// Resolves the supertypes and the members of a file's types in the file's scope.
fn read_declarations(file_scope: &mut FileScope<'_, '_>) -> FileDeclarations {
    // start each type with nothing. the place after the types belongs to the file's top level
    let file_facts = file_scope.file_facts;
    let type_count = file_facts.types.len();
    let mut file_declarations = FileDeclarations {
        type_supertypes: vec![Vec::new(); type_count + 1],
        type_members: vec![Vec::new(); type_count + 1],
        type_flags: vec![0; type_count + 1],
        extension_receivers: Vec::new(),
    };

    // read the types before their members. a member's marks depend on the marks of its type
    read_supertypes(file_scope, &mut file_declarations);
    read_fields(file_scope, &mut file_declarations);
    read_functions(file_scope, &mut file_declarations);

    // share a relation's mark between a field and its getter, then a companion's members with its class
    for type_members in &mut file_declarations.type_members {
        share_relation_marks(file_scope, type_members);
    }
    share_companion_members(file_facts, &mut file_declarations.type_members);
    file_declarations
}

/// Reads each type's supertypes and whether the type maps to database rows.
fn read_supertypes(file_scope: &mut FileScope<'_, '_>, file_declarations: &mut FileDeclarations) {
    let file_facts = file_scope.file_facts;
    for (type_place, jvm_type) in file_facts.types.iter().enumerate() {
        // resolve the supertypes that the read can settle
        let type_supertypes: Vec<ValueType> = jvm_type
            .supertypes
            .iter()
            .map(|written_type| file_scope.type_of_written(*written_type))
            .filter(|supertype| !supertype.base_type.is_none())
            .collect();

        // say whether the type maps to database rows
        let is_entity = has_listed_annotation(file_scope, &jvm_type.annotations, |performance_lists| {
            &performance_lists.entity_types
        });

        // keep the supertypes and the mark of the type
        if let Some(kept_supertypes) = file_declarations.type_supertypes.get_mut(type_place) {
            *kept_supertypes = type_supertypes;
        }
        if is_entity && let Some(type_flags) = file_declarations.type_flags.get_mut(type_place) {
            *type_flags = TYPE_ENTITY;
        }
    }
}

/// Reads the fields and the properties with their declared types.
fn read_fields(file_scope: &mut FileScope<'_, '_>, file_declarations: &mut FileDeclarations) {
    let file_facts = file_scope.file_facts;
    for jvm_field in &file_facts.fields {
        // mark a constant and a relation of an entity that loads on its first read
        let owner_place = to_owner_place(file_facts, jvm_field.owner);
        let mut member_flags = 0;
        if jvm_field.is_constant {
            member_flags |= MEMBER_CONSTANT;
        }
        if file_declarations.is_entity(owner_place) && is_lazy_relation(file_scope, &jvm_field.annotations) {
            member_flags |= MEMBER_LAZY_RELATION;
        }

        // add the field to its type with its declared type
        let type_member = TypeMember {
            name: jvm_field.name,
            value_type: file_scope.type_of_written(jvm_field.written_type),
            flags: member_flags,
            parameter_count: 0,
        };
        add_member(
            file_scope,
            file_declarations,
            owner_place,
            type_member,
            jvm_field.extension_receiver,
        );
    }
}

/// Reads the methods and the functions with their declared return types. A constructor declares no member.
fn read_functions(file_scope: &mut FileScope<'_, '_>, file_declarations: &mut FileDeclarations) {
    let file_facts = file_scope.file_facts;
    for jvm_function in &file_facts.functions {
        // pass over a constructor. it has the name of its type and no return type
        let owner_place = to_owner_place(file_facts, jvm_function.owner);
        let owner_name = file_facts
            .types
            .get(owner_place)
            .map_or(NO_FACT, |jvm_type| jvm_type.name);
        if jvm_function.return_type == NO_FACT && jvm_function.name == owner_name {
            continue;
        }

        // mark a suspending function and a relation of an entity that loads on its first read
        let mut member_flags = MEMBER_METHOD;
        if jvm_function.is_suspend {
            member_flags |= MEMBER_SUSPEND;
        }
        if file_declarations.is_entity(owner_place) && is_lazy_relation(file_scope, &jvm_function.annotations) {
            member_flags |= MEMBER_LAZY_RELATION;
        }

        // mark a query whose rows come with their relations and a method that limits its rows
        if fetches_relations(file_scope, &jvm_function.annotations) {
            member_flags |= MEMBER_FETCHES_RELATIONS;
        }
        if has_bound_parameter(file_scope, &jvm_function.parameters) {
            member_flags |= MEMBER_BOUNDED;
        }

        // add the method to its type with its declared return type
        let type_member = TypeMember {
            name: jvm_function.name,
            value_type: file_scope.type_of_written(jvm_function.return_type),
            flags: member_flags,
            parameter_count: u8::try_from(jvm_function.parameters.len()).unwrap_or(u8::MAX),
        };
        add_member(
            file_scope,
            file_declarations,
            owner_place,
            type_member,
            jvm_function.extension_receiver,
        );
    }
}

/// Returns the place of the type that declares a member. A member of no type belongs to the file's top level, the
/// place after the file's types.
fn to_owner_place(file_facts: &JvmFileFacts, owner_id: FactId) -> usize {
    if owner_id == NO_FACT {
        file_facts.types.len()
    } else {
        owner_id as usize
    }
}

/// Adds a member to its type. A top-level extension also keeps the type that it extends.
fn add_member(
    file_scope: &mut FileScope<'_, '_>,
    file_declarations: &mut FileDeclarations,
    owner_place: usize,
    type_member: TypeMember,
    extension_receiver: FactId,
) {
    // keep the type that a top-level extension extends
    if extension_receiver != NO_FACT && owner_place + 1 == file_declarations.type_members.len() {
        let receiver_type = file_scope.type_of_written(extension_receiver).base_type;
        file_declarations
            .extension_receivers
            .push((type_member.name, ExtensionReceiver { receiver_type }));
    }

    // add the member to its type
    if let Some(type_members) = file_declarations.type_members.get_mut(owner_place) {
        type_members.push(type_member);
    }
}

/// Gives a companion's members to the class around it. Callers reach them through that class.
fn share_companion_members(file_facts: &JvmFileFacts, type_members: &mut [Vec<TypeMember>]) {
    for (type_place, jvm_type) in file_facts.types.iter().enumerate() {
        if !jvm_type.is_companion || jvm_type.container == NO_FACT {
            continue;
        }

        // copy the companion's members to its container
        let companion_members = type_members.get(type_place).cloned().unwrap_or_default();
        if let Some(container_members) = type_members.get_mut(jvm_type.container as usize) {
            container_members.extend(companion_members);
        }
    }
}

/// Returns the name of the method that reads a field by the bean convention, such as `getItems` for `items`.
pub fn to_getter_name(field_name: &str) -> String {
    let mut field_characters = field_name.chars();
    let first_character: String = field_characters
        .next()
        .map_or_else(String::new, |character| character.to_uppercase().collect());
    format!("{GETTER_PREFIX}{first_character}{}", field_characters.as_str())
}

/// Returns the name of the field that a getter reads by the bean convention, such as `items` for `getItems`.
pub fn to_field_name(getter_name: &str) -> Option<String> {
    // take the name after the prefix. it starts with a capital letter
    let property_name = getter_name.strip_prefix(GETTER_PREFIX)?;
    let mut property_characters = property_name.chars();
    let first_character = property_characters
        .next()
        .filter(|character| character.is_uppercase())?;

    // start the field's name with the small letter
    let first_lowercase: String = first_character.to_lowercase().collect();
    Some(format!("{first_lowercase}{}", property_characters.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_a_getter_to_its_field_by_bean_name() {
        assert_eq!(to_getter_name("items"), "getItems");
        assert_eq!(to_field_name("getItems").as_deref(), Some("items"));
        assert_eq!(to_field_name("getaway"), None);
        assert_eq!(to_field_name("items"), None);
        assert_eq!(to_field_name("get"), None);
    }
}
