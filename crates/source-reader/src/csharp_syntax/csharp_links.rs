//! Lists the files that the names of one C# file lead to. A using adds no file by itself. A type that the file uses
//! adds the files that declare the type, and the file of the `global using` or the alias that supplies the name.

use std::collections::BTreeSet;

use crate::csharp_syntax::ATTRIBUTE_ENDING;
use crate::csharp_syntax::project_names::NAMESPACE_NAME;
use crate::repository_map::file_imports::MISSING_TYPE_REASON;
use crate::typed_languages::declared_names::MAXIMUM_CANDIDATE_FILES;
use crate::typed_languages::facts::{FactId, NO_FACT, to_fact_id};
use crate::typed_languages::file_links::FileLinks;
use crate::typed_languages::project_types::MAXIMUM_TYPE_PARTS;
use crate::typed_languages::value_types::TypeRef;
use crate::typed_languages::value_typing::FileTyping;

/// Lists how the namespaces of .NET start.
const PLATFORM_NAMESPACES: [&str; 2] = ["Microsoft.", "System."];

/// Adds the files of the types that a C# file names and the files that share a partial type with it.
pub(crate) fn add_csharp_name_links<'paths>(
    file_typing: &mut FileTyping<'_, 'paths>,
    file_links: &mut FileLinks<'paths>,
) {
    let file_facts = file_typing.file_facts();
    for type_use in &file_facts.type_uses {
        let is_type_found = add_type_files(file_typing, type_use.name, &mut file_links.referenced_paths);
        if !is_type_found && let Some(attribute_name) = find_attribute_class(file_typing, type_use.name) {
            add_type_files(file_typing, attribute_name, &mut file_links.referenced_paths);
        }
    }

    // a capitalized name that code reads as a value is a member of the type around it before it is a type. it is both
    // if the member has that type, as in `Status Status`
    for value_use in &file_facts.value_uses {
        let named_type = file_typing.file_scope.type_of_name(value_use.name).base_type;
        if named_type.to_project().is_some()
            && find_member_type(file_typing, value_use.name).is_none_or(|member_type| member_type == named_type)
        {
            add_type_files(file_typing, value_use.name, &mut file_links.referenced_paths);
        }
    }

    // add the other parts of the file's types and name the types that no file declares
    add_partial_type_files(file_typing, &mut file_links.referenced_paths);
    add_missing_usings(file_typing, file_links);
}

/// References the files that declare a type name and the files whose usings supply it. Returns whether the name leads
/// to a type of the read or to one that a rule lists.
fn add_type_files<'paths>(
    file_typing: &mut FileTyping<'_, 'paths>,
    written_name: FactId,
    referenced_paths: &mut BTreeSet<&'paths str>,
) -> bool {
    let link_index = file_typing.link_index();
    let resolved_type = file_typing.file_scope.resolve_type(written_name);
    let using_files = [resolved_type.using_file, resolved_type.alias_file];
    let every_file = resolved_type.file_ids.iter().copied().chain(using_files);
    referenced_paths.extend(every_file.map(|file_id| link_index.path(file_id)));
    !resolved_type.file_ids.is_empty() || !resolved_type.value_type.is_none()
}

/// Finds the name of an attribute class that leaves out the usual ending, such as `Column` for `[Column]`. The walk
/// lists each attribute with the ending.
fn find_attribute_class(file_typing: &mut FileTyping<'_, '_>, listed_name: FactId) -> Option<FactId> {
    let link_index = file_typing.link_index();
    let name_table = &link_index.name_table;
    let class_name = name_table.find(&without_attribute_ending(name_table.text(listed_name))?)?;
    let class_type = file_typing.file_scope.type_of_name(class_name);
    class_type.base_type.to_project()?;

    // a class with the same name that is no attribute has nothing to do with the brackets
    let outside_ancestors = link_index.project_types.list_outside_ancestors(class_type);
    let mut ancestor_names = outside_ancestors
        .iter()
        .filter_map(|linked_ancestor| linked_ancestor.base_type.to_outside());

    // check whether one of them is an attribute
    let attribute_types = &link_index.linked_rules.value_type_lists.attribute_types;
    ancestor_names
        .any(|ancestor_name| attribute_types.contains(&ancestor_name))
        .then_some(class_name)
}

/// Returns the name of an attribute class without the usual ending, such as ``Column`1`` for ``ColumnAttribute`1``.
fn without_attribute_ending(class_name: &str) -> Option<String> {
    let (name_without_type_count, parameter_count) =
        class_name.split_at(class_name.rfind('`').unwrap_or(class_name.len()));
    Some(format!(
        "{}{parameter_count}",
        name_without_type_count.strip_suffix(ATTRIBUTE_ENDING)?
    ))
}

/// Finds the type of the field or the property of a name that a type of the file declares or inherits.
fn find_member_type(file_typing: &mut FileTyping<'_, '_>, member_name: FactId) -> Option<TypeRef> {
    let project_types = &file_typing.link_index().project_types;
    let types_in_scope = file_typing.file_scope.list_types_in_scope().iter();
    let mut named_members = types_in_scope.flat_map(|type_id| project_types.list_members(*type_id, member_name));
    let named_field = named_members.find(|type_member| !type_member.is_method())?;
    Some(named_field.value_type.base_type)
}

/// References the files that hold another part of a type of the file.
fn add_partial_type_files<'paths>(file_typing: &FileTyping<'_, 'paths>, referenced_paths: &mut BTreeSet<&'paths str>) {
    let link_index = file_typing.link_index();
    for local_type in 0..to_fact_id(file_typing.file_facts().types.len()) {
        let type_id = file_typing.file_scope.to_type_id(local_type);
        let mut type_parts = link_index.project_types.list_type_parts(type_id);

        // only generated code has a type with that many parts. a few of its files are enough
        if type_parts.len() == MAXIMUM_TYPE_PARTS {
            type_parts.truncate(MAXIMUM_CANDIDATE_FILES);
        }
        referenced_paths.extend(type_parts.into_iter().map(|part_id| link_index.type_path(part_id)));
    }
}

/// Lists the types that a `using static` or an alias names, if a file of the read declares their namespace and no file
/// declares the type. A repository adds only single types to the namespaces of .NET, so those are left out.
fn add_missing_usings<'paths>(file_typing: &mut FileTyping<'_, 'paths>, file_links: &mut FileLinks<'paths>) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    let static_types = file_facts
        .imports
        .iter()
        .filter(|import_fact| import_fact.is_static)
        .map(|import_fact| import_fact.name);

    // list the types that an alias names
    let aliased_types = file_facts
        .type_aliases
        .iter()
        .map(|type_alias| file_facts.to_written_name(type_alias.written_type));

    // add the files of each type
    for written_name in static_types.chain(aliased_types) {
        if written_name == NO_FACT || add_type_files(file_typing, written_name, &mut file_links.referenced_paths) {
            continue;
        }

        // find the namespace that the name is in
        let written_text = link_index.name_table.text(written_name);
        let written_namespace = written_text
            .rsplit_once('.')
            .and_then(|(namespace_text, _)| link_index.name_table.find(namespace_text));

        // leave out a type of .NET, the alias of a namespace and a type whose namespace no file declares
        let is_missing = !PLATFORM_NAMESPACES
            .iter()
            .any(|platform_name| written_text.starts_with(platform_name))
            && !link_index.project_names.has_mark(written_name, NAMESPACE_NAME)
            && written_namespace
                .is_some_and(|written_namespace| link_index.declared_names.has_package(written_namespace));

        // name the type that no file declares
        if is_missing {
            let missing_type = format!("{written_text}{MISSING_TYPE_REASON}");
            file_links.unresolved_names.insert(missing_type);
        }
    }
}
