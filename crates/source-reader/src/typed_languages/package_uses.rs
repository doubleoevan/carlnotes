//! Lists the uses of classes and functions from packages outside the selection in one Java or Kotlin file.
//!
//! A use is a call on a value of such a class, a read of its member, a construction of the class or a call of an
//! imported Kotlin function. A name of the platform is no package use.

use std::collections::HashMap;

use crate::repository_map::linked_results::PackageUse;
use crate::typed_languages::check_candidates::to_own_name;
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT, OperationFact, OperationKind};
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

/// Lists the package uses of one file in the order of its uses.
pub fn list_package_uses<'link>(file_typing: &mut FileTyping<'link, '_>) -> Vec<PackageUse<'link>> {
    let file_facts = file_typing.file_facts();
    let file_calls = FileCalls {
        counts_by_line: count_calls(file_facts, |operation_fact| operation_fact.line),
        counts_by_name: count_calls(file_facts, |operation_fact| operation_fact.name),
    };
    (0..file_facts.operations.len())
        .filter_map(|operation_index| to_package_use(file_typing, operation_index, &file_calls))
        .collect()
}

/// Counts the calls and the constructions of a file.
struct FileCalls {
    /// Counts the ones with their name on each line.
    counts_by_line: HashMap<u32, usize>,
    /// Counts the ones of each name.
    counts_by_name: HashMap<FactId, usize>,
}

/// Counts the calls and the constructions of a file by a property such as the line of their name.
pub(crate) fn count_calls(file_facts: &FileFacts, to_property: impl Fn(&OperationFact) -> u32) -> HashMap<u32, usize> {
    // ponytail: a call of one of the file's own functions is no kept use, so a line that holds one counts one call
    // too few. count such calls in the fact builder if a reader of `callsOnLine` needs the exact number
    let mut call_counts: HashMap<u32, usize> = HashMap::new();
    let file_operations = file_facts.operations.iter();

    // a read or a write of a member calls nothing
    for operation_fact in file_operations
        .filter(|operation_fact| !matches!(operation_fact.kind, OperationKind::Read | OperationKind::Write))
    {
        *call_counts.entry(to_property(operation_fact)).or_default() += 1;
    }
    call_counts
}

/// Reads one use as a use of a class or a function that a package outside the selection declares. Returns nothing
/// for any other use.
fn to_package_use<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    operation_index: usize,
    file_calls: &FileCalls,
) -> Option<PackageUse<'link>> {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    let name_table = &link_index.name_table;
    let operation_fact = file_facts.operations.get(operation_index)?;

    // find the class that the use constructs, or the class of the value that the use calls or reads
    let operation_resolution = file_typing.resolve_operation(operation_index);
    let used_class = if operation_resolution.is_construction {
        operation_resolution.value_type.base_type.to_outside()
    } else {
        operation_resolution.receiver_type.base_type.to_outside()
    };

    // a class of the platform is no package use, and a call on one can still name an imported function. the import's
    // one call is a use of the function. among several calls one can be a member's or a function of Kotlin's own
    let used_class =
        used_class.filter(|class_name| !link_index.linked_rules.is_platform_name(name_table.text(*class_name)));
    let is_only_call = file_calls.counts_by_name.get(&operation_fact.name) == Some(&1);
    let used_function = if operation_fact.kind == OperationKind::Call && is_only_call {
        find_extension(file_typing, &operation_resolution, operation_fact.name)
    } else {
        operation_resolution.outside_function
    };

    // name the class with what the use reaches in it, or else the imported function
    let (imported_name, written_name, api_name) = match (used_class, used_function) {
        (Some(class_name), _) if operation_resolution.is_construction => (
            class_name,
            file_typing.file_scope.bound_name(class_name),
            to_own_name(name_table.text(class_name)),
        ),
        (Some(class_name), _) => (
            class_name,
            file_typing.file_scope.bound_name(class_name),
            name_table.text(operation_fact.name),
        ),
        (None, NO_FACT) => return None,
        (None, function_name) => (
            function_name,
            operation_fact.name,
            to_own_name(name_table.text(function_name)),
        ),
    };

    // pass over a name of the platform
    let imported_text = name_table.text(imported_name);
    if imported_text.is_empty() || link_index.linked_rules.is_platform_name(imported_text) {
        return None;
    }

    // a class that the file never names is bound to its own name
    let bound_name = match written_name {
        NO_FACT => to_own_name(imported_text),
        written_name => name_table.text(written_name),
    };
    Some(PackageUse {
        imported_name: imported_text.into(),
        bound_name,
        api_name: api_name.into(),
        line: operation_fact.line,
        calls_on_line: file_calls
            .counts_by_line
            .get(&operation_fact.line)
            .copied()
            .unwrap_or(1),
    })
}

/// Finds the imported Kotlin function outside the selection that a call on a value names. Finds none if the files of
/// the read declare what the call reaches.
fn find_extension(
    file_typing: &mut FileTyping<'_, '_>,
    operation_resolution: &OperationResolution,
    call_name: FactId,
) -> FactId {
    let is_declared_here = operation_resolution.found_member.is_some() || operation_resolution.call_file != NO_FACT;
    if is_declared_here {
        NO_FACT
    } else {
        file_typing.file_scope.resolve_callable(call_name).outside_name
    }
}
