//! Lists the Performance candidates of one Java or Kotlin file from its operations and annotations.
//!
//! A type or a function counts only through an import or a declaration. An operation on a value with no known type is
//! no candidate.

// the reader's checks for a blocking call, a query, a repeating loop or lambda, a start of a task and a worker
mod blocking_requests;
mod database_queries;
mod repeating_contexts;
mod task_starts;
mod worker_annotations;

use std::collections::HashSet;

use crate::typed_languages::check_candidates::{FoundCandidate, UsedOperation};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::linked_rules::{CheckName, PerformanceLists};
use crate::typed_languages::performance_checks::database_queries::ReadResult;
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::FileTyping;

/// Limits the loops and lambdas that a walk out of one operation visits.
const MAXIMUM_CONTEXT_DEPTH: usize = 64;

/// Ends the observation of a task that starts with no executor.
const SHARED_POOL_NOTE: &str = " on the shared pool, where the calls queue without limit";

/// Reads the Performance candidates of one file.
struct PerformanceReader<'typing, 'link, 'paths> {
    /// Types the file's values.
    file_typing: &'typing mut FileTyping<'link, 'paths>,
    /// Holds the Performance lists.
    performance_lists: &'link PerformanceLists,
    /// Lists the candidates in the order of the operations.
    found_candidates: Vec<FoundCandidate<'link>>,
    /// Marks the functions that limit the rows of a query.
    limited_functions: HashSet<FactId>,
    /// Lists the loops and lambdas that hold an operation of a semaphore.
    semaphore_contexts: Vec<FactId>,
    /// Lists the indexes of the repository reads that return a stream of every row.
    stream_reads: Vec<usize>,
}

/// Lists the Performance candidates of one file.
pub fn list_performance_candidates<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    performance_lists: &'link PerformanceLists,
) -> Vec<FoundCandidate<'link>> {
    let operation_count = file_typing.file_facts().operations.len();
    let mut performance_reader = PerformanceReader {
        file_typing,
        performance_lists,
        found_candidates: Vec::new(),
        limited_functions: HashSet::new(),
        semaphore_contexts: Vec::new(),
        stream_reads: Vec::new(),
    };

    // read the limits before the operations. a limit counts for the operations before the limit too
    performance_reader.read_limits();
    for operation_index in 0..operation_count {
        performance_reader.read_operation(operation_index);
    }
    performance_reader.add_worker_annotations();
    performance_reader.found_candidates
}

impl<'link> PerformanceReader<'_, 'link, '_> {
    /// Finds the functions that limit the rows of a query and the loops and lambdas that use a semaphore.
    fn read_limits(&mut self) {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        for (operation_index, operation_fact) in file_facts.operations.iter().enumerate() {
            // mark a function that limits the rows of a query
            if performance_lists.query_limit_operations.contains(&operation_fact.name) {
                self.limited_functions.insert(operation_fact.function);
            }

            // list the classes that the receiver of an operation inside a loop or a lambda is or extends
            if operation_fact.context == NO_FACT {
                continue;
            }
            let receiver_type = self.file_typing.resolve_operation(operation_index).receiver_type;
            let receiver_names = self.file_typing.list_outside_names(receiver_type);

            // keep the loop or the lambda around an operation on a semaphore. the semaphore limits the tasks that start
            // there
            if receiver_names
                .iter()
                .any(|type_name| performance_lists.semaphore_types.contains(type_name))
            {
                self.semaphore_contexts.push(operation_fact.context);
            }
        }
    }

    /// Reads the candidates of one operation.
    fn read_operation(&mut self, operation_index: usize) {
        // read the operation and find the loop or the lambda around the operation that runs once for each element
        let performance_lists = self.performance_lists;
        let Some(used_operation) = UsedOperation::read(self.file_typing, operation_index) else {
            return;
        };
        let repeating_context = self.find_repeating_context(used_operation.operation_fact.context);

        // add a call to a model and a registration of a worker
        if used_operation.is_listed(&performance_lists.model_operations) {
            self.add_candidate(&performance_lists.model_call, &used_operation);
        }
        if used_operation.is_listed(&performance_lists.worker_operations) {
            self.add_candidate(&performance_lists.worker_queue, &used_operation);
        }

        // add a query for each element, a read of every row and a query with no row limit
        if repeating_context.is_some() && self.is_loop_query(&used_operation) {
            self.add_candidate(&performance_lists.loop_query, &used_operation);
        }
        match self.find_read_result(&used_operation) {
            ReadResult::Collection => self.add_candidate(&performance_lists.database_read, &used_operation),
            ReadResult::Stream => self.stream_reads.push(operation_index),
            ReadResult::Limited => {}
        }
        self.read_collected_stream(&used_operation);
        if self.is_unlimited_query_read(&used_operation) {
            self.add_candidate(&performance_lists.database_read, &used_operation);
        }

        // add a blocking call where the thread must stay free
        if self.is_blocking_operation(&used_operation) && self.must_not_block(&used_operation.operation_fact) {
            self.add_candidate(&performance_lists.blocking_request, &used_operation);
        }

        // go on only if the operation starts a task for each element that nothing limits
        let has_unlimited_start = repeating_context
            .is_some_and(|context_id| self.is_unlimited_start(&used_operation) && !self.is_limited_context(context_id));
        if !has_unlimited_start {
            return;
        }

        // the second argument is the executor
        let mut found_candidate = used_operation.to_candidate(self.file_typing, &performance_lists.fan_out);
        let argument_ids = self
            .file_typing
            .file_facts()
            .list_arguments(&used_operation.operation_fact);
        let has_executor = argument_ids.len() > 1;

        // say where a task with no executor runs. its pool limits the threads and never the waiting calls
        if used_operation.is_listed(&performance_lists.start_operations) && !has_executor {
            found_candidate.operation_text.push_str(SHARED_POOL_NOTE);
        }
        self.found_candidates.push(found_candidate);
    }

    /// Adds a candidate of a check at an operation's line.
    fn add_candidate(&mut self, check_name: &'link CheckName, used_operation: &UsedOperation) {
        let found_candidate = used_operation.to_candidate(self.file_typing, check_name);
        self.found_candidates.push(found_candidate);
    }

    /// Says whether a value's type is or extends a class of a list.
    fn has_listed_type(&self, value_type: ValueType, is_listed: impl Fn(&FactId) -> bool) -> bool {
        self.file_typing.list_outside_names(value_type).iter().any(is_listed)
    }

    /// Says whether a value is a repository of either kind.
    fn is_repository(&self, value_type: ValueType) -> bool {
        let linked_rules = &self.file_typing.link_index().linked_rules;
        self.has_listed_type(value_type, |type_name| linked_rules.is_repository_type(*type_name))
    }

    /// Returns the full name of the Kotlin function outside the selection that a call's name stands for.
    fn find_outside_function(&mut self, call_name: FactId) -> FactId {
        self.file_typing.file_scope.resolve_callable(call_name).outside_name
    }
}
