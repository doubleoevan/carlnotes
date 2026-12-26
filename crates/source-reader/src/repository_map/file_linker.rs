//! Links the files of a language with few written types one by one, and checks a file with the rows that other files
//! pass to it.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use crate::called_queries::CalledQueries;
use crate::file_reading::FileReading;
use crate::linked_checks::FoundCandidate;
use crate::name_table::FactId;
use crate::read_result::SourceCall;
use crate::repository_map::linked_results::{add_candidates, add_edges, add_package_uses};
use crate::repository_map::waiting_rows::{ReceivingFile, RowCheck, WaitingRows};
use crate::shared_text::TextPool;
use crate::type_ref::TypeRef;
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::file_links::{FileLinks, RenderedTemplate, link_file};
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::linked_rules::PerformanceLists;
use crate::untyped_languages::loaded_relations::{ALL_RELATIONS_LOADED, LoadedRelations, RelationSetId};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::packed_facts::{FactScope, unpack_file_facts};
use crate::untyped_languages::passed_rows::{ReceivedRows, list_sent_rows};
use crate::untyped_languages::performance_checks::{FileCandidates, TemplateRead, list_performance_candidates};
use crate::untyped_languages::registered_workers::{RegisteredWorker, list_registered_workers};
use crate::untyped_languages::security_checks::list_security_candidates;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_typing::FileTyping;

/// Says whether the read holds every selected file and whether the link reads the uses of packages.
#[derive(Clone, Copy, Debug)]
pub struct LinkScope {
    /// Says whether the read holds every selected file of the language.
    pub has_every_file: bool,
    /// Says whether the inspection kind reads the uses of packages.
    pub should_read_packages: bool,
}

/// Links the files of a read one after another.
pub struct FileLinker<'link, 'read> {
    /// Finds what the files declare.
    pub link_index: &'link LinkIndex<'read>,
    /// Says what the read holds and what the link reads.
    pub link_scope: LinkScope,
    /// Keeps one copy of each path that several files name.
    text_pool: TextPool,
    /// Holds what the files leave for the checks that need every file.
    waiting_checks: WaitingChecks,
}

/// Holds what linked files leave for the checks that need every file.
#[derive(Default)]
pub struct WaitingChecks {
    /// Holds the files that get rows from other code, and the rows that wait for them.
    waiting_rows: WaitingRows,
    /// Lists the variables with queries that the files leave to their templates.
    waiting_reads: Vec<WaitingRead>,
    /// Holds the queries of the read's functions and the calls of its loops.
    called_queries: CalledQueries,
}

/// Holds a variable with queries that a file leaves to its templates.
struct WaitingRead {
    /// Marks the file with the queries.
    file_id: FileId,
    /// Names the variable.
    variable_name: FactId,
    /// Lists the templates that get the variable.
    template_files: Vec<FileId>,
    /// Lists the queries.
    template_reads: Vec<TemplateRead>,
}

impl<'link, 'read> FileLinker<'link, 'read> {
    /// Starts with no linked file.
    pub fn new(link_index: &'link LinkIndex<'read>, link_scope: LinkScope) -> Self {
        Self {
            link_index,
            link_scope,
            text_pool: TextPool::default(),
            waiting_checks: WaitingChecks::default(),
        }
    }

    /// Returns what the files leave for the checks that need every file.
    pub fn into_waiting_checks(self) -> WaitingChecks {
        self.waiting_checks
    }

    /// Adds what the files of another thread leave for these checks, with that thread's sets of loaded relations.
    pub fn add_waiting_checks(&mut self, later_checks: WaitingChecks, thread_relations: LoadedRelations) {
        let own_relation_set_ids = self.link_index.loaded_relations.add_thread_sets(thread_relations);
        let to_own_relation_set = |relation_set_id: RelationSetId| {
            let own_relation_set_id = own_relation_set_ids.get(relation_set_id as usize).copied();
            own_relation_set_id.unwrap_or(ALL_RELATIONS_LOADED)
        };

        // add the rows, the reads and the queries of the later files at the end
        let WaitingChecks {
            waiting_rows,
            waiting_reads,
            called_queries,
        } = &mut self.waiting_checks;
        waiting_rows.add_later_rows(later_checks.waiting_rows, to_own_relation_set);
        waiting_reads.extend(later_checks.waiting_reads);
        called_queries.add_later_queries(later_checks.called_queries, to_own_relation_set);
    }

    /// Links a file and lists its candidates.
    pub fn link_file(&mut self, file_id: FileId, packed_facts: Box<[u8]>, file_reading: &mut FileReading) {
        let link_index = self.link_index;
        let language_data = link_index.language_data;
        let Some(linked_file) = link_index.linked_file(file_id) else {
            return;
        };

        // keep a template for later, because it says nothing without the rows that other files pass to it
        let source_file = &file_reading.source_file;
        let is_template = link_index
            .linked_language
            .is_template(&source_file.path, &source_file.language);
        if is_template && !language_data.has_calling_templates {
            self.waiting_checks.waiting_rows.keep_receiving_file(ReceivingFile {
                file_id,
                packed_facts,
                read_variables: None,
                rendered_files: Box::default(),
            });
            return;
        }

        // unpack all of the file's facts and link the file
        let file_facts = unpack_file_facts(&packed_facts, FactScope::Everything);
        let file_typing = FileTyping::with_received_rows(link_index, linked_file, &file_facts, ReceivedRows::default());
        let used_operations = UsedOperation::read_all_operations(&file_typing);
        let file_links = link_file(&file_typing, &used_operations);
        let registered_workers = list_registered_workers(&file_typing, &used_operations);
        add_links(file_reading, &file_links, &registered_workers, &mut self.text_pool);

        // list the uses of packages for Tech Stack
        if self.link_scope.should_read_packages {
            let package_uses = link_index
                .linked_language
                .list_package_uses(&file_typing, &used_operations);
            add_package_uses(
                file_reading,
                language_data.package_ecosystem,
                &link_index.name_table,
                &mut self.text_pool,
                &package_uses,
            );
        }

        // run the Security checks, which read the operations of the file alone
        if let Some(security_lists) = &link_index.linked_rules.security_lists {
            let found_candidates = list_security_candidates(&file_typing, &used_operations, security_lists);
            self.add_file_candidates(file_reading, &found_candidates);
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
        self.add_file_candidates(file_reading, &worker_candidates);
        self.add_passed_rows(&file_typing, &used_operations, &file_links.rendered_templates);

        // leave a template and a file with a serializer for later, because their rows say which relations are loaded
        let type_ids = (linked_file.first_type_id..).zip(&file_facts.types);
        let mut type_roles = type_ids.map(|(type_id, _)| link_index.class_roles(TypeRef::project(type_id)));
        let is_checked_later = is_template || type_roles.any(|class_roles| class_roles.has(ClassRoles::RESOURCE));

        // check any other file now, and keep the queries that it leaves to its templates
        if is_checked_later {
            self.waiting_checks.waiting_rows.add_unchecked_file(file_id);
        } else {
            let template_reads = self.add_performance_candidates(&file_typing, &used_operations, file_reading);
            self.keep_template_reads(file_id, template_reads, &file_links.rendered_templates);
        }

        // check a file with a documented parameter once more after its callers
        let mut file_expressions = file_facts.expressions.iter();
        if language_data.keeps_query_rows
            && file_expressions.any(|file_expression| matches!(file_expression, Expression::Typed(_)))
        {
            self.waiting_checks.waiting_rows.add_documented_file(file_id);
        }

        // keep each file whose code reads a value that other code passes
        if is_checked_later || reads_parameter(&file_facts) {
            let rendered_templates = file_links.rendered_templates.iter();
            let rendered_files: BTreeSet<FileId> = rendered_templates
                .filter_map(|rendered_template| link_index.find_file(rendered_template.path))
                .collect();
            self.waiting_checks.waiting_rows.keep_receiving_file(ReceivingFile {
                file_id,
                packed_facts,
                read_variables: Some(list_passed_variables(&file_facts)),
                rendered_files: rendered_files.into_iter().collect(),
            });
        }
    }

    /// Adds the Performance candidates of a file to its reading. Returns the queries that it leaves to a template.
    fn add_performance_candidates(
        &mut self,
        file_typing: &FileTyping<'_, '_>,
        used_operations: &[UsedOperation],
        file_reading: &mut FileReading,
    ) -> Vec<TemplateRead> {
        let Some(performance_lists) = &self.link_index.linked_rules.performance_lists else {
            return Vec::new();
        };
        let FileCandidates {
            found_candidates,
            template_reads,
        } = list_performance_candidates(
            file_typing,
            used_operations,
            performance_lists,
            &mut self.waiting_checks.called_queries,
        );
        self.add_file_candidates(file_reading, &found_candidates);
        template_reads
    }

    /// Adds candidates to the reading of their file.
    pub fn add_file_candidates(&mut self, file_reading: &mut FileReading, found_candidates: &[FoundCandidate<'_>]) {
        let language_name = self.link_index.language_data.language_name;
        add_candidates(file_reading, language_name, found_candidates, &mut self.text_pool);
    }

    /// Keeps each query that a file leaves to its templates, together with the templates that get its variable.
    fn keep_template_reads(
        &mut self,
        file_id: FileId,
        template_reads: Vec<TemplateRead>,
        rendered_templates: &[RenderedTemplate<'_>],
    ) {
        // group the queries by their variable, so that the templates are searched once for each variable
        let mut waiting_read_indexes: HashMap<FactId, usize> = HashMap::new();
        let mut waiting_reads: Vec<WaitingRead> = Vec::new();
        for template_read in template_reads {
            let variable_name = template_read.variable_name;
            let waiting_read_index = *waiting_read_indexes.entry(variable_name).or_insert(waiting_reads.len());
            if waiting_read_index == waiting_reads.len() {
                waiting_reads.push(WaitingRead {
                    file_id,
                    variable_name,
                    template_files: Vec::new(),
                    template_reads: Vec::new(),
                });
            }
            waiting_reads[waiting_read_index].template_reads.push(template_read);
        }

        // most files leave no query to a template
        if waiting_reads.is_empty() {
            return;
        }

        // find the templates that get each variable
        for rendered_template in rendered_templates {
            let Some(template_file) = self.link_index.find_file(rendered_template.path) else {
                continue;
            };

            // add the template to each of its variables that holds a waiting query
            for (variable_name, _) in &rendered_template.variables {
                if let Some(waiting_read_index) = waiting_read_indexes.get(variable_name) {
                    waiting_reads[*waiting_read_index].template_files.push(template_file);
                }
            }
        }
        self.waiting_checks.waiting_reads.extend(waiting_reads);
    }

    /// Returns the next file to check with rows.
    pub fn next_row_check(&mut self) -> Option<RowCheck> {
        self.waiting_checks.waiting_rows.next_row_check(self.link_index)
    }

    /// Checks a file with the rows that other code passes to it.
    pub fn check_with_rows(&mut self, row_check: RowCheck, file_reading: &mut FileReading) {
        let RowCheck {
            file_id,
            packed_facts,
            received_rows,
        } = row_check;
        let Some(mut linked_file) = self.link_index.linked_file(file_id) else {
            return;
        };

        // count every relation as loaded if no row is known and the read lacks files that could pass one. a documented
        // parameter keeps what its declaration says
        let has_no_rows = received_rows.row_types.is_empty() && !received_rows.is_last_check;
        if has_no_rows && !self.link_scope.has_every_file {
            linked_file.assigned_relation_set_id = ALL_RELATIONS_LOADED;
        }

        // type the file's values with these rows
        let file_facts = unpack_file_facts(&packed_facts, FactScope::Everything);
        let file_typing = FileTyping::with_received_rows(self.link_index, linked_file, &file_facts, received_rows);
        let used_operations = UsedOperation::read_all_operations(&file_typing);
        self.add_performance_candidates(&file_typing, &used_operations, file_reading);

        // pass the rows on, and keep the file for its other rows
        let linked_language = &self.link_index.linked_language;
        let rendered_templates = linked_language.list_rendered_templates(&file_typing, &used_operations);
        self.add_passed_rows(&file_typing, &used_operations, &rendered_templates);
        self.waiting_checks.waiting_rows.finish_check(file_id, packed_facts);
    }

    /// Lists the candidates that need every file of the read: the calls in loops whose function runs a query, and the
    /// queries that a template reads. A query counts too if no selected template gets it.
    pub fn list_late_candidates(&mut self) -> BTreeMap<FileId, Vec<FoundCandidate<'link>>> {
        let Some(performance_lists) = &self.link_index.linked_rules.performance_lists else {
            return BTreeMap::new();
        };
        let WaitingChecks {
            waiting_rows,
            waiting_reads,
            called_queries,
        } = &mut self.waiting_checks;
        let mut late_candidates = list_called_queries(self.link_index, performance_lists, called_queries);
        for waiting_read in std::mem::take(waiting_reads) {
            // look for the variable in the templates that get it
            let WaitingRead {
                file_id,
                variable_name,
                template_files,
                template_reads,
            } = waiting_read;
            if !template_files.is_empty() && !waiting_rows.is_variable_read(template_files, variable_name) {
                continue;
            }

            // name each query by its call
            let found_candidates = template_reads.into_iter().map(|template_read| {
                let (query_line, operation_text) = (template_read.line, template_read.operation_text);
                FoundCandidate::new(query_line, &performance_lists.database_read, operation_text)
            });
            late_candidates.entry(file_id).or_default().extend(found_candidates);
        }
        late_candidates
    }

    /// Keeps the rows that a file passes to other files. A row that goes on keeps the name of its first sender.
    fn add_passed_rows(
        &mut self,
        file_typing: &FileTyping<'_, '_>,
        used_operations: &[UsedOperation],
        rendered_templates: &[RenderedTemplate<'_>],
    ) {
        let first_sender = &file_typing.received_rows.sender_name;
        let mut sender_names: HashMap<FactId, Option<Arc<str>>> = HashMap::new();
        for sent_row in list_sent_rows(file_typing, used_operations, rendered_templates) {
            self.waiting_checks.waiting_rows.add_row(sent_row.passed_row, || {
                if !self.link_index.language_data.has_named_senders {
                    return None;
                }

                // name each function of the file once
                let sending_function = sent_row.sending_function;
                let mut name_function = || file_typing.describe_function(sending_function).map(Arc::from);

                // keep the first sender of rows that go on
                first_sender.clone().or_else(|| {
                    let sender_name = sender_names.entry(sending_function);
                    sender_name.or_insert_with(&mut name_function).clone()
                })
            });
        }
    }
}

/// Says whether the code of a file reads a parameter of one of its functions.
fn reads_parameter(file_facts: &FileFacts) -> bool {
    let mut file_expressions = file_facts.expressions.iter();
    file_expressions.any(|file_expression| matches!(file_expression, Expression::Parameter { .. }))
}

/// Lists the names of the variables that a template reads and does not set itself, each once and in rising order.
fn list_passed_variables(file_facts: &FileFacts) -> Box<[FactId]> {
    let passed_variable_names = file_facts
        .expressions
        .iter()
        .filter_map(|file_expression| match file_expression {
            Expression::PassedVariable(variable_name) => Some(*variable_name),
            _ => None,
        });
    let passed_variable_names: BTreeSet<FactId> = passed_variable_names.collect();
    passed_variable_names.into_iter().collect()
}

/// Lists the candidates of each file whose loops call a function of the read that runs a query itself.
fn list_called_queries<'link>(
    link_index: &'link LinkIndex<'_>,
    performance_lists: &'link PerformanceLists,
    called_queries: &CalledQueries,
) -> BTreeMap<FileId, Vec<FoundCandidate<'link>>> {
    let running_methods = link_index.find_running_methods(&called_queries.list_called_methods());
    called_queries.list_candidates(
        &running_methods.method_ids,
        &performance_lists.loop_query,
        |function_id| link_index.describe_called_function(&running_methods, function_id),
        |function_id| link_index.function_path(function_id),
        |relation_set_id, relation_path| {
            let loaded_relations = &link_index.loaded_relations;
            loaded_relations.contains_relation(relation_set_id, relation_path)
        },
    )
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
