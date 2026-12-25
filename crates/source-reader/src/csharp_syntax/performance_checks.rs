//! Lists the Performance candidates of one C# file from its operations, its loops and its attributes.
//!
//! A type counts only through a using or a declaration, and an extension method or an attribute only through its
//! namespace. An operation on a type of the repository counts if the type extends a listed one or if the called method
//! runs a query.

// the reader's checks for a blocking call, a query of a called method, a query, a relation that loads late, the rows of
// a query, the loops and lambdas, the length of a list, and started work
mod blocking_calls;
mod called_queries;
mod database_checks;
mod lazy_relations;
mod query_values;
mod repeating_contexts;
mod short_lists;
mod started_work;

use std::collections::{HashMap, HashSet};

use crate::csharp_syntax::called_methods::CalledMethods;
use crate::csharp_syntax::performance_checks::blocking_calls::{LambdaThread, ListedParameters};
use crate::csharp_syntax::performance_checks::called_queries::OwnQuery;
use crate::csharp_syntax::performance_checks::lazy_relations::LoadedRelation;
pub(crate) use crate::csharp_syntax::performance_checks::lazy_relations::find_lazy_entities;
use crate::csharp_syntax::performance_checks::query_values::QueryStep;
use crate::csharp_syntax::performance_checks::repeating_contexts::RunFrequency;
use crate::csharp_syntax::performance_lists::{CSharpPerformanceLists, PackageCallLists};
use crate::linked_checks::{CheckName, FoundCandidate};
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{FactId, OperationKind, to_fact_id};
use crate::typed_languages::value_typing::FileTyping;

/// Limits the loops and lambdas that a walk out of one operation visits.
const MAXIMUM_CONTEXT_DEPTH: usize = 64;

/// Reads the Performance candidates of one file.
struct PerformanceReader<'typing, 'link, 'paths> {
    /// Types the file's values.
    file_typing: &'typing mut FileTyping<'link, 'paths>,
    /// Holds the Performance lists.
    performance_lists: &'link CSharpPerformanceLists,
    /// Holds the queries of the read's methods and the calls of its loops.
    called_methods: &'typing mut CalledMethods,
    /// Lists the candidates in the order of the operations.
    found_candidates: Vec<FoundCandidate<'link>>,
    /// Says how often the code of each loop and of each lambda runs, by its index.
    run_frequencies: Vec<RunFrequency>,
    /// Holds what the lambdas around the code of each loop and of each lambda say about its thread, by its index.
    lambda_threads: Vec<LambdaThread>,
    /// Says for each type of the file that a check asked about whether its methods serve requests.
    handler_types: HashMap<FactId, bool>,
    /// Holds which listed values are parameters of each function that a check asked about.
    listed_parameters: HashMap<FactId, ListedParameters>,
    /// Holds the lists that the file adds items to.
    filled_lists: HashSet<FactId>,
    /// Holds the lists that a loop fills with work that is under way.
    started_lists: HashSet<FactId>,
    /// Holds the tasks that the file asks whether they are done, each as its key with the index of the first such
    /// operation.
    done_tasks: HashMap<(FactId, FactId), usize>,
    /// Holds the indexes of the operations that create a client for a member to hold.
    stored_clients: HashSet<usize>,
    /// Holds the options values that limit the work in flight.
    limited_options: HashSet<FactId>,
    /// Holds each loop and lambda whose code waits for a free place of a semaphore, or calls a function of the file
    /// that does.
    limited_contexts: HashSet<FactId>,
    /// Holds the names of the file's functions with an operation of a semaphore.
    limited_functions: HashSet<FactId>,
    /// Holds each loop and lambda with a call somewhere inside.
    calling_contexts: HashSet<FactId>,
    /// Lists the relations that the file's queries load with their rows.
    loaded_relations: Vec<LoadedRelation>,
    /// Holds each row and relation that a loop reads.
    read_relations: HashSet<(FactId, FactId)>,
    /// Holds the step back to its table for each value that a check asked about.
    query_steps: HashMap<FactId, QueryStep>,
    /// Lists the queries that run with a function of the file, and the calls of methods that can run a query.
    own_queries: Vec<OwnQuery>,
    /// Lists the lines that run a query, for the map.
    query_lines: Vec<u32>,
}

/// Holds what the Performance checks find in one C# file.
#[derive(Debug, Default)]
pub(crate) struct CSharpFindings<'link> {
    /// Lists the candidates.
    pub found_candidates: Vec<FoundCandidate<'link>>,
    /// Lists the lines that run a query, also those that no check marks.
    pub query_lines: Vec<u32>,
}

/// Lists the Performance candidates of one C# file and the lines that run a query. The queries of its methods and the
/// calls of its loops go to the called methods of the read.
pub(crate) fn list_csharp_candidates<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    performance_lists: &'link CSharpPerformanceLists,
    called_methods: &mut CalledMethods,
) -> CSharpFindings<'link> {
    let operation_count = file_typing.file_facts().operations.len();
    let mut performance_reader = PerformanceReader {
        file_typing,
        performance_lists,
        called_methods,
        found_candidates: Vec::new(),
        run_frequencies: Vec::new(),
        lambda_threads: Vec::new(),
        handler_types: HashMap::new(),
        listed_parameters: HashMap::new(),
        filled_lists: HashSet::new(),
        started_lists: HashSet::new(),
        done_tasks: HashMap::new(),
        stored_clients: HashSet::new(),
        limited_options: HashSet::new(),
        limited_contexts: HashSet::new(),
        limited_functions: HashSet::new(),
        calling_contexts: HashSet::new(),
        loaded_relations: Vec::new(),
        read_relations: HashSet::new(),
        query_steps: HashMap::new(),
        own_queries: Vec::new(),
        query_lines: Vec::new(),
    };

    // read what decides about other operations first. a list that the code fills later is no short list from the start
    performance_reader.read_changed_values();
    performance_reader.read_run_frequencies();
    performance_reader.read_lambda_threads();
    performance_reader.read_started_lists();
    performance_reader.read_loaded_relations();

    // read each operation. the queries of a migration are no candidates, because a migration that ran can't be changed
    let is_migration = performance_reader.is_migration();
    for operation_index in 0..operation_count {
        performance_reader.read_operation(operation_index, is_migration);
    }

    // read the queries that loops run, and list the methods with queries for the link
    if !is_migration {
        performance_reader.read_loop_queries();
        performance_reader.add_own_queries();
        performance_reader.add_loaded_relations();
    }
    performance_reader.read_function_attributes();
    CSharpFindings {
        found_candidates: performance_reader.found_candidates,
        query_lines: performance_reader.query_lines,
    }
}

impl<'link> PerformanceReader<'_, 'link, '_> {
    /// Finds the values whose later operations decide what an earlier operation means.
    fn read_changed_values(&mut self) {
        let performance_lists = self.performance_lists;
        for (operation_index, operation_fact) in self.file_typing.file_facts().operations.iter().enumerate() {
            let operation_name = operation_fact.name;

            // note a list that the code fills
            let is_call = operation_fact.kind == OperationKind::Call;
            if is_call && performance_lists.lists.fill_operations.contains(&operation_name) {
                self.filled_lists.insert(operation_fact.receiver);
            }

            // note a task that the code checks. waiting for a task that is done blocks nothing
            if performance_lists
                .blocking_request
                .completion_members
                .contains(&operation_name)
            {
                let task_key = self.file_typing.file_facts().to_value_key(operation_fact.receiver);
                self.done_tasks.entry(task_key).or_insert(operation_index);
            }

            // note a client that the code keeps
            if operation_fact.kind == OperationKind::Write {
                let written_value = self.file_typing.file_facts().first_argument(operation_fact);
                if let Some(creation_index) = written_value.and_then(|written_value| self.find_creation(written_value))
                {
                    self.stored_clients.insert(creation_index);
                }

                // note the options that limit a parallel loop
                if performance_lists.fan_out.limit_members.contains(&operation_name) {
                    self.limited_options.insert(operation_fact.receiver);
                }
            }

            // read the limit of a semaphore
            if is_call && performance_lists.fan_out.semaphore_operations.has_name(operation_name) {
                self.read_semaphore(operation_index);
            }
        }

        // code that calls a function with a semaphore waits for a free place too
        for operation_fact in &self.file_typing.file_facts().operations {
            if self.limited_functions.contains(&operation_fact.name) {
                self.limited_contexts
                    .extend(self.list_outer_contexts(operation_fact.context));
            }
        }

        // mark each loop and lambda with a call inside. a context comes before the ones inside it
        for (context_index, context_fact) in self.file_typing.file_facts().contexts.iter().enumerate().rev() {
            let context_id = to_fact_id(context_index);
            if context_fact.has_call || self.calling_contexts.contains(&context_id) {
                self.calling_contexts.extend([context_id, context_fact.parent]);
            }
        }
    }

    /// Reads the candidates of one operation.
    fn read_operation(&mut self, operation_index: usize, is_migration: bool) {
        let performance_lists = self.performance_lists;
        let Some(used_operation) = UsedOperation::read(self.file_typing, operation_index) else {
            return;
        };

        // list the model calls and the worker registrations
        self.read_package_call(&used_operation, &performance_lists.model_call);
        self.read_package_call(&used_operation, &performance_lists.worker_queue);
        if !is_migration {
            self.read_database_operation(&used_operation);
            self.read_lazy_relation(&used_operation);
        }

        // list what blocks a request and what starts without a limit
        self.read_blocking_operation(operation_index, &used_operation);
        self.read_started_work(&used_operation);
    }

    /// Adds an operation that a check for the calls of packages lists.
    fn read_package_call(&mut self, used_operation: &UsedOperation, package_call_lists: &'link PackageCallLists) {
        let is_listed_operation = used_operation.is_listed(&package_call_lists.operations)
            || used_operation.constructs_listed(&package_call_lists.operations)
            || self
                .file_typing
                .is_extension_call(used_operation, &package_call_lists.extensions);

        // the candidate belongs to the code that calls a library, and not to the library
        if is_listed_operation && !self.file_typing.is_library_call(used_operation) {
            self.add_candidate(&package_call_lists.check_name, used_operation);
        }
    }

    /// Adds each function with an attribute of a worker, at the line of the attribute.
    fn read_function_attributes(&mut self) {
        let worker_lists = &self.performance_lists.worker_queue;
        let (link_index, worker_attributes) = (self.file_typing.link_index(), &worker_lists.attributes);
        for function_fact in &self.file_typing.file_facts().functions {
            for annotation_fact in &function_fact.annotations {
                // an attribute of another library can have the same name
                let attribute_name = annotation_fact.name;
                if !self.file_typing.is_visible_attribute(worker_attributes, attribute_name) {
                    continue;
                }

                // list the attribute at its own line
                let attribute_text = link_index.name_table.text(attribute_name).to_owned();
                let attribute_line = annotation_fact.line;
                self.found_candidates.push(FoundCandidate::new(
                    attribute_line,
                    &worker_lists.check_name,
                    attribute_text,
                ));
            }
        }
    }

    /// Adds a candidate of a check at an operation's line.
    fn add_candidate(&mut self, check_name: &'link CheckName, used_operation: &UsedOperation) {
        let found_candidate = used_operation.to_candidate(self.file_typing, check_name);
        self.found_candidates.push(found_candidate);
    }
}
