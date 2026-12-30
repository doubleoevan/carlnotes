//! Settles what only the names of every Swift file can tell: the type that each extension continues, the type inside
//! which each alias stands, and the type of a property that starts as the member of another type.

use std::collections::HashMap;

use crate::swift_syntax::swift_names::{OpenExtension, OpenProperty, VisibleNames, is_type_name};
use crate::swift_syntax::type_names::{find_module_type, find_type_in_extension, split_outer_name};
use crate::swift_syntax::{SUBSCRIPT_NAME, VALUE_PATH_MARK, is_type_text};
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, FileId};
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::TypeMember;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Finds an alias by the file that declares it and its written name.
type AliasKey = (FileId, FactId);

/// Limits how often the open properties are read again. A property can start as another open one.
const MAXIMUM_PROPERTY_ROUNDS: usize = 3;

/// Joins each extension with the declaration that it continues, once the names of every file are known. An extension
/// of a type outside the repository stays on its own.
pub fn settle_extensions(link_index: &mut LinkIndex<'_>) {
    let subscript_name = link_index.name_table.find(SUBSCRIPT_NAME);
    link_index
        .swift_names
        .outside_extensions
        .set_subscript_name(subscript_name);
    // Propagate exported imports before looking up names.
    link_index.swift_names.add_exported_modules();
    link_index.swift_names.add_reached_modules();
    let mut open_extensions = std::mem::take(&mut link_index.swift_names.open_extensions);

    // an extension can declare the type that a longer name leads to, so the shorter names come first
    let name_table = &link_index.name_table;
    open_extensions.sort_by_key(|open_extension| {
        let name_text = name_table.text(open_extension.extended_name);
        (name_text.matches('.').count(), open_extension.type_id)
    });

    // join each extension with the first part of its type
    for open_extension in open_extensions {
        let extended_types = find_extended_types(link_index, &open_extension);
        let Some((main_type, other_types)) = extended_types.split_first() else {
            let value_lists = &link_index.linked_rules.swift_value_lists;
            let outside_extension = OpenExtension {
                extended_name: value_lists.to_platform_type(open_extension.plain_name),
                ..open_extension
            };
            link_index
                .swift_names
                .outside_extensions
                .add_extension(outside_extension);
            continue;
        };

        // the code of the extension stands for the main type. each other target adds the extension to its own type
        link_index
            .project_types
            .join_extension(*main_type, open_extension.type_id);

        // a file that several modules compile extends the type of each one
        for other_type in other_types {
            link_index
                .project_types
                .share_extension(*other_type, open_extension.type_id);
        }
    }
}

/// Lists the types of the read that an extension continues. The targets of the extension's file can declare the type
/// each in a file of their own. The type of the most targets comes first.
fn find_extended_types(link_index: &LinkIndex<'_>, open_extension: &OpenExtension) -> Vec<u32> {
    let name_table = &link_index.name_table;
    let extended_text = name_table.text(open_extension.extended_name);
    let (first_text, mut inner_text) = extended_text.split_once('.').unwrap_or((extended_text, ""));
    let first_name = name_table.find(first_text).unwrap_or(NO_FACT);
    let swift_names = &link_index.swift_names;
    let is_type = |declared_name: &DeclaredName| declared_name.kind == DeclaredKind::Type;

    // list the types of the project that a name stands for
    let list_type_ids = |visible_names: &VisibleNames| -> Vec<u32> {
        let settled_types = visible_names
            .settled_names
            .iter()
            .filter(|named_type| is_type(named_type));
        settled_types.map(|named_type| named_type.type_id).collect()
    };

    // Resolve local types before imports.
    let own_type = swift_names.find_own_type(open_extension.file_id, first_name);
    let mut outer_types = own_type.map_or_else(
        || {
            let file_id = open_extension.file_id;
            list_type_ids(&swift_names.find_visible_names(&link_index.declared_names, file_id, first_name, is_type))
        },
        |own_type| vec![own_type],
    );

    // the first name can be the module of the type
    if outer_types.is_empty() && !inner_text.is_empty() {
        let file_path = link_index.path(open_extension.file_id);
        let module_type = find_module_type(link_index, file_path, extended_text);
        outer_types = list_type_ids(&module_type.0);
        inner_text = module_type.1;
    }

    // another extension can declare the type inside a type outside the repository
    if outer_types.is_empty()
        && let Some((extension_type, rest_text)) =
            find_type_in_extension(link_index, open_extension.file_id, extended_text)
    {
        outer_types.push(extension_type);
        inner_text = rest_text;
    }

    // follow the names after the first one into the types inside it
    let project_types = &link_index.project_types;
    let mut extended_types = Vec::new();
    for outer_type in outer_types {
        let mut inner_names = inner_text.split('.').filter(|inner_name| !inner_name.is_empty());
        let extended_type = inner_names.try_fold(outer_type, |current_type, inner_name| {
            project_types.find_nested(current_type, name_table.find(inner_name)?)
        });

        // keep each type once, by its first part
        let first_part = extended_type.map(|extended_type| project_types.to_first_type_part(extended_type));
        extended_types.extend(first_part.filter(|first_part| !extended_types.contains(first_part)));
    }
    extended_types
}

/// Joins each extension of a type alias with the type that the alias stands for, once that type is known. A module can
/// hand on the types of another one under aliases of the same name. An alias can stand for a type outside the repository
/// on each platform, and the extension continues each of them. `aliased_types` lists every alias in the order of the read.
pub fn settle_aliased_extensions(link_index: &mut LinkIndex<'_>, aliased_types: &[(AliasKey, ValueType)]) {
    // the branches of an `#if` can declare an alias several times in one file
    let mut alias_types: HashMap<AliasKey, Vec<ValueType>> = HashMap::new();
    for (alias_key, aliased_type) in aliased_types {
        alias_types.entry(*alias_key).or_default().push(*aliased_type);
    }

    // find the types of each extension
    for open_extension in link_index.swift_names.outside_extensions.list_extensions() {
        let extended_aliases = find_extended_aliases(link_index, &open_extension);
        let extended_types: Vec<ValueType> = extended_aliases
            .iter()
            .filter_map(|alias_key| alias_types.get(alias_key))
            .flatten()
            .copied()
            .collect();

        // move an extension from the outside types to the type of the read
        let first_type = extended_types
            .first()
            .and_then(|first_type| first_type.base_type.to_project());
        let outside_extensions = &mut link_index.swift_names.outside_extensions;
        if let Some(extended_type) = first_type {
            outside_extensions.remove_extension(open_extension.type_id);
            // Use the shared type index for the next binding.
            let project_types = &mut link_index.project_types;
            project_types.join_extension(project_types.to_first_type_part(extended_type), open_extension.type_id);
            continue;
        }

        // keep one of outside types under the name of each one. an alias with type arguments leaves out other values
        let value_lists = &link_index.linked_rules.swift_value_lists;
        let mut named_extensions: Vec<OpenExtension> = Vec::new();
        for extended_type in extended_types {
            let Some(extended_name) = value_lists.list_type_names(extended_type).first().copied() else {
                continue;
            };
            // Keep each extension once for the resolved name.
            if !named_extensions
                .iter()
                .any(|named_extension| named_extension.extended_name == extended_name)
            {
                named_extensions.push(OpenExtension {
                    extended_name,
                    is_constrained: open_extension.is_constrained || extended_type.argument_count > 0,
                    ..open_extension
                });
            }
        }
        if !named_extensions.is_empty() {
            // Bind each extension to its resolved type.
            outside_extensions.set_extended_types(open_extension.type_id, named_extensions);
        }
    }
}

/// Lists the aliases that the written name of an extension stands for. The one that settles the name comes first.
fn find_extended_aliases(link_index: &LinkIndex<'_>, open_extension: &OpenExtension) -> Vec<AliasKey> {
    let name_table = &link_index.name_table;
    let written_type = link_index.project_types.get(open_extension.type_id);
    let written_name = written_type.map_or(NO_FACT, |written_type| written_type.name);
    let written_text = name_table.text(written_name);
    let swift_names = &link_index.swift_names;
    let file_id = open_extension.file_id;

    // the name of an alias inside a type stands behind the one of the type, as in `ImageAsset.Image`
    let mut named_aliases = VisibleNames::default();
    if let Some((outer_name, own_name)) = split_outer_name(name_table, written_name) {
        let outer_extension = OpenExtension {
            extended_name: outer_name,
            ..*open_extension
        };
        let outer_types = find_extended_types(link_index, &outer_extension).into_iter();
        let mut nested_aliases =
            outer_types.filter_map(|outer_type| swift_names.nested_aliases.get(&(outer_type, own_name)));
        if let Some(nested_alias) = nested_aliases.next() {
            return vec![*nested_alias];
        }

        // or the name of its module stands there
        let (module_aliases, inner_text) = find_module_type(link_index, link_index.path(file_id), written_text);
        if inner_text.is_empty() {
            named_aliases = module_aliases;
        }
    } else {
        named_aliases = swift_names.find_visible_names(&link_index.declared_names, file_id, written_name, is_type_name);
    }

    // keep each file with an alias once
    let own_name = written_text
        .rsplit('.')
        .next()
        .and_then(|own_text| name_table.find(own_text));
    let every_name = named_aliases.settled_names.iter().chain(&named_aliases.declared_names);
    let mut extended_aliases: Vec<AliasKey> = Vec::new();
    // Resolve aliases visible in this file before considering other extensions.
    for named_alias in every_name.filter(|named_alias| named_alias.kind == DeclaredKind::TypeAlias) {
        let alias_key = (named_alias.file_id, own_name.unwrap_or(NO_FACT));
        if !extended_aliases.contains(&alias_key) {
            extended_aliases.push(alias_key);
        }
    }
    extended_aliases
}

/// Keeps the file of each alias that a file declares inside a type.
pub fn add_nested_aliases(link_index: &mut LinkIndex<'_>, file_id: FileId, file_facts: &FileFacts) {
    let mut nested_aliases: Vec<((u32, FactId), (FileId, FactId))> = Vec::new();
    {
        let mut file_scope = FileScope::new(link_index, file_id, file_facts).without_aliases();

        // keep each alias whose name leads through a type
        for type_alias in &file_facts.type_aliases {
            if let Some((outer_name, own_name)) = split_outer_name(&link_index.name_table, type_alias.name)
                && let Some(outer_type) = file_scope.type_of_name(outer_name).base_type.to_project()
            {
                nested_aliases.push(((outer_type, own_name), (file_id, type_alias.name)));
            }
        }
    }

    // find each alias by its type from now on
    link_index.swift_names.nested_aliases.extend(nested_aliases);
}

impl FileScope<'_, '_> {
    /// Returns a property whose type is the one of the member that its first value reads. The members of every type
    /// have to be known before the type is.
    pub(crate) fn find_open_property(
        &mut self,
        owner_id: u32,
        type_member: &TypeMember,
        written_type: FactId,
    ) -> Option<OpenProperty> {
        let path_name = self.file_facts.to_written_name(written_type);
        let path_text = self
            .link_index
            .name_table
            .text(path_name)
            .strip_prefix(VALUE_PATH_MARK)?;

        // the path starts at a type that the file names
        let name_table = &self.link_index.name_table;
        let (type_names, member_count) = split_type_names(path_text);
        let type_name = name_table.find(type_names)?;
        let mut first_type = self.type_of_name(type_name);
        if first_type.base_type.to_project().is_none() {
            // `UserDefaults.standard` is a value of a type outside the repository
            first_type = ValueType::of(self.find_outside_swift_type(type_name));
        }
        if first_type.is_none() {
            return None;
        }
        Some(OpenProperty {
            owner_id,
            name: type_member.name,
            first_type,
            path_name,
            member_count,
        })
    }
}

/// Splits a path into the types at its start and counts the members after them. The names of types start in upper case.
fn split_type_names(path_text: &str) -> (&str, usize) {
    let mut type_bytes = 0;
    let mut member_count = 0;

    // count the names up to the first one that starts in lower case
    for path_name in path_text.split('.') {
        if member_count == 0 && is_type_text(path_name) {
            type_bytes += path_name.len() + usize::from(type_bytes > 0);
        } else {
            member_count += 1;
        }
    }

    // return the bytes of the names of types, and the number of the members behind them
    (path_text.get(..type_bytes).unwrap_or_default(), member_count)
}

/// Gives each open property the type of the member that its first value reads.
pub fn settle_properties(link_index: &mut LinkIndex<'_>) {
    let mut open_properties = std::mem::take(&mut link_index.swift_names.open_properties);
    for _ in 0..MAXIMUM_PROPERTY_ROUNDS {
        let open_count = open_properties.len();
        let mut found_types: Vec<(u32, FactId, ValueType)> = Vec::new();

        // take out the properties whose type is known now
        open_properties.retain(|open_property| {
            let value_type = find_path_type(link_index, open_property);
            if !value_type.is_none() {
                found_types.push((open_property.owner_id, open_property.name, value_type));
            }
            value_type.is_none()
        });

        // give them their types for the next round
        for (owner_id, property_name, value_type) in found_types {
            link_index
                .project_types
                .set_member_type(owner_id, property_name, value_type);
        }

        // stop once a round finds nothing new
        if open_properties.is_empty() || open_properties.len() == open_count {
            return;
        }
    }
}

/// Follows the members of a path from its first type.
fn find_path_type(link_index: &LinkIndex<'_>, open_property: &OpenProperty) -> ValueType {
    let path_text = link_index.name_table.text(open_property.path_name);
    let mut member_names: Vec<&str> = path_text.rsplit('.').take(open_property.member_count).collect();
    member_names.reverse();

    // start at the type that the path begins with
    let mut value_type = ValueType {
        is_type_name: true,
        ..open_property.first_type
    };
    for member_name in member_names {
        let member_name = link_index.name_table.find(member_name).unwrap_or(NO_FACT);
        let project_types = &link_index.project_types;

        // the rule file says which members of a type outside the repository return a value of it
        if value_type.base_type.to_project().is_none() {
            let value_lists = &link_index.linked_rules.swift_value_lists;
            value_type = value_lists.find_result(value_type, member_name, ValueType::NONE);
            continue;
        }

        // look for the member in the type and in everything that it inherits
        let owner_types = value_type
            .base_type
            .to_project()
            .map(|type_id| project_types.list_lineage(type_id));
        let mut named_members = owner_types
            .iter()
            .flatten()
            .flat_map(|owner_type| project_types.list_members(*owner_type, member_name));

        // go on with the type of the first one
        value_type = named_members
            .next()
            .map_or(ValueType::NONE, |type_member| type_member.value_type);
    }

    // the value of a path is never the name of a type
    if value_type.base_type == TypeRef::NONE && value_type.argument_type.is_none() {
        ValueType::NONE
    } else {
        ValueType {
            is_type_name: false,
            ..value_type
        }
    }
}
