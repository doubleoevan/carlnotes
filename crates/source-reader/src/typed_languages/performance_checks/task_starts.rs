//! Finds the operations that start a task with no pool limit and what limits the tasks of a loop or a lambda.

use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{FactId, OperationKind, to_operation_index};
use crate::typed_languages::performance_checks::{MAXIMUM_CONTEXT_DEPTH, PerformanceReader};

impl PerformanceReader<'_, '_, '_> {
    /// Says whether an operation starts a task that no pool limits. No pool limits a task for the shared pool, a task
    /// for an executor with no thread limit, a virtual thread or a coroutine.
    pub(super) fn is_unlimited_start(&mut self, used_operation: &UsedOperation) -> bool {
        let performance_lists = self.performance_lists;
        if !used_operation.is_call {
            return false;
        }

        // the arguments say which executor runs the task
        let call_name = used_operation.operation_fact.name;
        let argument_ids = self
            .file_typing
            .file_facts()
            .list_arguments(&used_operation.operation_fact);

        // a task with an executor argument runs on that executor. a task alone runs on the shared pool
        if used_operation.is_listed(&performance_lists.start_operations) {
            let executor_id = argument_ids.get(1).copied();
            return executor_id.is_none_or(|executor_id| self.is_unlimited_executor(executor_id));
        }

        // a task given to an executor runs on that executor. a listed operation starts a thread with no limit
        if used_operation.operation_fact.kind == OperationKind::Call
            && performance_lists.submit_operations.contains(&call_name)
        {
            return self.is_unlimited_executor(used_operation.operation_fact.receiver);
        }
        if used_operation.is_listed(&performance_lists.thread_operations) {
            return true;
        }

        // a coroutine starts through a listed Kotlin function that the code calls with or without a scope
        let function_name = match used_operation.operation_fact.kind {
            OperationKind::BareCall => used_operation.operation_resolution.outside_function,
            _ => self.find_outside_function(call_name),
        };
        performance_lists.start_functions.contains(&function_name)
    }

    /// Says whether a value is an executor that a listed operation made with no thread limit. An executor that the
    /// file does not show the making of counts as limited.
    fn is_unlimited_executor(&mut self, expression_id: FactId) -> bool {
        let unlimited_operations = &self.performance_lists.unlimited_executor_operations;

        // follow the value to the call that made it
        self.file_typing.has_origin(expression_id, |file_typing, origin_id| {
            let executor_index = to_operation_index(origin_id);
            let made_executor =
                executor_index.and_then(|operation_index| UsedOperation::read(file_typing, operation_index));
            made_executor.is_some_and(|made_executor| made_executor.is_listed(unlimited_operations))
        })
    }

    /// Says whether something limits the tasks that a loop or a lambda starts. The limit is a fixed number of
    /// elements, a semaphore inside the loop or the lambda, or chunks that each finish before the next chunk starts.
    pub(super) fn is_limited_context(&mut self, repeating_context: FactId) -> bool {
        // a semaphore inside the loop or the lambda limits the tasks. so does a fixed number of elements
        let file_facts = self.file_typing.file_facts();
        let has_semaphore = self
            .semaphore_contexts
            .iter()
            .any(|semaphore_context| self.is_inside(*semaphore_context, repeating_context));
        if has_semaphore || self.has_fixed_source(repeating_context) {
            return true;
        }

        // start at the loop or the lambda that starts the tasks and step out through its parents
        let mut context_id = repeating_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let Some(context_fact) = file_facts.contexts.get(context_id as usize).copied() else {
                break;
            };

            // chunks limit the tasks if the loop or the lambda over the chunks waits for the tasks of each chunk
            if context_fact.is_awaited && self.comes_from_chunks(context_fact.receiver) {
                return true;
            }
            context_id = context_fact.parent;
        }
        false
    }

    /// Says whether `inner_context` is `outer_context` or sits inside `outer_context`.
    fn is_inside(&self, inner_context: FactId, outer_context: FactId) -> bool {
        // walk from the inner loop or lambda outward and stop at the outer loop or lambda
        let file_facts = self.file_typing.file_facts();
        let mut context_id = inner_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            if context_id == outer_context {
                return true;
            }

            // step to the parent. the walk ends after the outermost loop or lambda of the function
            let Some(context_fact) = file_facts.contexts.get(context_id as usize) else {
                break;
            };
            context_id = context_fact.parent;
        }
        false
    }

    /// Says whether a loop or a lambda runs a number of times that the code fixes. The code fixes a count between
    /// literals and a collection that a listed call makes from the elements that the call writes. A call with one
    /// element that is no constant fixes nothing because that element can be a whole array.
    fn has_fixed_source(&mut self, context_id: FactId) -> bool {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let Some(context_fact) = file_facts.contexts.get(context_id as usize).copied() else {
            return false;
        };

        // a literal source fixes the number. so does a collection that a listed call makes from written elements
        context_fact.has_literal_source
            || self
                .file_typing
                .has_origin(context_fact.receiver, |file_typing, origin_id| {
                    // only an operation of this file can make the collection
                    let Some(origin_operation) = to_operation_index(origin_id)
                        .and_then(|operation_index| file_facts.operations.get(operation_index))
                    else {
                        return false;
                    };

                    // one element that is no constant can be a whole array. a call with that element alone fixes
                    // nothing
                    let element_ids = file_facts.list_arguments(origin_operation);
                    performance_lists
                        .literal_collection_operations
                        .contains(&origin_operation.name)
                        && match element_ids {
                            [element_id] => file_typing.is_constant_value(*element_id),
                            _ => true,
                        }
                })
    }
}
