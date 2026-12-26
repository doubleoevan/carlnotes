//! Lists the Performance candidates of one file from its operations, its classes and its attributes.
//!
//! A type or a function counts only through a declaration, an import or its full name. An operation of a value with no
//! known type is a candidate only if it gets the text of a query.

// how often a loop or a closure runs its code, then the checks for queries, work that starts at once and requests, and
// what the loops of a file call
mod called_methods;
mod concurrent_starts;
mod list_lengths;
mod loop_queries;
mod repeating_contexts;
mod request_checks;
mod unlimited_reads;

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::called_queries::CalledQueries;
use crate::linked_checks::{CheckName, FoundCandidate};
use crate::name_table::FactId;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{AttributeTarget, EMPTY_LIST};
use crate::untyped_languages::known_values::KnownValueReader;
use crate::untyped_languages::linked_rules::PerformanceLists;
use crate::untyped_languages::name_roles::{AttributeRole, ClassRoles};
use crate::untyped_languages::performance_checks::called_methods::FunctionQueries;
use crate::untyped_languages::performance_checks::repeating_contexts::RunFrequency;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_typing::FileTyping;

/// Holds the operations of a file by their value and their line. Two calls that return the same share one value.
type CallOperations<'typing> = BTreeMap<(FactId, u32), &'typing UsedOperation>;

/// Reads the Performance candidates of one file.
struct PerformanceReader<'typing, 'link, 'read> {
    /// Types the file's values.
    file_typing: &'typing FileTyping<'link, 'read>,
    /// Holds the Performance lists.
    performance_lists: &'link PerformanceLists,
    /// Reads the values that the code fixes.
    known_value_reader: KnownValueReader<'link, 'read>,
    /// Says how often each loop and each closure runs its code.
    run_frequencies: Vec<RunFrequency>,
    /// Lists the classes and the methods that an attribute moves out of a request.
    background_targets: Vec<AttributeTarget>,
    /// Counts the calls of the file that load each relation.
    loading_call_counts: HashMap<&'link str, usize>,
    /// Holds each function that limits the rows of a query somewhere.
    limiting_functions: HashSet<FactId>,
    /// Holds each relation that a function checks a row for, by the function and the relation.
    checked_relations: HashSet<(FactId, FactId)>,
    /// Holds each lazy relation that a loop already has a candidate for, by the loop, the class and the relation.
    found_relations: HashSet<(FactId, TypeRef, FactId)>,
    /// Finds the operations of each call, if the language's queries keep their rows.
    call_operations: CallOperations<'typing>,
    /// Holds each query that a call reads as one of its arguments.
    read_queries: HashSet<FactId>,
    /// Holds each query with no limit that already has a candidate, by its value and its line.
    found_queries: HashSet<(FactId, u32)>,
    /// Says of each list that a check asked about whether the code writes every item of it.
    fixed_lengths: HashMap<FactId, bool>,
    /// Says of each list that a check asked about whether the code limits its length.
    limited_lengths: HashMap<FactId, bool>,
    /// Counts the closures of pools whose loops the reader has looked for.
    searched_closure_count: usize,
    /// Lists the calls that start one task for each element of a list of any length.
    repeated_tasks: Vec<&'typing UsedOperation>,
    /// Holds the queries of each function that runs one, by the function's index in the file.
    function_queries: HashMap<FactId, FunctionQueries>,
    /// Holds the queries and the calls in loops of every file so far.
    called_queries: &'typing mut CalledQueries,
    /// Lists the candidates in the order of the operations.
    found_candidates: Vec<FoundCandidate<'link>>,
}

/// Holds the Performance candidates of one file.
#[derive(Debug)]
pub struct FileCandidates<'link> {
    /// Lists the candidates in the order of the operations.
    pub found_candidates: Vec<FoundCandidate<'link>>,
    /// Lists the queries that count only if a template reads what the code leaves to it.
    pub template_reads: Vec<TemplateRead>,
}

/// Holds a query with no limit that the code leaves to its templates in a variable.
#[derive(Debug)]
pub struct TemplateRead {
    /// Names the variable.
    pub variable_name: FactId,
    /// Holds the line that makes the query.
    pub line: u32,
    /// Names the call that makes the query.
    pub operation_text: String,
}

/// Lists the Performance candidates of one file, and writes down its queries and its calls in loops.
pub fn list_performance_candidates<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
    performance_lists: &'link PerformanceLists,
    called_queries: &mut CalledQueries,
) -> FileCandidates<'link> {
    let mut performance_reader = PerformanceReader {
        file_typing,
        performance_lists,
        known_value_reader: KnownValueReader::new(
            file_typing.link_index,
            file_typing.linked_file,
            file_typing.file_facts,
        ),
        run_frequencies: Vec::new(),
        background_targets: Vec::new(),
        loading_call_counts: HashMap::new(),
        limiting_functions: HashSet::new(),
        checked_relations: HashSet::new(),
        found_relations: HashSet::new(),
        call_operations: list_call_operations(file_typing, used_operations),
        read_queries: list_read_queries(file_typing, used_operations),
        found_queries: HashSet::new(),
        fixed_lengths: HashMap::new(),
        limited_lengths: HashMap::new(),
        searched_closure_count: 0,
        repeated_tasks: Vec::new(),
        function_queries: HashMap::new(),
        called_queries,
        found_candidates: Vec::new(),
    };

    // read the attributes, the loops, the loaded relations and the limits before the operations
    performance_reader.read_attributes();
    performance_reader.read_run_frequencies();
    performance_reader.read_loaded_relation_names(used_operations);
    performance_reader.read_row_limits(used_operations);

    // read the operations and then the functions that run a query
    for used_operation in used_operations {
        performance_reader.read_operation(used_operation);
    }
    performance_reader.add_repeated_tasks(used_operations);
    let template_reads = performance_reader.list_template_reads();
    performance_reader.read_passing_functions(used_operations);
    performance_reader.add_querying_functions(used_operations);
    FileCandidates {
        found_candidates: performance_reader.found_candidates,
        template_reads,
    }
}

/// Lists the operations of a file by their value and their line. Only a query that keeps its rows needs them, because
/// the code that makes such a query decides how often it runs.
fn list_call_operations<'typing>(
    file_typing: &FileTyping<'_, '_>,
    used_operations: &'typing [UsedOperation],
) -> CallOperations<'typing> {
    let mut call_operations = CallOperations::new();

    // leave the index empty for a language whose queries keep no rows
    if file_typing.link_index.language_data.keeps_query_rows {
        for used_operation in used_operations {
            let operation_fact = used_operation.operation_fact;
            call_operations.insert((operation_fact.expression, operation_fact.line), used_operation);
        }
    }
    call_operations
}

/// Lists the queries that the calls of a file read as an argument, as `render rental.bikes` does. The rows of a loaded
/// relation need no query.
fn list_read_queries(file_typing: &FileTyping<'_, '_>, used_operations: &[UsedOperation]) -> HashSet<FactId> {
    let linked_language = &file_typing.link_index.linked_language;
    let read_arguments = used_operations.iter().flat_map(|used_operation| {
        linked_language.list_read_arguments(file_typing, used_operation.operation_fact.expression)
    });

    // keep the queries whose rows are not loaded yet
    let read_queries = read_arguments.filter(|read_argument| {
        let value_type = file_typing.value_type(*read_argument);
        value_type.is_query() && !value_type.is_loaded_relation()
    });
    read_queries.collect()
}

impl<'typing, 'link> PerformanceReader<'typing, 'link, '_> {
    /// Reads the candidates of one operation.
    fn read_operation(&mut self, used_operation: &'typing UsedOperation) {
        // leave out code that sets up a database. a migration runs once, and a seeder and a factory fill a database for
        // development or for tests
        let outer_roles = self
            .file_typing
            .find_outer_roles(used_operation.operation_fact.function);
        if outer_roles.has(ClassRoles::SETS_UP_DATABASE) {
            return;
        }

        // add a call to an AI model
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let asks_model = used_operation.is_listed(file_typing, &performance_lists.model_operations)
            || used_operation.argument_list != EMPTY_LIST
                && used_operation.is_listed(file_typing, &performance_lists.model_argument_operations);
        if asks_model {
            self.add_candidate(&performance_lists.model_call, used_operation);
        }

        // add a query for each element and a read of every row
        let is_read_query = self.read_queries.contains(&used_operation.operation_fact.expression);
        let has_query = is_read_query || used_operation.runs_query(file_typing);
        self.read_called_query(used_operation, has_query);
        let is_loop_query = self.is_loop_query(used_operation, has_query);
        if is_loop_query {
            self.add_loop_query(used_operation);
        }

        // leave out the missing limit of a query in a loop if the query keeps its rows, because one query for all
        // elements replaces it
        let has_candidate = is_loop_query && file_typing.link_index.language_data.keeps_query_rows;
        if !has_candidate {
            for read_value in self.list_unlimited_queries(used_operation) {
                self.add_unlimited_read(used_operation, read_value);
            }
        }

        // add work that starts at once, and keep a task until the code around it is known
        if self.starts_unlimited_work(used_operation) {
            self.add_candidate(&performance_lists.fan_out, used_operation);
        } else if self.starts_repeated_task(used_operation) {
            self.repeated_tasks.push(used_operation);
        }

        // add a call that a request waits for
        if self.is_blocking_call(used_operation) && self.is_request_code(used_operation, outer_roles) {
            self.add_candidate(&performance_lists.blocking_request, used_operation);
        }
    }

    /// Adds a candidate of a check at an operation's line.
    fn add_candidate(&mut self, check_name: &'link CheckName, used_operation: &UsedOperation) {
        let operation_text = used_operation.describe_operation(self.file_typing);
        self.add_described_candidate(check_name, used_operation, operation_text);
    }

    /// Adds a candidate with a text for the operation. It names the function that passes the rows if the file gets them
    /// from other code.
    fn add_described_candidate(
        &mut self,
        check_name: &'link CheckName,
        used_operation: &UsedOperation,
        operation_text: String,
    ) {
        let has_received_rows =
            used_operation.object_type.has_received_rows || used_operation.root_type.has_received_rows;
        let sender_name = self.file_typing.received_rows.sender_name.clone();
        self.found_candidates.push(FoundCandidate {
            sender_name: sender_name.filter(|_| has_received_rows),
            ..FoundCandidate::new(used_operation.operation_fact.line, check_name, operation_text)
        });
    }

    /// Keeps the classes and the methods that an attribute moves out of a request.
    fn read_attributes(&mut self) {
        let link_index = self.file_typing.link_index;
        for attribute_fact in &self.file_typing.file_facts.attributes {
            let attribute_name = link_index.name_key(attribute_fact.class_name);
            let attribute_role = link_index.linked_rules.attribute_role(attribute_name);

            // keep the target of a worker or a command, which runs with no request
            if matches!(attribute_role, Some(AttributeRole::Worker | AttributeRole::Background)) {
                self.background_targets.push(attribute_fact.target);
            }
        }
    }
}
