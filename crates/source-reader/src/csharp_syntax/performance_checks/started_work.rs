//! Finds work that starts for each item of a list with no limit on how much of it is under way.

use super::PerformanceReader;
use super::repeating_contexts::RunFrequency;
use super::short_lists::ListSize;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{
    ContextKind, Expression, FactId, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};

/// Limits the calls between a list of tasks and the call that starts them.
const MAXIMUM_TASK_STEPS: usize = 8;

impl PerformanceReader<'_, '_, '_> {
    /// Marks the loops, the lambdas and the function around an operation that waits for a free place of a semaphore.
    pub(super) fn read_semaphore(&mut self, operation_index: usize) {
        let Some(used_operation) = UsedOperation::read(self.file_typing, operation_index) else {
            return;
        };
        if !used_operation.is_listed(&self.performance_lists.fan_out.semaphore_operations) {
            return;
        }

        // mark the loops and the lambdas around the operation, and find the function
        let operation_fact = &used_operation.operation_fact;
        self.limited_contexts
            .extend(self.list_outer_contexts(operation_fact.context));
        let used_function = self
            .file_typing
            .file_facts()
            .functions
            .get(operation_fact.function as usize);

        // keep the name of the function, because code that calls the function waits too
        if let Some(function_fact) = used_function {
            self.limited_functions.insert(function_fact.name);
        }
    }

    /// Finds the lists that a loop fills with tasks. The loop waits for none of them.
    pub(super) fn read_started_lists(&mut self) {
        let fill_operations = &self.performance_lists.lists.fill_operations;
        for operation_fact in &self.file_typing.file_facts().operations {
            let is_filling =
                operation_fact.kind == OperationKind::Call && fill_operations.contains(&operation_fact.name);
            if !is_filling || self.frequency_of_context(operation_fact.context) != RunFrequency::EachItem {
                continue;
            }

            // a task in the list is work that is under way
            let added_values = self.file_typing.file_facts().list_arguments(operation_fact);
            let has_added_task = added_values
                .iter()
                .any(|added_id| self.file_typing.type_of(*added_id).is_task);

            // a loop that waits for a free place starts only a few at once
            if has_added_task && !self.limited_contexts.contains(&operation_fact.context) {
                self.started_lists.insert(operation_fact.receiver);
            }
        }
    }

    /// Adds an operation that starts work for each item of a list with no limit.
    pub(super) fn read_started_work(&mut self, used_operation: &UsedOperation) {
        let fan_out_lists = &self.performance_lists.fan_out;
        let operation_fact = &used_operation.operation_fact;
        let argument_ids = self.file_typing.file_facts().list_arguments(operation_fact);
        let is_candidate = if used_operation.is_listed(&fan_out_lists.wait_operations) {
            matches!(argument_ids, [tasks_id] if self.has_growing_work(*tasks_id))
        } else if used_operation.is_listed(&fan_out_lists.parallel_operations) {
            // an option can limit how much runs at once
            let mut option_ids = argument_ids.iter().skip(1);
            let has_limit = option_ids.any(|option_id| self.limited_options.contains(option_id));
            let list_id = argument_ids.first().copied();
            !has_limit && list_id.is_some_and(|list_id| self.find_list_size(list_id) == ListSize::Growing)
        } else {
            // a loop starts the work and does not wait for it
            used_operation.is_listed(&fan_out_lists.start_operations)
                && !operation_fact.is_awaited
                && self.frequency_of_context(operation_fact.context) == RunFrequency::EachItem
                && !self.limited_contexts.contains(&operation_fact.context)
        };

        // list the call that starts the work or waits for all of it
        if is_candidate {
            self.add_candidate(&fan_out_lists.check_name, used_operation);
        }
    }

    /// Says whether a list of tasks has one for each item of a list that grows with the data.
    fn has_growing_work(&mut self, tasks_id: FactId) -> bool {
        let file_facts = self.file_typing.file_facts();
        let performance_lists = self.performance_lists;
        let mut current_id = tasks_id;
        for _ in 0..MAXIMUM_TASK_STEPS {
            if self.started_lists.contains(&current_id) {
                return true;
            }

            // go back to the call that makes the tasks
            match file_facts.expression(current_id) {
                Expression::Typed { origin_id, .. } => current_id = origin_id,
                Expression::Result {
                    receiver_id,
                    member_name,
                } => {
                    // a call that copies or filters the tasks starts none
                    if !performance_lists.fan_out.map_operations.contains(&member_name) {
                        current_id = receiver_id;
                        continue;
                    }
                    return self.find_list_size(receiver_id) == ListSize::Growing
                        && self.has_unlimited_work(current_id, receiver_id, member_name);
                }
                _ => return false,
            }
        }
        false
    }

    /// Says whether the lambda of a call on a list starts work and waits for no free place before it. A lambda with no
    /// call only reads a task that is under way. A name in place of a lambda is a method that starts work.
    fn has_unlimited_work(&self, call_id: FactId, list_id: FactId, called_name: FactId) -> bool {
        let lambda_id = self.find_lambda(call_id, list_id, called_name);
        lambda_id.is_none_or(|lambda_id| {
            self.calling_contexts.contains(&lambda_id) && !self.limited_contexts.contains(&lambda_id)
        })
    }

    /// Finds the lambda that a call on a list gets. Calls of one name on one list get their lambdas in order.
    fn find_lambda(&self, call_id: FactId, list_id: FactId, called_name: FactId) -> Option<FactId> {
        let file_facts = self.file_typing.file_facts();
        let call_index =
            to_operation_index(call_id).filter(|operation_index| *operation_index < file_facts.operations.len());
        let call_context = call_index.map(|operation_index| file_facts.operations[operation_index].context);

        // count the calls of the name on the list before this one
        let earlier_operations = file_facts.operations.iter().take(call_index.unwrap_or_default());
        let earlier_calls = earlier_operations.filter(|operation_fact| {
            (operation_fact.receiver, operation_fact.name) == (list_id, called_name)
                && Some(operation_fact.context) == call_context
                && file_facts.first_argument(operation_fact) == Some(UNKNOWN_EXPRESSION)
        });

        // a query in query syntax is no operation, so the first lambda of its list counts
        let mut lambda_ids = (0..).zip(&file_facts.contexts).filter(|(_, context_fact)| {
            context_fact.kind == ContextKind::Lambda
                && (context_fact.receiver, context_fact.name) == (list_id, called_name)
                && call_context.is_none_or(|call_context| context_fact.parent == call_context)
        });
        lambda_ids.nth(earlier_calls.count()).map(|(lambda_id, _)| lambda_id)
    }
}
