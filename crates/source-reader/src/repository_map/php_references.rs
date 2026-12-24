//! Links each PHP file of a read to the other selected files once every file is read. The templates and the API
//! resources are checked last, with the rows that the other files pass to them.

use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::panic::{self, AssertUnwindSafe};

use crate::called_queries::CalledQueries;
use crate::file_reading::FileReading;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::language::{LanguageSupport, SyntaxLanguage, to_file_language};
use crate::linked_checks::FoundCandidate;
use crate::name_table::NameTable;
use crate::php_syntax::declared_names::FileId;
use crate::php_syntax::file_links::{FileLinks, link_file};
use crate::php_syntax::link_index::LinkIndex;
use crate::php_syntax::linked_rules::LinkedRules;
use crate::php_syntax::loaded_relations::ALL_RELATIONS_LOADED;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::package_uses::list_package_uses;
use crate::php_syntax::packed_facts::{FactScope, unpack_php_facts};
use crate::php_syntax::passed_rows::{PassedRow, list_passed_rows};
use crate::php_syntax::performance_checks::list_performance_candidates;
use crate::php_syntax::registered_workers::{RegisteredWorker, list_registered_workers};
use crate::php_syntax::rendered_templates::RenderedTemplate;
use crate::php_syntax::resolved_values::resolve_values;
use crate::php_syntax::rule_files::PhpRuleFiles;
use crate::php_syntax::security_checks::list_security_candidates;
use crate::php_syntax::template_reader::is_template_language;
use crate::php_syntax::used_operations::UsedOperation;
use crate::php_syntax::value_typing::FileTyping;
use crate::read_result::{PackageEcosystem, SourceCall};
use crate::repository_map::linked_results::{add_candidates, add_edges, add_package_uses, list_linked_readings};
use crate::shared_text::TextPool;
use crate::type_ref::TypeRef;

/// Starts the observation of each candidate.
const LANGUAGE_NAME: &str = "PHP";

/// Limits the checks of one template or of one file with API resources. Each check reads the file again.
const MAXIMUM_ROW_CHECKS: usize = 8;

/// Holds what the link needs beside the files' own facts.
pub struct PhpLinkInput<'read> {
    /// Lists every selected path of the read request. A read can hold only some of them.
    pub request_paths: &'read [String],
    /// Holds each name of the read's PHP files.
    pub name_table: NameTable,
    /// Holds the rule files of the inspection kind.
    pub rule_files: &'read PhpRuleFiles,
    /// Holds the autoload rules of each Composer project.
    pub composer_projects: &'read ComposerProjects,
    /// Says whether the inspection kind reads the uses of packages.
    pub should_read_packages: bool,
}

/// Holds a template or a file with an API resource. Such a file gets rows from other files.
struct ReceivingFile {
    /// Holds the file's packed facts.
    packed_facts: Box<[u8]>,
    /// Counts the checks that the file can still get.
    remaining_checks: usize,
}

/// Links the files of a read one after another.
struct FileLinker<'link, 'read> {
    /// Finds what the files declare.
    link_index: &'link LinkIndex<'read>,
    /// Keeps one copy of each path that several files name.
    text_pool: TextPool,
    /// Holds the files that get rows from other files.
    receiving_files: HashMap<FileId, ReceivingFile>,
    /// Holds every row that a file passes to another one.
    known_rows: HashSet<PassedRow>,
    /// Lists the rows that no check has read yet by the file that gets them.
    waiting_rows: BTreeMap<FileId, Vec<PassedRow>>,
    /// Lists the files with an API resource that no check has read yet.
    unread_resource_files: BTreeSet<FileId>,
    /// Says whether the read holds every selected PHP file.
    has_every_file: bool,
    /// Holds the queries of the read's functions and the calls of its loops.
    called_queries: CalledQueries,
    /// Says whether the inspection kind reads the uses of packages.
    should_read_packages: bool,
}

/// Adds each PHP file's references, calls and candidates. The readings are in path order. Returns the indexes of the
/// readings whose link failed, in rising order.
pub fn add_php_references(link_input: PhpLinkInput<'_>, file_readings: &mut [Box<FileReading>]) -> Vec<usize> {
    let PhpLinkInput {
        request_paths,
        mut name_table,
        rule_files,
        composer_projects,
        should_read_packages,
    } = link_input;
    let linked_readings =
        list_linked_readings(request_paths, file_readings, |file_reading| &mut file_reading.php_facts);
    if linked_readings.is_empty() {
        return Vec::new();
    }

    // unpack only the declarations of a reading's facts for the index
    let read_declarations = |file_id: FileId| {
        let file_reading = linked_readings
            .get(file_id as usize)
            .and_then(|(reading_index, _)| file_readings.get(*reading_index));
        let packed_facts = file_reading.and_then(|file_reading| file_reading.php_facts.as_deref());
        unpack_php_facts(packed_facts.unwrap_or_default(), FactScope::Declarations)
    };

    // add the files of the read to the link index in path order
    let mut selected_paths: Vec<&str> = request_paths.iter().map(String::as_str).collect();
    selected_paths.sort_unstable();
    let linked_rules = LinkedRules::new(rule_files, &mut name_table);
    let mut link_index = LinkIndex::new(name_table, linked_rules, composer_projects, &selected_paths);
    for (file_id, (_, file_path)) in (0..).zip(&linked_readings) {
        link_index.add_file(file_path, &read_declarations(file_id));
    }

    // resolve the names first, because the values of the declarations read them
    link_index.resolve_declared_names();
    resolve_values(&mut link_index, linked_readings.len(), read_declarations);

    // compare the read with the selection
    let selected_file_count = request_paths
        .iter()
        .filter(|file_path| is_php_source(file_path))
        .count();
    let linked_file_count = linked_readings
        .iter()
        .filter(|(_, file_path)| is_php_source(file_path))
        .count();

    // share the path texts and the passed rows between the linked files
    let mut file_linker = FileLinker {
        link_index: &link_index,
        text_pool: TextPool::default(),
        receiving_files: HashMap::new(),
        known_rows: HashSet::new(),
        waiting_rows: BTreeMap::new(),
        unread_resource_files: BTreeSet::new(),
        has_every_file: linked_file_count >= selected_file_count,
        called_queries: CalledQueries::default(),
        should_read_packages,
    };

    // link one file at a time. a panic counts as a failure of that file alone
    let mut failed_indexes = Vec::new();
    for (file_id, (reading_index, _)) in (0..).zip(&linked_readings) {
        let file_reading = &mut file_readings[*reading_index];
        let caught_link = panic::catch_unwind(AssertUnwindSafe(|| file_linker.link_file(file_id, file_reading)));
        if caught_link.is_err() {
            failed_indexes.push(*reading_index);
        }
    }

    // check each template and each API resource with its rows. a resource can pass rows on to another one
    while let Some((file_id, passed_rows)) = file_linker.next_file_with_rows() {
        let Some((reading_index, _)) = linked_readings.get(file_id as usize) else {
            continue;
        };

        // leave out a file that fails here, like one that fails above
        let file_reading = &mut file_readings[*reading_index];
        let caught_check = panic::catch_unwind(AssertUnwindSafe(|| {
            file_linker.recheck_with_rows(file_id, passed_rows, file_reading)
        }));
        if caught_check.is_err() {
            failed_indexes.push(*reading_index);
        }
    }

    // add the calls in loops whose function runs a query, because every file is linked now
    for (file_id, found_candidates) in list_called_queries(&link_index, &file_linker.called_queries) {
        if let Some((reading_index, _)) = linked_readings.get(file_id as usize) {
            let file_reading = &mut file_readings[*reading_index];
            add_candidates(
                file_reading,
                LANGUAGE_NAME,
                &found_candidates,
                &mut file_linker.text_pool,
            );
        }
    }
    failed_indexes
}

impl FileLinker<'_, '_> {
    /// Links a file and lists its candidates.
    fn link_file(&mut self, file_id: FileId, file_reading: &mut FileReading) {
        // take the file's facts out of its reading, so they are gone before the next file's facts are read
        let link_index = self.link_index;
        let (Some(packed_facts), Some(linked_file)) = (file_reading.php_facts.take(), link_index.linked_file(file_id))
        else {
            return;
        };

        // keep a template for later, because it says nothing without the rows that the other files pass to it
        if is_template_language(&file_reading.source_file.language) {
            self.keep_packed_facts(file_id, packed_facts);
            return;
        }

        // unpack all of the file's facts and link the file
        let file_facts = unpack_php_facts(&packed_facts, FactScope::Everything);
        let file_typing = FileTyping::new(link_index, linked_file, &file_facts);
        let used_operations = UsedOperation::read_all_operations(&file_typing);
        let file_links = link_file(&file_typing, &used_operations);
        let registered_workers = list_registered_workers(&file_typing, &used_operations);
        add_links(file_reading, &file_links, &registered_workers, &mut self.text_pool);

        // list the uses of packages for Tech Stack
        if self.should_read_packages {
            let package_uses = list_package_uses(&file_typing, &used_operations);
            add_package_uses(
                file_reading,
                PackageEcosystem::Composer,
                &link_index.name_table,
                &package_uses,
            );
        }

        // run the Security checks, which read the operations of the file alone
        if let Some(security_lists) = &link_index.linked_rules.security_lists {
            let found_candidates = list_security_candidates(&file_typing, &used_operations, security_lists);
            add_candidates(file_reading, LANGUAGE_NAME, &found_candidates, &mut self.text_pool);
        }

        // stop here for another kind. only the Performance checks report workers and ask which relations a row brings
        let Some(performance_lists) = &link_index.linked_rules.performance_lists else {
            return;
        };

        // add each worker as a candidate of its own
        let worker_candidates = registered_workers.into_iter().map(|registered_worker| {
            let RegisteredWorker {
                line: worker_line,
                operation_text,
            } = registered_worker;
            FoundCandidate::new(worker_line, &performance_lists.worker_queue, operation_text)
        });
        let worker_candidates: Vec<FoundCandidate<'_>> = worker_candidates.collect();
        add_candidates(file_reading, LANGUAGE_NAME, &worker_candidates, &mut self.text_pool);
        self.add_passed_rows(&file_typing, &used_operations, &file_links.rendered_templates);

        // keep a file with an API resource until its rows are known, because they say which relations are loaded
        let type_ids = (linked_file.first_type_id..).zip(&file_facts.types);
        let mut type_roles = type_ids.map(|(type_id, _)| link_index.class_roles(TypeRef::project(type_id)));
        if type_roles.any(|class_roles| class_roles.has(ClassRoles::RESOURCE)) {
            self.keep_packed_facts(file_id, packed_facts);
            self.unread_resource_files.insert(file_id);

        // check any other file now, because it knows its rows
        } else {
            self.add_performance_candidates(&file_typing, &used_operations, file_reading);
        }
    }

    /// Adds the Performance candidates of a file to its reading.
    fn add_performance_candidates(
        &mut self,
        file_typing: &FileTyping<'_, '_>,
        used_operations: &[UsedOperation],
        file_reading: &mut FileReading,
    ) {
        if let Some(performance_lists) = &self.link_index.linked_rules.performance_lists {
            let called_queries = &mut self.called_queries;
            let found_candidates =
                list_performance_candidates(file_typing, used_operations, performance_lists, called_queries);
            add_candidates(file_reading, LANGUAGE_NAME, &found_candidates, &mut self.text_pool);
        }
    }

    /// Returns the next file to check with rows, and then each API resource that no file passes a row to.
    fn next_file_with_rows(&mut self) -> Option<(FileId, Vec<PassedRow>)> {
        let next_rows = self.waiting_rows.pop_first();
        next_rows.or_else(|| {
            let resource_file = self.unread_resource_files.pop_first();
            resource_file.map(|file_id| (file_id, Vec::new()))
        })
    }

    /// Checks a file again with the rows that other files pass to it.
    fn recheck_with_rows(&mut self, file_id: FileId, passed_rows: Vec<PassedRow>, file_reading: &mut FileReading) {
        // take the facts of the file out of the lists. a file that fails is not put back and gets no other check
        self.unread_resource_files.remove(&file_id);
        let linked_file = self.link_index.linked_file(file_id);
        let (Some(mut receiving_file), Some(mut linked_file)) = (self.receiving_files.remove(&file_id), linked_file)
        else {
            return;
        };

        // count every relation as loaded if no row is known and the read lacks files that could pass one
        if passed_rows.is_empty() && !self.has_every_file {
            linked_file.assigned_relation_set_id = ALL_RELATIONS_LOADED;
        }

        // read one kind of row for each receiver in one check. the other rows wait for the next one
        let mut received_rows = HashMap::new();
        for passed_row in passed_rows {
            if let Entry::Vacant(row_entry) = received_rows.entry(passed_row.row_destination) {
                row_entry.insert(passed_row.value_type);
            } else {
                self.waiting_rows.entry(file_id).or_default().push(passed_row);
            }
        }

        // type the file's values with these rows
        let file_facts = unpack_php_facts(&receiving_file.packed_facts, FactScope::Everything);
        let file_typing = FileTyping::with_received_rows(self.link_index, linked_file, &file_facts, received_rows);
        let used_operations = UsedOperation::read_all_operations(&file_typing);
        self.add_performance_candidates(&file_typing, &used_operations, file_reading);
        self.add_passed_rows(&file_typing, &used_operations, &[]);

        // keep the file for its other rows
        receiving_file.remaining_checks -= 1;
        if receiving_file.remaining_checks > 0 {
            self.receiving_files.insert(file_id, receiving_file);
        }
    }

    /// Keeps the facts of a file that gets rows from other files.
    fn keep_packed_facts(&mut self, file_id: FileId, packed_facts: Box<[u8]>) {
        let receiving_file = ReceivingFile {
            packed_facts,
            remaining_checks: MAXIMUM_ROW_CHECKS,
        };
        self.receiving_files.insert(file_id, receiving_file);
    }

    /// Keeps the rows that a file passes to other files.
    fn add_passed_rows(
        &mut self,
        file_typing: &FileTyping<'_, '_>,
        used_operations: &[UsedOperation],
        rendered_templates: &[RenderedTemplate<'_>],
    ) {
        for passed_row in list_passed_rows(file_typing, used_operations, rendered_templates) {
            // keep the same kind of row once for each receiver
            if self.known_rows.insert(passed_row) {
                let waiting_rows = self.waiting_rows.entry(passed_row.file_id).or_default();
                waiting_rows.push(passed_row);
            }
        }
    }
}

/// Lists the candidates of each file whose loops call a function of the read that runs a query itself.
fn list_called_queries<'link>(
    link_index: &'link LinkIndex<'_>,
    called_queries: &CalledQueries,
) -> BTreeMap<FileId, Vec<FoundCandidate<'link>>> {
    let Some(performance_lists) = &link_index.linked_rules.performance_lists else {
        return BTreeMap::new();
    };
    let running_methods = link_index.find_running_methods(&called_queries.list_called_methods());
    called_queries.list_candidates(
        &running_methods.method_ids,
        &performance_lists.loop_query,
        |function_id| link_index.describe_called_function(&running_methods, function_id),
        |function_id| link_index.function_path(function_id),
    )
}

/// Says whether a file is read with the PHP grammar. A template is not.
fn is_php_source(file_path: &str) -> bool {
    to_file_language(file_path).support == LanguageSupport::Syntax(SyntaxLanguage::Php)
}

/// Writes a file's edges and the lines of its queries and its workers into its map entry.
fn add_links(
    file_reading: &mut FileReading,
    file_links: &FileLinks<'_>,
    registered_workers: &[RegisteredWorker],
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
    let linked_calls = file_links.linked_calls.iter();
    source_file.calls = linked_calls
        .map(|linked_call| SourceCall {
            name: text_pool.to_shared_text(linked_call.symbol_name),
            path: text_pool.to_shared_text(linked_call.symbol_path),
            line: linked_call.line as usize,
        })
        .collect();

    // list each line that runs a query or registers a worker once
    source_file.queries = to_map_lines(&file_links.query_lines);
    let worker_lines = registered_workers
        .iter()
        .map(|registered_worker| registered_worker.line);
    source_file.jobs = to_map_lines(&worker_lines.collect::<Vec<u32>>());
}

/// Returns the lines of a map entry in rising order, each line once.
fn to_map_lines(found_lines: &[u32]) -> Vec<usize> {
    let sorted_lines: BTreeSet<usize> = found_lines.iter().map(|found_line| *found_line as usize).collect();
    sorted_lines.into_iter().collect()
}
