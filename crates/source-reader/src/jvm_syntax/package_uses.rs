//! Lists the uses of classes and functions from packages outside the selection in one Java or Kotlin file.
//!
//! A use is a call on a value of such a class, a read of its member, a construction of the class or a call of an
//! imported Kotlin function. A name of the platform is no package use.

use std::collections::HashMap;

use crate::jvm_syntax::check_candidates::to_own_name;
use crate::jvm_syntax::facts::{FactId, JvmFileFacts, JvmUse, JvmUseKind, NO_FACT};
use crate::jvm_syntax::value_typing::{FileTyping, UseResolution};

/// Holds one use of a class or a function from a package outside the selection.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PackageUse<'link> {
    /// Names the class or the function in full, as an import writes it.
    pub imported_name: &'link str,
    /// Holds the name that the file's code writes for the class or the function.
    pub bound_name: &'link str,
    /// Names the member that the use calls or reads, or the class that the use constructs.
    pub api_name: &'link str,
    /// Holds the line of the called or read name.
    pub line: u32,
    /// Counts the calls and constructions with their name on the line.
    pub calls_on_line: usize,
}

/// Lists the package uses of one file in the order of its uses.
pub fn list_package_uses<'link>(file_typing: &mut FileTyping<'link, '_>) -> Vec<PackageUse<'link>> {
    let file_facts = file_typing.file_facts();
    let file_calls = FileCalls {
        counts_by_line: count_calls(file_facts, |jvm_use| jvm_use.line),
        counts_by_name: count_calls(file_facts, |jvm_use| jvm_use.name),
    };
    (0..file_facts.uses.len())
        .filter_map(|use_place| to_package_use(file_typing, use_place, &file_calls))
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
fn count_calls(file_facts: &JvmFileFacts, to_property: impl Fn(&JvmUse) -> u32) -> HashMap<u32, usize> {
    // ponytail: a call of one of the file's own functions is no kept use, so a line that holds one counts one call
    // too few. count such calls in the fact builder if a reader of `callsOnLine` needs the exact number
    let mut call_counts: HashMap<u32, usize> = HashMap::new();
    let file_uses = file_facts.uses.iter();
    for jvm_use in file_uses.filter(|jvm_use| jvm_use.kind != JvmUseKind::Read) {
        *call_counts.entry(to_property(jvm_use)).or_default() += 1;
    }
    call_counts
}

/// Reads one use as a use of a class or a function that a package outside the selection declares. Returns nothing
/// for any other use.
fn to_package_use<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    use_place: usize,
    file_calls: &FileCalls,
) -> Option<PackageUse<'link>> {
    let (link_index, file_facts) = (file_typing.link_index(), file_typing.file_facts());
    let name_table = &link_index.name_table;
    let jvm_use = file_facts.uses.get(use_place)?;

    // find the class that the use constructs, or the class of the value that the use calls or reads
    let use_resolution = file_typing.resolve_use(use_place);
    let used_class = if use_resolution.is_construction {
        use_resolution.value_type.base_type.to_outside()
    } else {
        use_resolution.receiver_type.base_type.to_outside()
    };

    // a class of the platform is no package use, and a call on one can still name an imported function. the import's
    // one call is a use of the function. among several calls one can be a member's or a function of Kotlin's own
    let used_class =
        used_class.filter(|class_name| !link_index.linked_rules.is_platform_name(name_table.text(*class_name)));
    let is_only_call = file_calls.counts_by_name.get(&jvm_use.name) == Some(&1);
    let used_function = if jvm_use.kind == JvmUseKind::Call && is_only_call {
        find_extension(file_typing, &use_resolution, jvm_use.name)
    } else {
        use_resolution.outside_function
    };

    // name the class with what the use reaches in it, or else the imported function
    let (imported_name, written_name, api_name) = match (used_class, used_function) {
        (Some(class_name), _) if use_resolution.is_construction => (
            class_name,
            file_typing.file_scope.bound_name(class_name),
            to_own_name(name_table.text(class_name)),
        ),
        (Some(class_name), _) => (
            class_name,
            file_typing.file_scope.bound_name(class_name),
            name_table.text(jvm_use.name),
        ),
        (None, NO_FACT) => return None,
        (None, function_name) => (function_name, jvm_use.name, to_own_name(name_table.text(function_name))),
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
        imported_name: imported_text,
        bound_name,
        api_name,
        line: jvm_use.line,
        calls_on_line: file_calls.counts_by_line.get(&jvm_use.line).copied().unwrap_or(1),
    })
}

/// Finds the imported Kotlin function outside the selection that a call on a value names. Finds none if the files of
/// the read declare what the call reaches.
fn find_extension(file_typing: &mut FileTyping<'_, '_>, use_resolution: &UseResolution, call_name: FactId) -> FactId {
    let is_declared_here = use_resolution.found_member.is_some() || use_resolution.call_file != NO_FACT;
    if is_declared_here {
        NO_FACT
    } else {
        file_typing.file_scope.resolve_callable(call_name).outside_name
    }
}
