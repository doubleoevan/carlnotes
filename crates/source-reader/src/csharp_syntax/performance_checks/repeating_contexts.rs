//! Says how often the code of each loop and of each lambda runs.

use super::{MAXIMUM_CONTEXT_DEPTH, PerformanceReader};
use crate::csharp_syntax::performance_checks::query_values::QueryRows;
use crate::typed_languages::facts::{ContextFact, ContextKind, FactId, NO_FACT, OperationFact};

/// Says how often the code of a loop or of a lambda runs. A later kind wins over an earlier one.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) enum RunFrequency {
    /// Runs once, or only a few times.
    Once,
    /// Runs again as long as a condition holds. The reader can't tell what the loop walks.
    WhileTrue,
    /// Runs once for each item of a list.
    EachItem,
    /// Never runs in the program, because the code is a part of a query.
    InQuery,
}

impl PerformanceReader<'_, '_, '_> {
    /// Finds how often each loop and each lambda runs. One inside another runs at least as often as the outer one.
    pub(super) fn read_run_frequencies(&mut self) {
        let batch_loops = self.list_batch_loops();
        for (context_id, context_fact) in (0..).zip(&self.file_typing.file_facts().contexts) {
            // a lambda that no call takes, such as the handler of an event, runs apart from the code around it
            let is_lambda = context_fact.kind == ContextKind::Lambda;
            if is_lambda && context_fact.name == NO_FACT {
                self.run_frequencies.push(RunFrequency::Once);
                continue;
            }

            // the loop or the lambda around this one is earlier in the list
            let outer_frequency = self.frequency_of_context(context_fact.parent);
            let own_frequency = if batch_loops.contains(&context_id) {
                RunFrequency::Once
            } else if is_lambda {
                self.find_lambda_frequency(context_fact)
            } else {
                self.find_loop_frequency(context_fact)
            };

            // code inside both runs as often as the one of them that repeats more
            self.run_frequencies.push(own_frequency.max(outer_frequency));
        }
    }

    /// Returns how often the code of a loop or of a lambda runs. Code outside every one runs once.
    pub(super) fn frequency_of_context(&self, context_id: FactId) -> RunFrequency {
        let run_frequency = self.run_frequencies.get(context_id as usize);
        run_frequency.copied().unwrap_or(RunFrequency::Once)
    }

    /// Finds how often a loop runs its body.
    fn find_loop_frequency(&mut self, context_fact: &ContextFact) -> RunFrequency {
        if context_fact.has_no_rows {
            return RunFrequency::Once;
        }
        if context_fact.is_while {
            return RunFrequency::WhileTrue;
        }

        // a loop up to a number that the code chooses ends soon
        let has_chosen_end = context_fact.has_literal_source || self.is_chosen_count(context_fact.receiver);
        if !has_chosen_end && self.find_list_size(context_fact.receiver).can_repeat_query() {
            RunFrequency::EachItem
        } else {
            RunFrequency::Once
        }
    }

    /// Finds how often a lambda runs. The call that takes the lambda decides.
    fn find_lambda_frequency(&mut self, context_fact: &ContextFact) -> RunFrequency {
        let list_calls = &self.performance_lists.lists;
        let is_each_row_operation = list_calls.each_row_operations.contains(&context_fact.name);
        if !is_each_row_operation && self.is_query(context_fact.receiver) {
            return RunFrequency::InQuery;
        }

        // any other call runs its lambda once or later
        let is_repeated_lambda =
            is_each_row_operation || list_calls.per_element_operations.contains(&context_fact.name);
        if is_repeated_lambda && self.find_list_size(context_fact.receiver).can_repeat_query() {
            RunFrequency::EachItem
        } else {
            RunFrequency::Once
        }
    }

    /// Says whether code can be a part of a query that the read can't see: it is in a lambda of a call on a value that
    /// no declaration shows to be a list. An async lambda never is.
    pub(super) fn can_be_in_query(&mut self, context_id: FactId) -> bool {
        let file_contexts = &self.file_typing.file_facts().contexts;
        let per_element_operations = &self.performance_lists.lists.per_element_operations;
        for outer_context_id in self.list_outer_contexts(context_id) {
            let context_fact = &file_contexts[outer_context_id as usize];
            if context_fact.kind == ContextKind::Loop || context_fact.is_async {
                return false;
            }

            // every type of a list is outside the repository or extends such a type
            let list_type = self.file_typing.type_of(context_fact.receiver);
            let is_known_list = if list_type.base_type.is_none() {
                list_type.argument_count > 0
            } else {
                !self.file_typing.list_outside_names(list_type).is_empty()
            };

            // a lambda of any other value can be a part of a query
            if !is_known_list && per_element_operations.contains(&context_fact.name) {
                return true;
            }
        }
        false
    }

    /// Lists the `while` loops that read or change a limited number of rows in each round. Each round works on many
    /// rows at once.
    fn list_batch_loops(&mut self) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts();
        let is_while_loop = |operation_fact: &&OperationFact| {
            let context_fact = file_facts.contexts.get(operation_fact.context as usize);
            context_fact.is_some_and(|context_fact| context_fact.is_while)
        };

        // a call inside the loop shows how many rows one round works on
        let loop_calls = file_facts.operations.iter().filter(is_while_loop);
        loop_calls
            .filter(|operation_fact| self.has_limited_rows(operation_fact))
            .map(|operation_fact| operation_fact.context)
            .collect()
    }

    /// Says whether a call runs a query that limits its rows. A bulk change takes the query as its first argument.
    fn has_limited_rows(&mut self, operation_fact: &OperationFact) -> bool {
        let query_lists = &self.performance_lists.queries;
        let is_receiver_query = query_lists.load_operations.contains(&operation_fact.name)
            || query_lists.run_operations.contains(&operation_fact.name);

        // look at the value before the call and at its first argument
        let first_argument = self.file_typing.file_facts().first_argument(operation_fact);
        let mut query_ids = is_receiver_query
            .then_some(operation_fact.receiver)
            .into_iter()
            .chain(first_argument);
        query_ids.any(|query_id| self.find_query_rows(query_id) == Some(QueryRows::Limited))
    }

    /// Lists a loop or a lambda and those around it, from the inner to the outer.
    pub(super) fn list_outer_contexts(&self, context_id: FactId) -> Vec<FactId> {
        let file_contexts = &self.file_typing.file_facts().contexts;
        let mut outer_contexts = Vec::new();
        let mut current_id = context_id;

        // go from each context to the one around it
        while let Some(context_fact) = file_contexts.get(current_id as usize)
            && outer_contexts.len() < MAXIMUM_CONTEXT_DEPTH
            && current_id != NO_FACT
        {
            outer_contexts.push(current_id);
            current_id = context_fact.parent;
        }

        // the first one is the context itself
        outer_contexts
    }
}
