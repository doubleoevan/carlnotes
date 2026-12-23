//! Lists the Performance candidates of one Java or Kotlin file from its uses and annotations.
//!
//! A type or a function counts only through an import or a declaration. A use on a value with no known type is no
//! candidate.

// the reader's checks for a blocking call, a query, a repeating loop or lambda, a start of a task and a worker
mod blocking_requests;
mod database_queries;
mod repeating_contexts;
mod task_starts;
mod worker_annotations;

use std::collections::HashSet;

use crate::jvm_syntax::check_candidates::{FoundCandidate, UsedOperation};
use crate::jvm_syntax::facts::{FactId, NO_FACT};
use crate::jvm_syntax::linked_rules::{CheckName, PerformanceLists};
use crate::jvm_syntax::performance_checks::database_queries::ReadResult;
use crate::jvm_syntax::value_types::ValueType;
use crate::jvm_syntax::value_typing::FileTyping;

/// Limits the loops and lambdas that a walk out of one use visits.
const MAXIMUM_CONTEXT_DEPTH: usize = 64;

/// Ends the observation of a task that starts with no executor.
const SHARED_POOL_NOTE: &str = " on the shared pool, where the calls queue without limit";

/// Reads the Performance candidates of one file.
struct PerformanceReader<'typing, 'link, 'paths> {
    /// Types the file's values.
    file_typing: &'typing mut FileTyping<'link, 'paths>,
    /// Holds the Performance lists.
    performance_lists: &'link PerformanceLists,
    /// Lists the candidates in the order of the uses.
    found_candidates: Vec<FoundCandidate<'link>>,
    /// Marks the functions that limit the rows of a query.
    limited_functions: HashSet<FactId>,
    /// Lists the loops and lambdas that hold a use of a semaphore.
    semaphore_contexts: Vec<FactId>,
    /// Lists the places of the repository reads that return a stream of every row.
    stream_reads: Vec<usize>,
}

/// Lists the Performance candidates of one file.
pub fn list_performance_candidates<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    performance_lists: &'link PerformanceLists,
) -> Vec<FoundCandidate<'link>> {
    let use_count = file_typing.file_facts().uses.len();
    let mut performance_reader = PerformanceReader {
        file_typing,
        performance_lists,
        found_candidates: Vec::new(),
        limited_functions: HashSet::new(),
        semaphore_contexts: Vec::new(),
        stream_reads: Vec::new(),
    };

    // read the limits before the uses. a limit counts for the uses before the limit too
    performance_reader.read_limits();
    for use_place in 0..use_count {
        performance_reader.read_use(use_place);
    }
    performance_reader.add_worker_annotations();
    performance_reader.found_candidates
}

impl<'link> PerformanceReader<'_, 'link, '_> {
    /// Finds the functions that limit the rows of a query and the loops and lambdas that use a semaphore.
    fn read_limits(&mut self) {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        for (use_place, jvm_use) in file_facts.uses.iter().enumerate() {
            // mark a function that limits the rows of a query
            if performance_lists.query_limit_operations.contains(&jvm_use.name) {
                self.limited_functions.insert(jvm_use.function);
            }

            // list the classes that the receiver of a use inside a loop or a lambda is or extends
            if jvm_use.context == NO_FACT {
                continue;
            }
            let receiver_type = self.file_typing.resolve_use(use_place).receiver_type;
            let receiver_names = self.file_typing.list_outside_names(receiver_type);

            // keep where a semaphore is used. the starts around that use stay inside its limit
            if receiver_names
                .iter()
                .any(|type_name| performance_lists.semaphore_types.contains(type_name))
            {
                self.semaphore_contexts.push(jvm_use.context);
            }
        }
    }

    /// Reads the candidates of one use.
    fn read_use(&mut self, use_place: usize) {
        // read the use and find the loop or the lambda around the use that runs once for each element
        let performance_lists = self.performance_lists;
        let Some(used_operation) = UsedOperation::read(self.file_typing, use_place) else {
            return;
        };
        let repeating_context = self.find_repeating_context(used_operation.jvm_use.context);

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
            ReadResult::Stream => self.stream_reads.push(use_place),
            ReadResult::Limited => {}
        }
        self.read_collected_stream(&used_operation);
        if self.is_unlimited_query_read(&used_operation) {
            self.add_candidate(&performance_lists.database_read, &used_operation);
        }

        // add a blocking call where the thread must stay free
        if self.is_blocking_operation(&used_operation) && self.must_not_block(&used_operation.jvm_use) {
            self.add_candidate(&performance_lists.blocking_request, &used_operation);
        }

        // go on only if the use starts a task for each element that nothing limits
        let has_unlimited_start = repeating_context
            .is_some_and(|context_id| self.is_unlimited_start(&used_operation) && !self.is_limited_context(context_id));
        if !has_unlimited_start {
            return;
        }

        // say where a task with no executor runs. its pool limits the threads and never the waiting calls
        let mut found_candidate = used_operation.to_candidate(self.file_typing, &performance_lists.fan_out);
        let argument_ids = self.file_typing.file_facts().list_arguments(&used_operation.jvm_use);
        let has_executor = argument_ids.len() > 1;
        if used_operation.is_listed(&performance_lists.start_operations) && !has_executor {
            found_candidate.operation_text.push_str(SHARED_POOL_NOTE);
        }
        self.found_candidates.push(found_candidate);
    }

    /// Adds a candidate of a check at a use's line.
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
