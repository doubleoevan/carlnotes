//! Gives each declared type of a read its supertypes and members, once the names of every file are known.

pub mod performance_marks;

use crate::swift_syntax::FUNCTION_TYPE_NAME;
use crate::swift_syntax::function_inputs::{SwiftParameter, SwiftSignatures};
use crate::swift_syntax::swift_names::OpenProperty;
use crate::typed_languages::declarations::performance_marks::{
    fetches_relations, has_bound_parameter, has_listed_annotation, is_lazy_relation, share_relation_marks,
};
use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{FactId, FileFacts, FunctionFact, NO_FACT, to_fact_id};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::link_index::{ExtensionReceiver, LinkIndex};
use crate::typed_languages::project_types::{
    MAXIMUM_OVERLOADS, MEMBER_BOUNDED, MEMBER_CONSTANT, MEMBER_EXTENSION, MEMBER_FETCHES_RELATIONS,
    MEMBER_FIXED_RESULT, MEMBER_FIXED_SIZE_LIST, MEMBER_INTERNAL, MEMBER_LAZY_RELATION, MEMBER_METHOD, MEMBER_NO_CODE,
    MEMBER_PRIVATE, MEMBER_STATIC, MEMBER_SUSPEND, MEMBER_UNLIMITED_SELECT, MEMBER_VARIABLE_ARGUMENTS, MEMBER_VIRTUAL,
    TYPE_ENTITY, TypeMember, to_global_id,
};
use crate::typed_languages::value_types::ValueType;

/// Holds what one file's types declare, before the index takes it.
struct FileDeclarations {
    /// Lists the supertypes of each type of the file. The last entry belongs to the file's top level.
    type_supertypes: Vec<Vec<ValueType>>,
    /// Lists the members of each type.
    type_members: Vec<Vec<TypeMember>>,
    /// Holds the marks of each type.
    type_flags: Vec<u8>,
    /// Lists the extensions that a call can find by their name alone: those of a Kotlin file's top level and of a C#
    /// static class.
    extensions: Vec<DeclaredExtension>,
    /// Lists the Swift properties that start as the member of another type.
    open_properties: Vec<OpenProperty>,
    /// Holds the parameters of the Swift functions.
    signatures: SwiftSignatures,
}

/// Holds one extension with the type that it extends.
struct DeclaredExtension {
    /// Holds the index of the type that holds the extension. The last index is the file's top level.
    owner_index: usize,
    /// Holds the extension's name.
    name: FactId,
    /// Holds the type that it extends.
    extension_receiver: ExtensionReceiver,
}

impl FileDeclarations {
    /// Says whether the type at an index maps to database rows.
    fn is_entity(&self, type_index: usize) -> bool {
        self.type_flags
            .get(type_index)
            .is_some_and(|type_flags| type_flags & TYPE_ENTITY != 0)
    }
}

/// Resolves the type that each Kotlin type alias or each alias of a C# using stands for. No alias resolves through
/// another alias here, so the order of the files never changes a type.
pub fn add_aliased_types(link_index: &mut LinkIndex<'_>, file_id: FileId, file_facts: &FileFacts) {
    // resolve each alias in a scope that follows no alias
    let mut file_scope = FileScope::new(link_index, file_id, file_facts).without_aliases();
    let aliased_types = list_aliased_types(&mut file_scope);

    // keep the type of each alias for its file
    link_index.aliased_types.extend(aliased_types);
}

/// Lists the type that each type alias of a file stands for, by the file and the alias's name.
pub fn list_aliased_types(file_scope: &mut FileScope<'_, '_>) -> Vec<((FileId, FactId), ValueType)> {
    let file_id = file_scope.file_id;
    let type_aliases = file_scope.file_facts.type_aliases.iter();
    type_aliases
        // keep each alias under its file and its name
        .map(|type_alias| {
            let aliased_type = file_scope.type_of_written(type_alias.written_type);
            ((file_id, type_alias.name), aliased_type)
        })
        .collect()
}

/// Gives each type of a file its resolved supertypes and members.
pub fn add_declarations(link_index: &mut LinkIndex<'_>, file_id: FileId, file_facts: &FileFacts) {
    // resolve what the file's types declare in the file's scope
    let Some(linked_file) = link_index.linked_file(file_id).copied() else {
        return;
    };
    let file_declarations = {
        let mut file_scope = FileScope::new(link_index, file_id, file_facts).without_supertypes();
        read_declarations(&mut file_scope)
    };

    // give the index the file's types in their order. the type after them holds a Kotlin file's top level
    let FileDeclarations {
        type_supertypes,
        type_members,
        type_flags,
        extensions: declared_extensions,
        open_properties,
        signatures,
    } = file_declarations;
    link_index.swift_names.open_properties.extend(open_properties);
    link_index.swift_names.signatures.append(signatures);

    // go through the types with their members in the order of the file
    let type_declarations = type_supertypes
        .into_iter()
        .zip(type_members)
        .zip(type_flags)
        .enumerate();
    for (type_index, ((type_supertypes, type_members), type_flags)) in type_declarations {
        // pass over the top level of a file that declares nothing there
        let is_top_level = type_index == file_facts.types.len();
        if is_top_level && linked_file.facade_type == NO_FACT {
            continue;
        }

        // find the type among every type of the read
        let type_id = to_global_id(linked_file.first_type_id, to_fact_id(type_index));
        if file_facts.is_swift() && !is_top_level {
            let swift_names = &mut link_index.swift_names;
            swift_names.add_declarations(type_id, &type_members, &type_supertypes);
        }

        // give the type everything that it declares
        link_index
            .project_types
            .set_declarations(type_id, &type_supertypes, type_members, type_flags);
    }

    // keep the type that each extension extends, up to the limit of overloads
    for declared_extension in declared_extensions {
        // find the extension by its class and its name
        let owner_id = to_global_id(linked_file.first_type_id, to_fact_id(declared_extension.owner_index));
        let extension_key = (owner_id, declared_extension.name);
        let listed_receivers = link_index.extension_receivers.entry(extension_key);

        // most names have one extension, so a new list has room for one
        let named_receivers = listed_receivers.or_insert_with(|| Vec::with_capacity(1));
        if named_receivers.len() < MAXIMUM_OVERLOADS {
            named_receivers.push(declared_extension.extension_receiver);
        }
    }
}

/// Resolves the supertypes and the members of a file's types in the file's scope.
fn read_declarations(file_scope: &mut FileScope<'_, '_>) -> FileDeclarations {
    // start each type with nothing. the index after the types belongs to the file's top level
    let file_facts = file_scope.file_facts;
    let type_count = file_facts.types.len();
    let mut file_declarations = FileDeclarations {
        type_supertypes: vec![Vec::new(); type_count + 1],
        type_members: vec![Vec::new(); type_count + 1],
        type_flags: vec![0; type_count + 1],
        extensions: Vec::new(),
        open_properties: Vec::new(),
        signatures: SwiftSignatures::default(),
    };

    // read the types before their members. a member's marks depend on the marks of its type, and a member of a C# or a
    // Swift type can name a type that a base type nests
    read_supertypes(file_scope, &mut file_declarations);
    if file_facts.is_csharp() || file_facts.is_swift() {
        let every_supertype = file_declarations.type_supertypes.iter().flatten();
        file_scope
            .add_nesting_types(every_supertype.filter_map(|linked_supertype| linked_supertype.base_type.to_project()));
    }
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
    for (type_index, type_fact) in file_facts.types.iter().enumerate() {
        // resolve the supertypes that the read can settle
        let type_supertypes: Vec<ValueType> = type_fact
            .supertypes
            .iter()
            .map(|written_type| file_scope.type_of_written(*written_type))
            .filter(|supertype| !supertype.base_type.is_none())
            .collect();

        // say whether the type maps to database rows
        let is_entity = has_listed_annotation(file_scope, &type_fact.annotations, |performance_lists| {
            &performance_lists.entity_types
        });

        // keep the supertypes and the mark of the type
        if let Some(kept_supertypes) = file_declarations.type_supertypes.get_mut(type_index) {
            *kept_supertypes = type_supertypes;
        }
        if is_entity && let Some(type_flags) = file_declarations.type_flags.get_mut(type_index) {
            *type_flags = TYPE_ENTITY;
        }
    }
}

/// Reads the fields and the properties with their declared types.
fn read_fields(file_scope: &mut FileScope<'_, '_>, file_declarations: &mut FileDeclarations) {
    let file_facts = file_scope.file_facts;
    for field_fact in &file_facts.fields {
        // mark what the field's own declaration says
        let owner_index = to_owner_index(file_facts, field_fact.owner);
        let mut member_flags = 0;
        for (has_mark, member_mark) in [
            (field_fact.is_constant, MEMBER_CONSTANT),
            (field_fact.is_fixed_size_list, MEMBER_FIXED_SIZE_LIST),
            (field_fact.is_unlimited_select, MEMBER_UNLIMITED_SELECT),
            (field_fact.is_virtual, MEMBER_VIRTUAL),
            (field_fact.is_loaded_on_read, MEMBER_LAZY_RELATION),
            (field_fact.is_static, MEMBER_STATIC),
            (field_fact.is_private && file_facts.is_swift(), MEMBER_PRIVATE),
        ] {
            if has_mark {
                member_flags |= member_mark;
            }
        }

        // mark a relation of an entity that loads on its first read
        if file_declarations.is_entity(owner_index) && is_lazy_relation(file_scope, &field_fact.annotations) {
            member_flags |= MEMBER_LAZY_RELATION;
        }

        // add the field to its type with its declared type
        let type_member = TypeMember {
            name: field_fact.name,
            value_type: file_scope.type_of_written(field_fact.written_type),
            flags: member_flags,
            parameter_count: 0,
            required_count: 0,
            labels: NO_FACT,
        };

        // the type of a Swift property can wait for the members of every type
        if file_facts.is_swift() {
            let owner_id = file_scope.to_type_id(to_fact_id(owner_index));
            let open_property = file_scope.find_open_property(owner_id, &type_member, field_fact.written_type);
            file_declarations.open_properties.extend(open_property);
        }
        add_member(
            file_scope,
            file_declarations,
            owner_index,
            type_member,
            field_fact.extension_receiver,
        );
    }
}

/// Reads the methods and the functions with their declared return types. A constructor and a function inside a function
/// declare no member.
fn read_functions(file_scope: &mut FileScope<'_, '_>, file_declarations: &mut FileDeclarations) {
    let file_facts = file_scope.file_facts;
    for function_fact in &file_facts.functions {
        // pass over a constructor. it has the name of its type and no return type
        let owner_index = to_owner_index(file_facts, function_fact.owner);
        let owner_name = file_facts
            .types
            .get(owner_index)
            .map_or(NO_FACT, |type_fact| type_fact.name);
        if function_fact.return_type == NO_FACT && function_fact.name == owner_name {
            continue;
        }

        // pass over a C# function with no name of its own and one that only its own function can call
        if function_fact.name == NO_FACT || function_fact.is_local {
            continue;
        }

        // mark a suspending function and a relation of an entity that loads on its first read
        let mut member_flags = MEMBER_METHOD;
        if function_fact.is_suspend {
            member_flags |= MEMBER_SUSPEND;
        }
        if file_declarations.is_entity(owner_index) && is_lazy_relation(file_scope, &function_fact.annotations) {
            member_flags |= MEMBER_LAZY_RELATION;
        }

        // mark a query whose rows come with their relations and a method that limits its rows
        if fetches_relations(file_scope, &function_fact.annotations) {
            member_flags |= MEMBER_FETCHES_RELATIONS;
        }
        if has_bound_parameter(file_scope, &function_fact.parameters) {
            member_flags |= MEMBER_BOUNDED;
        }

        // mark what a C# call can give the method and whether the call runs its code
        if function_fact.has_variable_arguments {
            member_flags |= MEMBER_VARIABLE_ARGUMENTS;
        }
        if function_fact.has_no_code {
            member_flags |= MEMBER_NO_CODE;
        }

        // mark a method whose result no input changes and one that extends another type
        if function_fact.has_fixed_result {
            member_flags |= MEMBER_FIXED_RESULT;
        }
        if function_fact.extension_receiver != NO_FACT && file_facts.is_csharp() {
            member_flags |= MEMBER_EXTENSION;
        }

        // mark who can call a Swift function and what the call is on
        if function_fact.is_static {
            member_flags |= MEMBER_STATIC;
        }
        // Keep private and module visibility separate for Swift.
        if function_fact.is_private && file_facts.is_swift() {
            member_flags |= MEMBER_PRIVATE;
        }
        if !function_fact.is_public && file_facts.is_swift() {
            member_flags |= MEMBER_INTERNAL;
        }

        // add the method to its type with its declared return type
        let type_member = TypeMember {
            name: function_fact.name,
            value_type: file_scope.type_of_written(function_fact.return_type),
            flags: member_flags,
            parameter_count: u8::try_from(function_fact.parameters.len()).unwrap_or(u8::MAX),
            required_count: function_fact.required_count,
            labels: add_signature(file_scope, &mut file_declarations.signatures, function_fact),
        };
        add_member(
            file_scope,
            file_declarations,
            owner_index,
            type_member,
            function_fact.extension_receiver,
        );
    }
}

/// Adds the parameters of a Swift function. Returns the index of the function's signature among those of every file.
fn add_signature(
    file_scope: &mut FileScope<'_, '_>,
    signatures: &mut SwiftSignatures,
    function_fact: &FunctionFact,
) -> FactId {
    let (link_index, file_facts) = (file_scope.link_index, file_scope.file_facts);
    if !file_facts.is_swift() {
        return NO_FACT;
    }
    let swift_parameters = function_fact.parameters.iter().map(|written_type| {
        // the type of a function lists what the function returns and then what it gets
        let type_fact = file_facts.written_types.get(*written_type as usize);
        let function_type =
            type_fact.filter(|type_fact| link_index.name_table.text(type_fact.name) == FUNCTION_TYPE_NAME);
        let input_types = function_type
            .map_or(&[][..], |type_fact| &type_fact.arguments)
            .iter()
            .skip(1);
        SwiftParameter {
            value_type: file_scope.type_of_written(*written_type),
            function_inputs: input_types
                .map(|input_type| file_scope.type_of_written(*input_type))
                .collect(),
        }
    });
    let swift_parameters = swift_parameters.collect();
    link_index.swift_names.signatures.len() + signatures.add(function_fact.labels, swift_parameters)
}

/// Returns the index of the type that declares a member. A member of no type belongs to the file's top level, the
/// index after the file's types.
fn to_owner_index(file_facts: &FileFacts, owner_id: FactId) -> usize {
    if owner_id == NO_FACT {
        file_facts.types.len()
    } else {
        owner_id as usize
    }
}

/// Adds a member to its type. An extension that a call can find by its name alone also keeps the type that it extends.
fn add_member(
    file_scope: &mut FileScope<'_, '_>,
    file_declarations: &mut FileDeclarations,
    owner_index: usize,
    type_member: TypeMember,
    extension_receiver: FactId,
) {
    // keep the type that the extension extends. Kotlin code finds an extension inside a class through that class
    let is_top_level = owner_index + 1 == file_declarations.type_members.len();
    if extension_receiver != NO_FACT && (is_top_level || file_scope.file_facts.is_csharp()) {
        let extension_receiver = ExtensionReceiver {
            receiver_type: file_scope.type_of_written(extension_receiver),
            type_member,
        };
        file_declarations.extensions.push(DeclaredExtension {
            owner_index,
            name: type_member.name,
            extension_receiver,
        });
    }

    // add the member to its type
    if let Some(type_members) = file_declarations.type_members.get_mut(owner_index) {
        type_members.push(type_member);
    }
}

/// Gives a companion's members to the class around it. Callers reach them through that class.
fn share_companion_members(file_facts: &FileFacts, type_members: &mut [Vec<TypeMember>]) {
    for (type_index, type_fact) in file_facts.types.iter().enumerate() {
        if !type_fact.is_companion || type_fact.container == NO_FACT {
            continue;
        }

        // copy the companion's members to its container
        let companion_members = type_members.get(type_index).cloned().unwrap_or_default();
        if let Some(container_members) = type_members.get_mut(type_fact.container as usize) {
            container_members.extend(companion_members);
        }
    }
}
