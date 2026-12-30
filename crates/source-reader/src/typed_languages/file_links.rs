//! Lists what one Java, Kotlin or C# file imports, references and calls in the other selected files.
//!
//! Every inspection kind gets the same links. A read that holds only some of the selected files adds the fixed
//! edges that keep a file linked to the declarations that its batch cannot see.

use std::collections::BTreeSet;

use crate::csharp_syntax::csharp_links::add_csharp_name_links;
use crate::jvm_syntax::full_names::to_package_text;
use crate::jvm_syntax::selected_files::MAXIMUM_FOLDER_FILES;
use crate::repository_map::file_imports::{MAXIMUM_CALLS, MISSING_TYPE_REASON};
use crate::repository_path::to_folder;
use crate::swift_syntax::swift_links::add_swift_name_links;
use crate::typed_languages::declared_names::{DeclaredName, FileId, MAXIMUM_CANDIDATE_FILES, list_declaring_files};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{AnnotationFact, FactId, NO_FACT};
use crate::typed_languages::file_scope::ResolutionKind;
use crate::typed_languages::value_typing::FileTyping;

/// Holds one call to a symbol that another file of the read declares.
#[derive(Clone, Copy, Debug)]
pub struct LinkedCall {
    /// Names the called symbol.
    pub name: FactId,
    /// Marks the file that the map records the call under.
    pub file_id: FileId,
    /// Holds the call's line.
    pub line: u32,
}

/// Holds what one file imports, references and calls.
#[derive(Debug, Default)]
pub struct FileLinks<'paths> {
    /// Lists the other selected files that the file references, in path order.
    pub referenced_paths: BTreeSet<&'paths str>,
    /// Lists the imports of a selected package that no selected file declares, each with its reason.
    pub unresolved_names: BTreeSet<String>,
    /// Lists the imported names that belong to a package outside the selection.
    pub resolved_packages: Vec<FactId>,
    /// Lists the calls in source order.
    pub linked_calls: Vec<LinkedCall>,
    /// Lists the lines that register a route.
    pub route_lines: Vec<u32>,
}

/// Lists the links of one file. The file's typing keeps what each operation resolves to for the checks that follow.
pub fn link_file<'paths>(file_typing: &mut FileTyping<'_, 'paths>) -> FileLinks<'paths> {
    // add what a C# file's names and operations lead to. it has no import of a single type, and its walk has listed the
    // lines that register a route
    let mut file_links = FileLinks::default();
    if file_typing.file_facts().is_csharp() {
        add_csharp_name_links(file_typing, &mut file_links);
        add_use_links(file_typing, &mut file_links);
    } else if file_typing.file_facts().is_swift() {
        add_swift_name_links(file_typing, &mut file_links);
        add_use_links(file_typing, &mut file_links);
    } else {
        // add what the imports, names, operations and folder of any other file lead to
        add_import_links(file_typing, &mut file_links);
        add_name_links(file_typing, &mut file_links);
        add_use_links(file_typing, &mut file_links);
        add_route_lines(file_typing, &mut file_links);
        add_folder_links(file_typing, &mut file_links);
    }

    // reference each candidate file of a name that several files declare. a later check adds no reference
    for candidate_file in std::mem::take(&mut file_typing.candidate_files) {
        file_links
            .referenced_paths
            .insert(file_typing.link_index().path(candidate_file));
    }

    // leave out the file itself and a file that has no path
    file_links.referenced_paths.remove(file_typing.file_scope.path());
    file_links.referenced_paths.remove("");
    file_links
}

/// Adds the file, the package outside the selection or the missing type that each import leads to.
fn add_import_links<'paths>(file_typing: &mut FileTyping<'_, 'paths>, file_links: &mut FileLinks<'paths>) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    for (import_index, import_fact) in file_facts.imports.iter().enumerate() {
        let import_text = link_index.name_table.text(import_fact.name);
        let last_name = import_text.rsplit('.').next().unwrap_or(import_text);

        // a wildcard of a package adds no edge by itself. only the names that the file uses through it do
        if import_fact.is_wildcard && !starts_with_uppercase(last_name) {
            if file_typing.file_scope.is_selected_package(import_text) {
                add_package_links(file_typing, import_text, file_links);
            } else if !link_index.linked_rules.is_platform_name(import_text) {
                file_links.resolved_packages.push(import_fact.name);
            }
            continue;
        }

        // reference the files that declare the imported name
        let import_resolution = file_typing.file_scope.resolve_import(import_index).clone();
        add_declared_files(file_typing, &import_resolution.declared_names, file_links);
        let outside_paths = import_resolution.outside_paths.iter().take(MAXIMUM_CANDIDATE_FILES);
        file_links.referenced_paths.extend(outside_paths);

        // keep the name of an import from a package outside the selection
        if import_resolution.kind == ResolutionKind::Outside {
            file_links.resolved_packages.push(import_fact.name);
        }

        // a file outside the read can still declare a missing name. the type is missing only if none can
        let is_missing = import_resolution.kind == ResolutionKind::Missing;
        if is_missing && !add_package_links(file_typing, to_package_text(import_text), file_links) {
            let missing_import = format!("{import_text}{MISSING_TYPE_REASON}");
            file_links.unresolved_names.insert(missing_import);
        }
    }
}

/// References the selected Kotlin files of a package's folders that the read does not hold. A Kotlin file declares
/// names that its own name does not show. Returns whether the package has such a file.
fn add_package_links<'paths>(
    file_typing: &FileTyping<'_, 'paths>,
    package_text: &str,
    file_links: &mut FileLinks<'paths>,
) -> bool {
    let link_index = file_typing.link_index();
    if link_index.is_whole_read() {
        return false;
    }

    // list the Kotlin files of the package's folders that the read does not hold
    let unread_files: Vec<&str> = link_index
        .selected_files
        .list_package_folders(package_text)
        .flat_map(|package_folder| link_index.selected_files.list_kotlin_files(package_folder))
        .filter(|path| link_index.find_file(path).is_none())
        .take(MAXIMUM_CANDIDATE_FILES)
        .collect();

    // reference the files and say whether the package has one
    file_links.referenced_paths.extend(&unread_files);
    !unread_files.is_empty()
}

/// References the files of a name's declarations, at most the limit of one name.
fn add_declared_files<'paths>(
    file_typing: &FileTyping<'_, 'paths>,
    declared_names: &[DeclaredName],
    file_links: &mut FileLinks<'paths>,
) {
    let link_index = file_typing.link_index();
    let declaring_files = list_declaring_files(declared_names);
    let declaring_paths = declaring_files.into_iter().map(|file_id| link_index.path(file_id));
    file_links.referenced_paths.extend(declaring_paths);
}

/// Adds the files of the type names and of the Kotlin top-level names that the file writes with no receiver.
fn add_name_links<'paths>(file_typing: &mut FileTyping<'_, 'paths>, file_links: &mut FileLinks<'paths>) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    for type_use in &file_facts.type_uses {
        // reference the files of the read that declare the type, then the files outside the read that can
        let resolved_type = file_typing.file_scope.resolve_type(type_use.name);
        let declaring_paths = resolved_type.file_ids.iter().map(|file_id| link_index.path(*file_id));
        file_links.referenced_paths.extend(declaring_paths);
        let outside_paths = resolved_type.outside_paths.iter().take(MAXIMUM_CANDIDATE_FILES);
        file_links.referenced_paths.extend(outside_paths);
    }

    // a Kotlin file reads a top-level property of its package or of an import by the bare name
    for value_use in &file_facts.value_uses {
        let resolved_callable = file_typing.file_scope.resolve_callable(value_use.name).clone();
        add_declared_files(file_typing, &resolved_callable.declared_names, file_links);
    }
}

/// Adds the calls that another file of the read declares, and the files of the types that the operations go through.
fn add_use_links<'paths>(file_typing: &mut FileTyping<'_, 'paths>, file_links: &mut FileLinks<'paths>) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    let own_file = file_typing.file_scope.file_id;
    for (operation_index, operation_fact) in file_facts.operations.iter().enumerate() {
        let operation_resolution = file_typing.resolve_operation(operation_index);

        // reference the file of the receiver's type and of the type that declares the member
        let receiver_type = operation_resolution.receiver_type.base_type.to_project();
        let member_type = operation_resolution
            .found_member
            .map(|found_member| found_member.owner_id);
        for type_id in [receiver_type, member_type].into_iter().flatten() {
            file_links.referenced_paths.insert(link_index.type_path(type_id));
        }

        // Keep an uncertain Swift use separate from a proved call. Revisit matching declarations on edits.
        if file_facts.is_swift()
            && operation_resolution.call_file == NO_FACT
            && link_index.swift_names.declared_members.contains(&operation_fact.name)
            && file_links.unresolved_names.len() < MAXIMUM_CALLS
        {
            let name = link_index.name_table.text(operation_fact.name);
            file_links.unresolved_names.insert(format!("Swift dispatch: {name}"));
        }
        // record the call only if its declaration was found in another file
        if operation_resolution.call_file == NO_FACT || operation_resolution.call_file == own_file {
            continue;
        }
        file_links
            .referenced_paths
            .insert(link_index.path(operation_resolution.call_file));
        if file_links.linked_calls.len() < MAXIMUM_CALLS {
            file_links.linked_calls.push(LinkedCall {
                name: operation_resolution.call_name,
                file_id: operation_resolution.call_file,
                line: operation_fact.line,
            });
        }
    }
}

/// Adds the lines that register a route. A listed annotation or a bare call of a listed Kotlin function registers
/// one.
fn add_route_lines(file_typing: &mut FileTyping<'_, '_>, file_links: &mut FileLinks<'_>) {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());

    // list the annotations of the types and the functions
    let type_annotations = file_facts.types.iter().flat_map(|type_fact| &type_fact.annotations);
    let function_annotations = file_facts
        .functions
        .iter()
        .flat_map(|function_fact| &function_fact.annotations);

    // add the line of each annotation that registers a route
    let route_types = &link_index.linked_rules.route_annotation_types;
    for annotation_fact in type_annotations.chain(function_annotations) {
        if has_listed_type(file_typing, annotation_fact, |type_name| {
            route_types.contains(&type_name)
        }) {
            file_links.route_lines.push(annotation_fact.line);
        }
    }

    // a Kotlin route function counts only through its import
    if !file_facts.is_kotlin() || link_index.linked_rules.route_functions.is_empty() {
        return;
    }

    // add the line of each bare call of a listed function. a call on a value can be a member of the same name
    for (operation_index, operation_fact) in file_facts.operations.iter().enumerate() {
        let function_name = file_typing.resolve_operation(operation_index).outside_function;
        if link_index.linked_rules.route_functions.contains(&function_name) {
            file_links.route_lines.push(operation_fact.line);
        }
    }
}

/// Says whether an annotation's type is a class outside the selection that a list names.
pub fn has_listed_type(
    file_typing: &mut FileTyping<'_, '_>,
    annotation_fact: &AnnotationFact,
    is_listed: impl Fn(FactId) -> bool,
) -> bool {
    let annotation_type = file_typing.file_scope.type_of_name(annotation_fact.name);
    annotation_type.base_type.to_outside().is_some_and(is_listed)
}

/// References the selected Kotlin files of the file's own folder that the read does not hold. A file uses the
/// declarations of its package with no import, and only a read of the other file shows them.
fn add_folder_links<'paths>(file_typing: &FileTyping<'_, 'paths>, file_links: &mut FileLinks<'paths>) {
    let link_index = file_typing.link_index();
    if link_index.is_whole_read() {
        return;
    }

    // reference the Kotlin files of the folder that the read does not hold, up to the limit
    let unread_files = link_index
        .selected_files
        .list_kotlin_files(to_folder(file_typing.file_scope.path()))
        .filter(|path| link_index.find_file(path).is_none())
        .take(MAXIMUM_FOLDER_FILES);
    file_links.referenced_paths.extend(unread_files);
}
