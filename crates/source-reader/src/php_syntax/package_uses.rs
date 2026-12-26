//! Lists the uses of classes and functions from packages outside the selection in one PHP file.
//!
//! A use is a call on an object of such a class or on the class itself, a construction of the class, or a call of a
//! function with a namespace. PHP's own names are no package use.

use std::collections::HashMap;

use crate::name_table::FactId;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::repository_map::linked_results::PackageUse;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation, count_line_operations};
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the package uses of one file in the order of their lines.
pub fn list_package_uses<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
) -> Vec<PackageUse<'link>> {
    let operation_counts = count_line_operations(used_operations);

    // find the name that the code writes for an imported class or function
    let link_index = file_typing.link_index;
    let import_facts = file_typing.file_facts.imports.iter();
    let local_names: HashMap<FactId, FactId> = import_facts
        .map(|import_fact| (import_fact.full_name, import_fact.local_name))
        .collect();

    // name each use by the full name, the written name and the called member
    let to_package_use = |used_operation: &UsedOperation| {
        let used_name = find_outside_name(file_typing, used_operation)?;
        let imported_name = link_index.name_table.text(used_name);
        if is_platform_name(link_index, imported_name) {
            return None;
        }

        // write the own name of a class or a function with no import
        let own_name = link_index.own_name(used_name);
        let local_name = local_names.get(&used_name);
        let operation_line = used_operation.operation_fact.line;
        Some(PackageUse {
            imported_name: imported_name.into(),
            bound_name: local_name.map_or(own_name, |local_name| link_index.name_table.text(*local_name)),
            api_name: match used_operation.operation_kind {
                OperationKind::Method | OperationKind::Property => {
                    link_index.name_table.text(used_operation.operation_name).into()
                }
                OperationKind::Function | OperationKind::Creation => own_name.into(),
            },
            line: operation_line,
            calls_on_line: operation_counts.get(&operation_line).copied().unwrap_or(1),
        })
    };

    // sort the uses by line, because they follow the order of their values and the map lists the first uses of the code
    let mut package_uses: Vec<PackageUse<'link>> = used_operations.iter().filter_map(to_package_use).collect();
    package_uses.sort_by_key(|package_use| package_use.line);
    package_uses
}

/// Finds the full name of the class or the function that a use reaches outside the selection.
fn find_outside_name(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> Option<FactId> {
    let link_index = file_typing.link_index;
    if used_operation.operation_kind == OperationKind::Function {
        // leave out a function with no namespace, which no package's metadata names
        let has_namespace = link_index
            .name_table
            .text(used_operation.operation_name)
            .contains(NAME_SEPARATOR);
        let own_functions =
            link_index.list_functions(file_typing.linked_file.project_id, used_operation.operation_name);
        return (has_namespace && own_functions.is_empty()).then_some(used_operation.operation_name);
    }

    // take the class of the object otherwise
    used_operation.find_outside_class(link_index)
}

/// Says whether PHP declares a class or a function itself.
fn is_platform_name(link_index: &LinkIndex<'_>, full_name: &str) -> bool {
    let linked_rules = &link_index.linked_rules;
    match full_name.split_once(NAME_SEPARATOR) {
        Some((name_namespace, _)) => linked_rules
            .platform_namespaces
            .contains(&link_index.find_name_key(name_namespace)),
        None => linked_rules
            .platform_classes
            .contains(&link_index.find_name_key(full_name)),
    }
}
