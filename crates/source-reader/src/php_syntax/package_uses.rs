//! Lists the uses of classes and functions from packages outside the selection in one PHP file.
//!
//! A use is a call on an object of such a class or on the class itself, a construction of the class, or a call of a
//! function with a namespace. PHP's own names are no package use.

use std::collections::HashMap;

use crate::name_table::FactId;
use crate::php_syntax::link_index::LinkIndex;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_types::ValueKind;
use crate::php_syntax::value_typing::FileTyping;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::repository_map::linked_results::PackageUse;

/// Lists the package uses of one file in the order of their lines.
pub fn list_package_uses<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
) -> Vec<PackageUse<'link>> {
    // count the calls and the constructions of each line. a Tech Stack read keeps no other operation
    let mut call_counts: HashMap<u32, usize> = HashMap::new();
    for used_operation in used_operations {
        *call_counts.entry(used_operation.php_operation.line).or_default() += 1;
    }

    // find the name that the code writes for an imported class or function
    let link_index = file_typing.link_index;
    let php_imports = file_typing.file_facts.imports.iter();
    let local_names: HashMap<FactId, FactId> = php_imports
        .map(|php_import| (php_import.full_name, php_import.local_name))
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
        let operation_line = used_operation.php_operation.line;
        Some(PackageUse {
            imported_name: imported_name.into(),
            bound_name: local_name.map_or(own_name, |local_name| link_index.name_table.text(*local_name)),
            api_name: match used_operation.operation_kind {
                OperationKind::Method | OperationKind::Property => {
                    link_index.name_table.text(used_operation.operation_name)
                }
                OperationKind::Function | OperationKind::Creation => own_name,
            },
            line: operation_line,
            calls_on_line: call_counts.get(&operation_line).copied().unwrap_or(1),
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

    // keep the class only if it is the object's own. a list and a query name the class of their rows, and a call's
    // result names the class that its chain starts at
    let object_type = used_operation.object_type;
    let query_roles = ClassRoles::QUERY
        .join(ClassRoles::ONE_RELATION)
        .join(ClassRoles::MANY_RELATION);
    let is_own_class = match object_type.kind {
        ValueKind::Object | ValueKind::ClassName | ValueKind::Row => true,
        _ => object_type.is_query() && link_index.class_roles(object_type.class).has(query_roles),
    };
    object_type.class.to_outside().filter(|_| is_own_class)
}

/// Says whether PHP declares a class or a function itself.
fn is_platform_name(link_index: &LinkIndex<'_>, full_name: &str) -> bool {
    let linked_rules = &link_index.linked_rules;
    match full_name.split_once(NAME_SEPARATOR) {
        Some((name_namespace, _)) => linked_rules
            .platform_namespaces
            .contains(&link_index.find_lower_name(name_namespace)),
        None => linked_rules
            .platform_classes
            .contains(&link_index.find_lower_name(full_name)),
    }
}
