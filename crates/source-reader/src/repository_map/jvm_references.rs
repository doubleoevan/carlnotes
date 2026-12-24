//! Links each Java and Kotlin file of a read to the other selected files once every file is read.
//!
//! The link also lists the candidates of the Performance and Security checks, the lines that register a route and the
//! uses of packages outside the selection. All of them need the types of other files.

use std::panic::{self, AssertUnwindSafe};

use crate::file_reading::FileReading;
use crate::import_resolver::jvm_builds::JvmBuilds;
use crate::jvm_syntax::declarations::{add_aliased_types, add_declarations};
use crate::jvm_syntax::file_links::{FileLinks, link_file};
use crate::jvm_syntax::file_scope::FileScope;
use crate::jvm_syntax::link_index::LinkIndex;
use crate::jvm_syntax::linked_rules::LinkedRules;
use crate::jvm_syntax::package_uses::list_package_uses;
use crate::jvm_syntax::packed_facts::{FactScope, unpack_facts};
use crate::jvm_syntax::performance_checks::list_performance_candidates;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::jvm_syntax::security_checks::list_security_candidates;
use crate::jvm_syntax::selected_files::SelectedFiles;
use crate::jvm_syntax::value_typing::FileTyping;
use crate::name_table::NameTable;
use crate::read_result::{PackageEcosystem, SourceCall};
use crate::repository_map::linked_results::{add_candidates, add_edges, add_package_uses, list_linked_readings};
use crate::shared_text::{SharedText, TextPool};

/// Holds what the link needs beside the files' own facts.
pub struct JvmLinkInput<'read> {
    /// Lists every selected path of the read request. A read can hold only some of them.
    pub request_paths: &'read [String],
    /// Holds each name of the read's Java and Kotlin files.
    pub name_table: NameTable,
    /// Holds the rule files of the inspection kind.
    pub rule_files: &'read JvmRuleFiles,
    /// Holds the Maven modules and the Gradle projects with what each one depends on.
    pub jvm_builds: &'read JvmBuilds,
    /// Says whether the inspection kind reads the uses of packages.
    pub should_read_packages: bool,
}

/// Adds each Java and Kotlin file's references, calls, candidates and package uses. The readings are in path order.
/// Returns the places of the readings whose link failed, in rising order.
pub fn add_jvm_references(link_input: JvmLinkInput<'_>, file_readings: &mut [Box<FileReading>]) -> Vec<usize> {
    let JvmLinkInput {
        request_paths,
        mut name_table,
        rule_files,
        jvm_builds,
        should_read_packages,
    } = link_input;
    let linked_readings =
        list_linked_readings(request_paths, file_readings, |file_reading| &mut file_reading.jvm_facts);
    if linked_readings.is_empty() {
        return Vec::new();
    }

    // unpack only the declarations of a reading's facts for the index
    let read_declarations = |file_readings: &[Box<FileReading>], reading_place: usize| {
        let packed_facts = file_readings
            .get(reading_place)
            .and_then(|file_reading| file_reading.jvm_facts.as_deref());
        unpack_facts(packed_facts.unwrap_or_default(), FactScope::Declarations)
    };

    // index the files of the read. a file's place in the index follows the path order
    let linked_rules = LinkedRules::new(rule_files, &mut name_table);
    let selected_files = SelectedFiles::new(request_paths.iter().map(String::as_str));
    let mut link_index = LinkIndex::new(name_table, linked_rules, selected_files, jvm_builds);
    for (reading_place, path) in &linked_readings {
        link_index.add_file(path, *reading_place, &read_declarations(file_readings, *reading_place));
    }

    // settle what each type alias names before a declaration uses an alias
    for (file_id, (reading_place, _)) in (0..).zip(&linked_readings) {
        if link_index
            .linked_file(file_id)
            .is_some_and(|linked_file| linked_file.has_type_aliases)
        {
            add_aliased_types(
                &mut link_index,
                file_id,
                &read_declarations(file_readings, *reading_place),
            );
        }
    }

    // add the declarations of each file once every alias is settled
    for (file_id, (reading_place, _)) in (0..).zip(&linked_readings) {
        add_declarations(
            &mut link_index,
            file_id,
            &read_declarations(file_readings, *reading_place),
        );
    }

    // link one file at a time. the entries of many files name one path or one operation
    let mut text_pool = TextPool::default();
    let mut failed_places = Vec::new();
    for (file_id, (reading_place, _)) in (0..).zip(&linked_readings) {
        // take the file's facts out of its reading, so they are gone before the next file's facts are read
        let Some(file_reading) = file_readings.get_mut(*reading_place) else {
            continue;
        };
        let Some(packed_facts) = file_reading.jvm_facts.take() else {
            continue;
        };

        // unpack all of the file's facts and link the file
        let caught_link = panic::catch_unwind(AssertUnwindSafe(|| {
            let file_facts = unpack_facts(&packed_facts, FactScope::Everything);
            let file_typing = FileTyping::new(FileScope::new(&link_index, file_id, &file_facts));
            link_reading(file_typing, should_read_packages, file_reading, &mut text_pool);
        }));

        // count a panic as a failure of that file alone
        if caught_link.is_err() {
            failed_places.push(*reading_place);
        }
    }
    failed_places
}

/// Links the edges of one file first, then the candidates and the package uses that read what the edges resolved.
fn link_reading(
    mut file_typing: FileTyping<'_, '_>,
    should_read_packages: bool,
    file_reading: &mut FileReading,
    text_pool: &mut TextPool,
) {
    // link the file's edges
    let link_index = file_typing.link_index();
    let file_links = link_file(&mut file_typing);

    // list the candidates of the Performance checks and of the Security checks that the inspection kind runs
    let mut found_candidates = Vec::new();
    if let Some(performance_lists) = &link_index.linked_rules.performance_lists {
        found_candidates = list_performance_candidates(&mut file_typing, performance_lists);
    }
    found_candidates.extend(list_security_candidates(
        &mut file_typing,
        &link_index.linked_rules.security_checks,
    ));

    // list the uses of packages if the inspection kind reads them
    let package_uses = if should_read_packages {
        list_package_uses(&mut file_typing)
    } else {
        Vec::new()
    };

    // name the file's language for the observations of the candidates
    let language_name = if file_typing.file_facts().is_kotlin() {
        "Kotlin"
    } else {
        "Java"
    };

    // write what the link found into the file's reading
    add_links(file_reading, link_index, &file_links, text_pool);
    add_candidates(file_reading, language_name, &found_candidates, text_pool);
    add_package_uses(
        file_reading,
        PackageEcosystem::Maven,
        &link_index.name_table,
        &package_uses,
    );
}

/// Writes a file's edges into its map entry.
fn add_links(
    file_reading: &mut FileReading,
    link_index: &LinkIndex<'_>,
    file_links: &FileLinks<'_>,
    text_pool: &mut TextPool,
) {
    // write the references, the unresolved imports and the route lines
    let source_file = &mut file_reading.source_file;
    add_edges(
        source_file,
        &file_links.referenced_paths,
        &file_links.unresolved_names,
        &file_links.route_lines,
        text_pool,
    );

    // allocate the calls once. a list that grows keeps room for calls that never come
    let mut source_calls = Vec::with_capacity(file_links.linked_calls.len());
    source_calls.extend(file_links.linked_calls.iter().filter_map(|linked_call| {
        Some(SourceCall {
            name: link_index.name_table.shared_text(linked_call.name)?,
            path: text_pool.to_shared_text(link_index.path(linked_call.file_id)),
            line: linked_call.line as usize,
        })
    }));
    source_file.calls = source_calls;

    // name each package once, in the order of the names
    let mut resolved_packages: Vec<SharedText> = file_links
        .resolved_packages
        .iter()
        .filter_map(|package_name| link_index.name_table.shared_text(*package_name))
        .collect();

    // list each package once
    resolved_packages.sort_unstable();
    resolved_packages.dedup();
    source_file.resolved_packages = resolved_packages;
}
