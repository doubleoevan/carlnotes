//! Finds the calls that start work for each element of a list at once with no limit.

use super::PerformanceReader;
use super::repeating_contexts::{MAXIMUM_READ_LISTS, list_spread_lists};
use crate::linked_checks::NameSet;
use crate::php_syntax::facts::{ContextKind, FactId, PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::name_roles::ClosureInput;
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};

/// Holds the index of the argument that limits what a pool runs together.
const POOL_LIMIT_INDEX: usize = 1;

/// Limits the closures of one file whose loops the check looks for, because each search reads every loop of the file.
const MAXIMUM_SEARCHED_CLOSURES: usize = 256;

/// Says what limits the length of a list.
enum ListLength {
    /// Marks a list with a length that the code limits.
    Limited,
    /// Marks a list with any length.
    Unlimited,
    /// Holds the lists that give a list its length.
    DependsOnLists(Vec<FactId>),
}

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
            let call_name = link_index.lower_name(chain_call.member_name);
            performance_lists.collecting_methods.contains(&call_name)
        });
        let collected_values = file_typing.file_facts.list_values(collecting_call?.argument_list);
        collected_values.first().copied()
    }

    /// Says whether the code limits the length of a list. Every list that gives it its length has to be limited.
    fn has_limited_length(&mut self, first_list: FactId) -> bool {
        let mut waiting_lists = vec![first_list];
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_list) = waiting_lists.pop() else {
                return true;
            };
            match self.read_list_length(waiting_list) {
                ListLength::Limited => {}
                ListLength::Unlimited => return false,
                ListLength::DependsOnLists(source_lists) => waiting_lists.extend(source_lists),
            }
        }
        false
    }

    /// Reads what limits the length of a list.
    fn read_list_length(&mut self, list_value: FactId) -> ListLength {
        let (link_index, file_facts) = (self.file_typing.link_index, self.file_typing.file_facts);
        if self.has_fixed_length(list_value) {
            return ListLength::Limited;
        }
        match file_facts.expression(list_value) {
            // go on with every list that the code spreads into an array. the rest is as long as the code writes it
            PhpExpression::Array(item_list) => ListLength::DependsOnLists(list_spread_lists(file_facts, item_list)),

            // go on with the list that a method is called on
            PhpExpression::Call {
                object_value,
                method_name,
                ..
            } => {
                // compare the method's name with the ones that limit the length
                let method_name = link_index.lower_name(method_name);
                if self.performance_lists.limiting_methods.contains(&method_name) {
                    ListLength::Limited
                } else {
                    ListLength::DependsOnLists(vec![object_value])
                }
            }

            // go on with the list beside the closure of `array_map`, which is as long as the result
            PhpExpression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let function_name = link_index.lower_name(function_name);
                if self.performance_lists.limiting_functions.contains(&function_name) {
                    return ListLength::Limited;
                }
                match (
                    self.file_typing.find_element_list(function_name, argument_list, 0),
                    file_facts.list_values(argument_list),
                ) {
                    (Some(element_list), _) => ListLength::DependsOnLists(vec![element_list]),
                    // count the list of a function that gets nothing as unlimited, because only its own code knows it
                    (None, []) => ListLength::Unlimited,
                    (None, argument_values) => ListLength::DependsOnLists(argument_values.to_vec()),
                }
            }

            // follow the values that a value stands for
            PhpExpression::NamedArgument {
                argument_value: inner_value,
                ..
            }
            | PhpExpression::ChangedVariable {
                changing_call: inner_value,
                ..
            } => ListLength::DependsOnLists(vec![inner_value]),
            PhpExpression::Choice(value_list) => {
                ListLength::DependsOnLists(file_facts.list_values(value_list).to_vec())
            }
            PhpExpression::Closure(context_id) => self.read_started_requests(context_id),
            PhpExpression::AppendedList { added_item, .. } => self.find_loop_lists(added_item),

            // count one of several batches as limited
            PhpExpression::ItemOf(batch_list) | PhpExpression::Element(batch_list)
                if self.holds_batches(batch_list) =>
            {
                ListLength::Limited
            }
            PhpExpression::ClosureParameter {
                context_id,
                parameter_index: 0,
            } if self.takes_batch(context_id) => ListLength::Limited,
            _ => ListLength::Unlimited,
        }
    }

    /// Reads what limits the requests that the closure of a pool starts. The closure returns them, or it starts one
    /// after another in a loop.
    fn read_started_requests(&mut self, closure_id: FactId) -> ListLength {
        let code_contexts = &self.file_typing.file_facts.contexts;
        let returned_value = code_contexts
            .get(closure_id as usize)
            .map_or(UNKNOWN_EXPRESSION, |closure_context| closure_context.returned_value);
        if returned_value != UNKNOWN_EXPRESSION {
            return ListLength::DependsOnLists(vec![returned_value]);
        }

        // count a closure past the limit as one with no loop
        if self.searched_closure_count == MAXIMUM_SEARCHED_CLOSURES {
            return ListLength::Limited;
        }
        self.searched_closure_count += 1;

        // read the loops right inside the closure
        let mut loop_lists = Vec::new();
        for php_context in code_contexts
            .iter()
            .filter(|php_context| php_context.parent == closure_id)
        {
            match php_context.kind {
                ContextKind::ItemLoop => loop_lists.push(php_context.list_or_call),
                ContextKind::ConditionLoop => return ListLength::Unlimited,
                ContextKind::Closure | ContextKind::Batch => {}
            }
        }
        ListLength::DependsOnLists(loop_lists)
    }

    /// Finds the lists whose loops add an item to another list, as in
    /// `foreach ($urls as $url) { $promises[] = $client->getAsync($url); }`.
    fn find_loop_lists(&self, added_item: FactId) -> ListLength {
        let file_facts = self.file_typing.file_facts;
        let mut loop_lists = Vec::new();
        let mut waiting_values = vec![added_item];

        // look inside the item for the elements of a loop
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_value) = waiting_values.pop() else {
                break;
            };
            match file_facts.expression(waiting_value) {
                PhpExpression::ItemOf(loop_list) | PhpExpression::KeyOf(loop_list) => loop_lists.push(loop_list),
                php_expression => {
                    file_facts.visit_inner_values(php_expression, &mut |inner_value| waiting_values.push(inner_value));
                }
            }
        }

        // go on with the lists of the loops. an item that names no loop says nothing about how many there are
        if loop_lists.is_empty() {
            ListLength::Unlimited
        } else {
            ListLength::DependsOnLists(loop_lists)
        }
    }

    /// Says whether a closure gets a batch of a larger list, as the one of `chunk` and the one of an `each` over
    /// chunks do.
    fn takes_batch(&self, closure_id: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let closure_context = file_facts.contexts.get(closure_id as usize);
        let receiving_call = closure_context.map(|closure_context| file_facts.expression(closure_context.list_or_call));
        let Some(PhpExpression::Call {
            object_value,
            method_name,
            ..
        }) = receiving_call
        else {
            return false;
        };

        // read what the receiving method gives its closure
        match self.file_typing.link_index.find_method_roles(method_name).closure_input {
            ClosureInput::Batch => true,
            ClosureInput::EachElement => self.holds_batches(object_value),
            _ => false,
        }
    }
}
