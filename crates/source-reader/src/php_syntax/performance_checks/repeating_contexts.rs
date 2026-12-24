//! Finds the loop or the closure that runs an operation once for each element of a list.

use super::PerformanceReader;
use crate::php_syntax::facts::{
    ContextKind, EMPTY_LIST, FactId, NO_FACT, PhpContext, PhpExpression, PhpFileFacts, PhpOperation, PhpTypeKind,
};
use crate::php_syntax::name_roles::{ClosureInput, FunctionResult};
use crate::php_syntax::used_operations::UsedOperation;

/// Limits the loops and the closures that a walk out of one operation visits.
pub(super) const MAXIMUM_CONTEXT_DEPTH: usize = 64;

/// Limits the lists that the search for a list's length reads.
pub(super) const MAXIMUM_READ_LISTS: usize = 64;

/// Names the method of an enum that lists its cases.
const CASES_METHOD: &str = "cases";

/// Says how often a loop or a closure runs its code for each run of the code around it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum RunFrequency {
    /// Runs the code once for each element of a list.
    EachElement,
    /// Runs the code until a condition ends the loop, as `while` does. One page of rows for each round is no query for
    /// each element.
    UntilEnd,
    /// Runs the code as often as the code around it, as a loop over batches does.
    AsOuterCode,
    /// Runs the code once for many rounds of the loops around it.
    Once,
    /// Runs the code later and outside the request.
    Later,
}

impl PerformanceReader<'_, '_, '_> {
    /// Reads how often each loop and each closure of the file runs its code.
    pub(super) fn read_run_frequencies(&mut self) {
        for php_context in &self.file_typing.file_facts.contexts {
            let run_frequency = match php_context.kind {
                ContextKind::ItemLoop if self.has_few_items(php_context.list_or_call) => RunFrequency::AsOuterCode,
                ContextKind::ItemLoop => RunFrequency::EachElement,
                ContextKind::ConditionLoop => RunFrequency::UntilEnd,
                ContextKind::Closure => self.read_closure_frequency(*php_context),
                ContextKind::Batch => RunFrequency::Once,
            };
            self.run_frequencies.push(run_frequency);
        }
    }

    /// Finds the innermost loop or closure around an operation that runs it once for each element. The search for a
    /// limited read goes past a loop with a condition, because such a loop reads page after page. Returns `NO_FACT` as
    /// the index for the code of an API resource, which runs once for each row of its list.
    pub(super) fn find_repeating_context(&self, php_operation: PhpOperation, is_limited_read: bool) -> Option<FactId> {
        let mut context_id = php_operation.context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let Some(run_frequency) = self.run_frequencies.get(context_id as usize) else {
                return self.runs_for_each_row(php_operation).then_some(NO_FACT);
            };
            match run_frequency {
                RunFrequency::EachElement => return Some(context_id),
                RunFrequency::UntilEnd if !is_limited_read => return Some(context_id),
                RunFrequency::Once | RunFrequency::Later => return None,
                RunFrequency::UntilEnd | RunFrequency::AsOuterCode => {}
            }
            context_id = self.file_typing.file_facts.contexts[context_id as usize].parent;
        }
        None
    }

    /// Says whether an operation is in the code of an API resource that gets each row of a list.
    fn runs_for_each_row(&self, php_operation: PhpOperation) -> bool {
        let outer_type = self.file_typing.find_outer_type(php_operation.function);
        let received_row = self.file_typing.find_received_row(outer_type);
        received_row.is_some_and(|value_type| value_type.is_item)
    }

    /// Says whether a closure around code runs it later and outside the request.
    pub(super) fn runs_later(&self, first_context: FactId) -> bool {
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            match self.run_frequencies.get(context_id as usize) {
                None => return false,
                Some(RunFrequency::Later) => return true,
                Some(_) => context_id = self.file_typing.file_facts.contexts[context_id as usize].parent,
            }
        }
        false
    }

    /// Reads how often the call that receives a closure runs it.
    fn read_closure_frequency(&mut self, closure_context: PhpContext) -> RunFrequency {
        let (link_index, performance_lists) = (self.file_typing.link_index, self.performance_lists);

        // count the closure of a project's method as a part of the code around it, because the method says nothing
        // about it
        if self.file_typing.called_function(closure_context.list_or_call).is_some() {
            return RunFrequency::AsOuterCode;
        }

        // look at what the call does with its closure. `remember` keeps the result of its closure, and a queue runs its
        // closure later
        let is_run_for_each_element = match self.file_typing.file_facts.expression(closure_context.list_or_call) {
            PhpExpression::Call {
                object_value,
                method_name,
                ..
            } => {
                let method_name = link_index.lower_name(method_name);
                if performance_lists.storing_methods.contains(&method_name) {
                    return RunFrequency::Once;
                }

                // check the object too, because `push` and `call` are common names
                if self.is_background_call(closure_context.list_or_call) {
                    return RunFrequency::Later;
                }

                // check whether the closure runs for each element of the object, as one of `each` does
                let closure_input = link_index.linked_rules.method_roles(method_name).closure_input;
                let has_element_input = matches!(
                    closure_input,
                    ClosureInput::EachElement | ClosureInput::ResultAndElement
                );
                has_element_input && !self.has_few_items(object_value)
            }

            PhpExpression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                // compare the function's name with the ones that keep the result or run the closure later
                let function_name = link_index.lower_name(function_name);
                if performance_lists.storing_functions.contains(&function_name) {
                    return RunFrequency::Once;
                }
                if performance_lists.background_functions.contains(&function_name) {
                    return RunFrequency::Later;
                }

                // check whether the closure runs for each element of the list beside it, as one of `array_map` does
                let element_list = self.file_typing.find_element_list(function_name, argument_list, 0);
                element_list.is_some_and(|element_list| !self.has_few_items(element_list))
            }
            _ => false,
        };
        if is_run_for_each_element {
            RunFrequency::EachElement
        } else {
            RunFrequency::AsOuterCode
        }
    }

    /// Says whether a call gives its closure to a queue or to a schedule.
    fn is_background_call(&self, call_value: FactId) -> bool {
        let receiving_call = UsedOperation::read_call(self.file_typing, call_value);
        receiving_call.is_some_and(|receiving_call| {
            receiving_call.is_listed(self.file_typing, &self.performance_lists.background_operations)
        })
    }

    /// Says whether a loop over a list has few rounds: the code writes each element of the list itself, or the list
    /// holds batches.
    fn has_few_items(&mut self, list_value: FactId) -> bool {
        self.has_fixed_length(list_value) || self.holds_batches(list_value)
    }

    /// Says whether the code writes every item of a list itself. A list that grows each time the code runs has no fixed
    /// length, even if its items are fixed.
    pub(super) fn has_fixed_length(&mut self, first_list: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut waiting_lists = vec![first_list];
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_list) = waiting_lists.pop() else {
                return true;
            };

            // go on with every list that an array or a choice holds, because each of them has to be fixed
            match file_facts.expression(waiting_list) {
                PhpExpression::Constant | PhpExpression::ClassConstant { .. } | PhpExpression::ConstantName { .. } => {}
                PhpExpression::Array(item_list) => waiting_lists.extend(list_spread_lists(file_facts, item_list)),
                PhpExpression::Choice(choice_list) => waiting_lists.extend(file_facts.list_values(choice_list)),

                // accept `collect(OrderStatus::cases())`, which holds the cases that the code of an enum writes
                PhpExpression::Call {
                    object_value,
                    method_name,
                    ..
                } if self.is_case_list(object_value, method_name) => {}
                PhpExpression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.returns_argument_elements(function_name) && !starts_empty_list(file_facts, argument_list) => {
                    let argument_values = file_facts.list_values(argument_list).iter().copied();
                    waiting_lists.extend(argument_values.filter(|argument_value| {
                        !matches!(file_facts.expression(*argument_value), PhpExpression::Closure(_))
                    }));
                }

                // accept a property that nothing changes, because it keeps the items of its declaration
                PhpExpression::Property { .. } if self.known_value_reader.read_known_value(waiting_list).is_fixed() => {
                }

                // go on with the list around an item. a list inside an array of fixed values is written too
                PhpExpression::ItemOf(outer_list) | PhpExpression::Element(outer_list)
                    if self.known_value_reader.read_known_value(waiting_list).is_fixed() =>
                {
                    waiting_lists.push(outer_list);
                }
                _ => return false,
            }
        }
        false
    }

    /// Says whether a call lists the cases of an enum of the read.
    fn is_case_list(&self, object_value: FactId, method_name: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        let object_class = self.file_typing.value_type(object_value).class;
        let linked_type = object_class
            .to_project()
            .and_then(|type_id| link_index.linked_type(type_id));

        // look for the method of an enum, because any other class can have a method of this name
        linked_type.is_some_and(|linked_type| linked_type.kind == PhpTypeKind::Enum)
            && link_index
                .name_table
                .text(method_name)
                .eq_ignore_ascii_case(CASES_METHOD)
    }

    /// Says whether a function returns only elements of its arguments, as `collect` and `array_filter` do.
    fn returns_argument_elements(&self, function_name: FactId) -> bool {
        let function_roles = self.file_typing.link_index.find_function_roles(function_name);
        function_roles.is_some_and(|function_roles| function_roles.result == FunctionResult::SameList)
    }

    /// Says whether each element of a list is a batch of a larger one, as in `array_chunk($ids, 500)` and
    /// `$orders->chunk(500)`.
    pub(super) fn holds_batches(&self, list_value: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        match self.file_typing.file_facts.expression(list_value) {
            PhpExpression::Call { method_name, .. } => {
                link_index.find_method_roles(method_name).closure_input == ClosureInput::Batch
            }

            // look for a function such as `array_chunk`, which splits a list without a closure
            PhpExpression::FunctionCall { function_name, .. } => {
                let function_name = link_index.lower_name(function_name);
                self.performance_lists.batch_functions.contains(&function_name)
            }
            _ => false,
        }
    }
}

/// Says whether a call such as `collect()` or `collect([])` starts an empty list. `push` fills it later.
fn starts_empty_list(file_facts: &PhpFileFacts, argument_list: FactId) -> bool {
    let mut argument_values = file_facts.list_values(argument_list).iter();
    argument_values
        .all(|argument_value| matches!(file_facts.expression(*argument_value), PhpExpression::Array(EMPTY_LIST)))
}

/// Lists the lists that the code spreads into an array.
pub(super) fn list_spread_lists(file_facts: &PhpFileFacts, item_list: FactId) -> Vec<FactId> {
    let item_values = file_facts.list_values(item_list).iter();
    let spread_lists = item_values.filter_map(|item_value| match file_facts.expression(*item_value) {
        PhpExpression::Spread(spread_list) => Some(spread_list),
        _ => None,
    });
    spread_lists.collect()
}
