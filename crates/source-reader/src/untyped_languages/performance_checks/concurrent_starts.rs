//! Finds the calls that start work for each element of a list at once with no limit.

use std::collections::HashSet;
use std::mem;

use super::PerformanceReader;
use super::repeating_contexts::{MAXIMUM_CONTEXT_DEPTH, RunFrequency};
use crate::linked_checks::NameSet;
use crate::untyped_languages::facts::{ContextFact, ContextKind, Expression, FactId, UNKNOWN_EXPRESSION};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};

/// Holds the index of the argument that limits what a pool runs together.
const POOL_LIMIT_INDEX: usize = 1;

impl PerformanceReader<'_, '_, '_> {
    /// Says whether an operation starts everything in a list at once, with a list of any length and no limit.
    pub(super) fn starts_unlimited_work(&mut self, used_operation: &UsedOperation) -> bool {
        let started_list = self.find_started_list(used_operation);
        started_list.is_some_and(|started_list| !self.has_limited_length(started_list))
    }

    /// Finds the list whose work an operation starts with no limit on what runs together.
    fn find_started_list(&self, used_operation: &UsedOperation) -> Option<FactId> {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let link_index = file_typing.link_index;
        let first_argument = file_typing
            .file_facts
            .list_values(used_operation.argument_list)
            .first()
            .copied();

        // take the list of a function of a promise library, which limits nothing
        if used_operation.operation_kind == OperationKind::Function {
            let is_start_function = used_operation.is_listed_function(file_typing, &performance_lists.start_functions);
            return first_argument.filter(|_| is_start_function);
        }

        // take the list of a method of a promise library or of `Concurrency`, which limits nothing either
        if used_operation.is_listed(file_typing, &performance_lists.start_operations) {
            return first_argument;
        }

        // look for a limit among the arguments, as in `Http::pool($requests, concurrency: 5)`
        let limit_text = link_index.name_table.text(performance_lists.limit_name);
        if used_operation.is_listed(file_typing, &performance_lists.pool_operations) {
            let limit_argument = file_typing.find_argument(used_operation.argument_list, limit_text, POOL_LIMIT_INDEX);
            return first_argument.filter(|_| limit_argument.is_none());
        }

        // look for a limit among the calls, as in `Http::batch($requests)->concurrency(5)->send()`
        if !used_operation.is_listed(file_typing, &performance_lists.send_operations)
            || used_operation.follows_call(file_typing, &NameSet::from_iter([performance_lists.limit_name]))
        {
            return None;
        }

        // find the requests that `batch` gets and `send` starts
        let mut chain_calls = used_operation.call_chain.iter();
        let collecting_call = chain_calls.find(|chain_call| {
            let call_name = link_index.name_key(chain_call.member_name);
            performance_lists.collecting_methods.contains(&call_name)
        });
        let collected_values = file_typing.file_facts.list_values(collecting_call?.argument_list);
        collected_values.first().copied()
    }

    /// Says whether an operation starts one task for each element of a list of any length, as `Thread.new` does in the
    /// block of `urls.map`.
    pub(super) fn starts_repeated_task(&mut self, used_operation: &UsedOperation) -> bool {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let starts_task = used_operation.is_listed(file_typing, &performance_lists.task_operations)
            || used_operation.is_listed_function(file_typing, &performance_lists.task_functions);
        if !starts_task {
            return false;
        }

        // leave out a task that goes to a pool, as in `Future.execute(executor: pool)`
        let limit_text = file_typing.link_index.name_table.text(performance_lists.limit_name);
        let task_pool = file_typing.find_argument(used_operation.argument_list, limit_text, usize::MAX);
        if task_pool.is_some() {
            return false;
        }

        // look at the list whose elements the tasks are for
        let repeated_list = self.find_repeated_list(used_operation.operation_fact.context);
        repeated_list.is_some_and(|repeated_list| {
            !file_typing.value_type(repeated_list).is_limited && !self.has_limited_length(repeated_list)
        })
    }

    /// Finds the list whose loop or closure runs code once for each element.
    fn find_repeated_list(&self, first_context: FactId) -> Option<FactId> {
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let context_fact = *self.file_typing.file_facts.contexts.get(context_id as usize)?;
            match self.run_frequencies.get(context_id as usize)? {
                RunFrequency::EachElement => return self.find_element_source(context_fact),
                RunFrequency::Once | RunFrequency::Later => return None,
                RunFrequency::UntilEnd | RunFrequency::AsOuterCode => context_id = context_fact.parent,
            }
        }
        None
    }

    /// Finds the list that a loop goes through or whose elements a call gives to its closure. Returns none for a list
    /// that nothing tells and for a call that limits its rounds itself.
    fn find_element_source(&self, context_fact: ContextFact) -> Option<FactId> {
        let link_index = self.file_typing.link_index;
        let source_value = context_fact.list_or_call;
        let element_list = match self.file_typing.file_facts.expression(source_value) {
            _ if context_fact.kind == ContextKind::ItemLoop => source_value,
            Expression::Call {
                object_value,
                method_name,
                ..
            } => {
                let method_key = link_index.name_key(method_name);
                let limits_rounds = self.performance_lists.limiting_methods.contains(&method_key);
                if limits_rounds || self.file_typing.called_function(source_value).is_some() {
                    return None;
                }

                // take the list that the call gets as an argument, or else its object
                let read_arguments = link_index
                    .linked_language
                    .list_read_arguments(self.file_typing, source_value);
                read_arguments.first().copied().unwrap_or(object_value)
            }
            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => self
                .file_typing
                .find_element_list(link_index.name_key(function_name), argument_list, 0)?,
            _ => return None,
        };
        (element_list != UNKNOWN_EXPRESSION).then_some(element_list)
    }

    /// Adds a candidate for each repeated task, unless its function limits how many tasks run together or waits for the
    /// task before it starts the next one.
    pub(super) fn add_repeated_tasks(&mut self, used_operations: &[UsedOperation]) {
        if self.repeated_tasks.is_empty() {
            return;
        }

        // find the functions with a limit, and the tasks that the code waits for in the same round
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let mut limited_functions = HashSet::new();
        let mut awaited_tasks = HashSet::new();
        for used_operation in used_operations {
            let operation_fact = used_operation.operation_fact;
            if used_operation.is_listed(file_typing, &performance_lists.task_limits) {
                limited_functions.insert(operation_fact.function);
            }

            // keep the task with the code around the call that waits for it
            let method_name = file_typing.link_index.name_key(used_operation.operation_name);
            if performance_lists.waiting_methods.contains(&method_name) {
                awaited_tasks.insert((used_operation.object_value, operation_fact.context));
            }
        }

        // keep the other tasks
        let mut repeated_tasks = mem::take(&mut self.repeated_tasks);
        repeated_tasks.retain(|repeated_task| {
            let operation_fact = repeated_task.operation_fact;
            let is_awaited = awaited_tasks.contains(&(operation_fact.expression, operation_fact.context));
            !is_awaited && !limited_functions.contains(&operation_fact.function)
        });

        // add a candidate for each
        for repeated_task in repeated_tasks {
            self.add_candidate(&performance_lists.fan_out, repeated_task);
        }
    }
}
