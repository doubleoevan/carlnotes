//! Links the files of one language with few written types to each other once every file is read. A file that gets rows
//! from other files is checked last, such as a template or a serializer.

use std::panic::{self, AssertUnwindSafe};
use std::rc::Rc;

use crate::file_reading::LinkGroup;
use crate::import_resolver::linked_projects::LinkedProjects;
use crate::language::{LanguageSupport, to_file_language};
use crate::name_table::NameTable;
use crate::packed_readings::PackedReadings;
use crate::repository_map::file_linker::{FileLinker, LinkScope};
use crate::repository_map::linked_results::list_linked_readings;
use crate::repository_map::linking_threads::{WaitingFiles, link_files};
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::linked_language::LinkedLanguage;
use crate::untyped_languages::linked_rules::LinkedRules;
use crate::untyped_languages::packed_facts::{FactScope, unpack_file_facts};
use crate::untyped_languages::resolved_values::resolve_values;
use crate::untyped_languages::rule_files::RuleFiles;

/// Holds what the link needs beside the files' own facts.
pub struct UntypedLinkInput<'read> {
    /// Lists every selected path of the read request. A read can hold only some of them.
    pub request_paths: &'read [String],
    /// Holds each name of the language's files.
    pub name_table: NameTable,
    /// Holds the rule files of the inspection kind.
    pub rule_files: &'read RuleFiles,
    /// Holds the projects of the language.
    pub linked_projects: &'read LinkedProjects,
    /// Holds the rules that differ between the languages.
    pub linked_language: Rc<dyn LinkedLanguage + 'read>,
    /// Says which readings hold the facts of the language's files.
    pub link_group: LinkGroup,
    /// Says whether the inspection kind reads the uses of packages.
    pub should_read_packages: bool,
    /// Limits the threads that link the files.
    pub thread_count: usize,
}

/// Adds each file's references, calls and candidates. The readings are in path order. Returns the indexes of the
/// readings whose link failed.
pub fn add_untyped_references(link_input: UntypedLinkInput<'_>, packed_readings: &mut PackedReadings) -> Vec<usize> {
    let UntypedLinkInput {
        request_paths,
        mut name_table,
        rule_files,
        linked_projects,
        linked_language,
        link_group,
        should_read_packages,
        thread_count,
    } = link_input;

    // stop if the read has no file of the language
    let language_data = linked_language.language_data();
    let PackedReadings {
        reading_list,
        shared_texts,
    } = packed_readings;
    let linked_readings = list_linked_readings(request_paths, reading_list, link_group);
    if linked_readings.is_empty() {
        return Vec::new();
    }

    // take the packed facts out of the readings
    let mut packed_files: Vec<Option<Box<[u8]>>> = linked_readings
        .iter()
        .map(|(reading_index, _)| {
            let link_facts = reading_list[*reading_index].link_facts.take();
            link_facts.map(|link_facts| link_facts.packed_facts)
        })
        .collect();

    // unpack only the declarations of a file for the index
    let read_declarations = |file_id: FileId| {
        let packed_facts = packed_files
            .get(file_id as usize)
            .and_then(|packed_facts| packed_facts.as_deref());
        unpack_file_facts(packed_facts.unwrap_or_default(), FactScope::Declarations)
    };

    // add the files of the read to the link index in path order
    let mut selected_paths: Vec<&str> = request_paths.iter().map(String::as_str).collect();
    selected_paths.sort_unstable();
    let linked_rules = LinkedRules::new(rule_files, language_data, &mut name_table);
    let mut link_index = LinkIndex::new(
        name_table,
        linked_rules,
        linked_language,
        linked_projects,
        &selected_paths,
    );
    for (file_id, (_, file_path)) in (0..).zip(&linked_readings) {
        link_index.add_file(file_path, &read_declarations(file_id));
    }

    // resolve the names first, because the values of the declarations read them
    link_index.resolve_declared_names();
    let failed_files = resolve_values(&mut link_index, linked_readings.len(), read_declarations);

    // compare the read with the selection
    let is_source_path =
        |file_path: &str| to_file_language(file_path).support == LanguageSupport::Syntax(language_data.syntax_language);
    let selected_file_count = request_paths
        .iter()
        .filter(|file_path| is_source_path(file_path))
        .count();

    // count the files of the language that the read holds
    let linked_file_count = linked_readings
        .iter()
        .filter(|(_, file_path)| is_source_path(file_path))
        .count();

    // name the readings whose declarations failed
    let failed_readings = failed_files
        .iter()
        .filter_map(|file_id| linked_readings.get(*file_id as usize));
    let mut failed_indexes: Vec<usize> = failed_readings.map(|(reading_index, _)| *reading_index).collect();

    // link the files on several threads
    let link_scope = LinkScope {
        has_every_file: linked_file_count >= selected_file_count,
        should_read_packages,
    };
    let mut file_linker = FileLinker::new(&link_index, link_scope);
    let waiting_files = WaitingFiles::new(&mut packed_files, &linked_readings, reading_list, shared_texts);
    failed_indexes.extend(link_files(&mut file_linker, waiting_files, thread_count));

    // check each file with the rows that it gets. the file can pass rows on to other files
    while let Some(row_check) = file_linker.next_row_check() {
        let Some((reading_index, _)) = linked_readings.get(row_check.file_id as usize) else {
            continue;
        };

        // leave out a file that fails here, like one that fails above
        let caught_check = panic::catch_unwind(AssertUnwindSafe(|| {
            reading_list[*reading_index].change_reading(shared_texts, |file_reading| {
                file_linker.check_with_rows(row_check, file_reading);
            });
        }));

        // go on with the other files after a failure
        if caught_check.is_err() {
            failed_indexes.push(*reading_index);
        }
    }

    // add the candidates that need other files. every file is linked now
    for (file_id, found_candidates) in file_linker.list_late_candidates() {
        if let Some((reading_index, _)) = linked_readings.get(file_id as usize) {
            // open the reading once for all of its candidates
            reading_list[*reading_index].change_reading(shared_texts, |file_reading| {
                file_linker.add_file_candidates(file_reading, &found_candidates);
            });
        }
    }
    failed_indexes
}
