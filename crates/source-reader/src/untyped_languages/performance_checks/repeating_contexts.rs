//! Finds the loop or the closure that runs an operation once for each element of a list.

use super::PerformanceReader;
use crate::untyped_languages::facts::{ContextFact, ContextKind, Expression, FactId, NO_FACT, OperationFact};
use crate::untyped_languages::name_roles::{ClosureInput, MethodResult};
use crate::untyped_languages::passed_rows::RowDestination;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueKind;

/// Limits the loops and the closures that a walk out of one operation visits.
pub(super) const MAXIMUM_CONTEXT_DEPTH: usize = 64;

/// Limits the values that the search for the code that makes one value reads.
const MAXIMUM_MADE_VALUES: usize = 64;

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

impl<'typing> PerformanceReader<'typing, '_, '_> {
    /// Reads how often each loop and each closure of the file runs its code.
    pub(super) fn read_run_frequencies(&mut self) {
        for context_fact in &self.file_typing.file_facts.contexts {
            let run_frequency = match context_fact.kind {
                ContextKind::ItemLoop if self.has_few_items(context_fact.list_or_call) => RunFrequency::AsOuterCode,
                ContextKind::ItemLoop => RunFrequency::EachElement,
                ContextKind::ConditionLoop => RunFrequency::UntilEnd,
                ContextKind::Closure => self.read_closure_frequency(*context_fact),
                ContextKind::Batch => RunFrequency::Once,
            };
            self.run_frequencies.push(run_frequency);
        }
    }

    /// Finds the innermost loop or closure around an operation that runs its query once for each element. The query
    /// runs once for each object that the code makes in one of the object contexts, so a loop inside them does not
    /// count. The search for a limited read goes past a loop with a condition, because such a loop reads page after
    /// page. Returns `NO_FACT` as the index for code that other code runs once for each row of a list, such as the code
    /// of a serializer.
    pub(super) fn find_repeating_context(
        &self,
        operation_fact: OperationFact,
        object_contexts: &[FactId],
        is_limited_read: bool,
    ) -> Option<FactId> {
        let mut context_id = operation_fact.context;
        let mut makes_object = false;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            makes_object |= object_contexts.contains(&context_id);
            let Some(run_frequency) = self.run_frequencies.get(context_id as usize) else {
                return (makes_object && self.runs_for_each_row(operation_fact)).then_some(NO_FACT);
            };

            // stop at a closure whose result is kept, even if a loop around it makes the object
            match run_frequency {
                RunFrequency::EachElement if makes_object => return Some(context_id),
                RunFrequency::UntilEnd if makes_object && !is_limited_read => return Some(context_id),
                RunFrequency::Once | RunFrequency::Later => return None,
                RunFrequency::EachElement | RunFrequency::UntilEnd | RunFrequency::AsOuterCode => {}
            }
            context_id = self.file_typing.file_facts.contexts[context_id as usize].parent;
        }
        None
    }

    /// Lists the loops and the closures whose code makes the object that an operation reads. An operation that runs a
    /// query at each call counts as the maker of its object, and so does every operation of a language whose queries do
    /// not keep their rows. `NO_FACT` stands for the code outside every loop. Other code can pass that code another row
    /// for each run.
    pub(super) fn list_object_contexts(&self, used_operation: &UsedOperation, has_query: bool) -> Vec<FactId> {
        let keeps_rows = !has_query || used_operation.find_query_result(self.file_typing).reads_every_row();
        if keeps_rows && self.file_typing.link_index.language_data.keeps_query_rows {
            self.list_value_contexts(used_operation, used_operation.object_value)
        } else {
            vec![used_operation.operation_fact.context]
        }
    }

    /// Lists the loops and the closures whose code makes a value that an operation reads.
    pub(super) fn list_value_contexts(&self, used_operation: &UsedOperation, read_value: FactId) -> Vec<FactId> {
        let own_contexts = vec![used_operation.operation_fact.context];
        let file_facts = self.file_typing.file_facts;

        // go back from each value that this one can be to the call or the loop that makes it
        let mut object_contexts = Vec::new();
        let mut waiting_values = vec![read_value];
        for _ in 0..MAXIMUM_MADE_VALUES {
            let Some(object_value) = waiting_values.pop() else {
                return object_contexts;
            };

            // look at what makes the value
            let object_type = self.file_typing.value_type(object_value);
            match file_facts.expression(object_value) {
                Expression::PassedVariable(_) | Expression::Parameter { .. } | Expression::Property { .. }
                    if object_type.has_received_rows && object_type.is_item =>
                {
                    object_contexts.push(NO_FACT);
                }

                // take the row of a serializer unless the operation calls a method that the serializer declares itself
                Expression::OwnObject(type_index)
                    if used_operation.object_type.has_received_rows || object_value != read_value =>
                {
                    let received_row = self.file_typing.find_received_row(type_index);
                    object_contexts.extend(received_row.filter(|row_type| row_type.is_item).map(|_| NO_FACT));
                }
                Expression::ClosureParameter { context_id, .. } => object_contexts.push(context_id),
                Expression::ItemOf(list_value) | Expression::KeyOf(list_value) => {
                    object_contexts.extend(self.find_item_loop(used_operation.operation_fact.context, list_value));
                }
                Expression::Choice(value_list) => waiting_values.extend(file_facts.list_values(value_list)),
                Expression::Element(inner_value)
                | Expression::ChangedVariable {
                    earlier_value: inner_value,
                    ..
                } => waiting_values.push(inner_value),

                // go on with the owner of a relation, which keeps the rows for the next read
                Expression::Call {
                    object_value: owner_value,
                    ..
                } if self.reads_kept_relation(object_value, owner_value) => waiting_values.push(owner_value),
                Expression::Call { .. } | Expression::FunctionCall { .. } | Expression::New { .. } => {
                    let making_operation = self
                        .find_making_operation(object_value, used_operation.operation_fact.line)
                        .unwrap_or(used_operation);
                    object_contexts.push(making_operation.operation_fact.context);
                }
                Expression::ClassName(_) | Expression::ConstantName { .. } => return own_contexts,
                _ => {}
            }
        }
        own_contexts
    }

    /// Finds the operation that makes a value, which is the last one up to the line that reads the value.
    pub(super) fn find_making_operation(
        &self,
        made_value: FactId,
        reading_line: u32,
    ) -> Option<&'typing UsedOperation> {
        let mut making_operations = self.call_operations.range((made_value, 0)..=(made_value, reading_line));
        making_operations
            .next_back()
            .map(|(_, making_operation)| *making_operation)
    }

    /// Finds the loop around an operation that goes through a list.
    fn find_item_loop(&self, first_context: FactId, list_value: FactId) -> Option<FactId> {
        let code_contexts = &self.file_typing.file_facts.contexts;
        let mut context_id = first_context;

        // go out from the operation to the loops around it
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let context_fact = code_contexts.get(context_id as usize)?;
            if context_fact.kind == ContextKind::ItemLoop && context_fact.list_or_call == list_value {
                return Some(context_id);
            }

            // look at the next one outside
            context_id = context_fact.parent;
        }
        None
    }

    /// Says whether a call reads a relation of its object, and no method of the project.
    pub(super) fn reads_kept_relation(&self, call_value: FactId, owner_value: FactId) -> bool {
        let file_typing = self.file_typing;
        let (owner_type, used_type) = (file_typing.value_type(owner_value), file_typing.value_type(call_value));
        let is_relation = used_type.is_relation || used_type.kind == ValueKind::Row;
        if !is_relation || !matches!(owner_type.kind, ValueKind::Row | ValueKind::Object) {
            return false;
        }

        // leave out a call such as `reload`, which returns the object itself
        let Expression::Call { method_name, .. } = file_typing.file_facts.expression(call_value) else {
            return false;
        };
        let method_roles = file_typing.link_index.find_method_roles(method_name);
        method_roles.result_on_row != MethodResult::SameValue && file_typing.called_function(call_value).is_none()
    }

    /// Says whether other code runs the code of an operation once for each row of a list. Such code belongs to a
    /// serializer, to a template or to an object that a page shows.
    fn runs_for_each_row(&self, operation_fact: OperationFact) -> bool {
        let file_typing = self.file_typing;
        let outer_type = file_typing.find_outer_type(operation_fact.function);
        let received_row = file_typing.find_received_row(outer_type);
        let mut row_types = file_typing.received_rows.row_types.iter();
        received_row.is_some_and(|value_type| value_type.is_item)
            || row_types.any(|(row_destination, row_type)| match row_destination {
                RowDestination::Variable(_) => outer_type == NO_FACT && row_type.is_item,
                RowDestination::Parameter(..) => outer_type != NO_FACT && row_type.is_item,

                // count the code in the body of a serializer, whose methods have their row already
                RowDestination::Resource(_) | RowDestination::InnerResource(_) => {
                    operation_fact.function == NO_FACT && row_type.is_item
                }
            })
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
    fn read_closure_frequency(&mut self, closure_context: ContextFact) -> RunFrequency {
        let (link_index, performance_lists) = (self.file_typing.link_index, self.performance_lists);

        // count the closure of a project's method as a part of the code around it unless the method repeats it
        if let Some(function_id) = self.file_typing.called_function(closure_context.list_or_call) {
            return match link_index.linked_language.repeats_block(function_id) {
                true => RunFrequency::EachElement,
                false => RunFrequency::AsOuterCode,
            };
        }

        // look at what the call does with its closure. `remember` keeps the result of its closure, and a queue runs its
        // closure later
        let is_run_for_each_element = match self.file_typing.file_facts.expression(closure_context.list_or_call) {
            Expression::Call {
                object_value,
                method_name,
                ..
            } => {
                let method_name = link_index.name_key(method_name);
                if performance_lists.storing_methods.contains(&method_name) {
                    return RunFrequency::Once;
                }

                // check the object too, because `push` and `call` are common names
                if self.is_background_call(closure_context.list_or_call) {
                    return RunFrequency::Later;
                }

                // check whether the closure runs for each element of an argument
                let read_arguments = link_index
                    .linked_language
                    .list_read_arguments(self.file_typing, closure_context.list_or_call);
                if let Some(read_argument) = read_arguments.first() {
                    return match self.has_few_items(*read_argument) {
                        true => RunFrequency::AsOuterCode,
                        false => RunFrequency::EachElement,
                    };
                }

                // check whether the closure runs for each element of the object, as one of `each` does
                let closure_input = link_index.linked_rules.method_roles(method_name).closure_input;
                let has_element_input = matches!(
                    closure_input,
                    ClosureInput::EachElement | ClosureInput::ResultAndElement
                );
                has_element_input && !self.has_few_items(object_value)
            }

            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                // compare the function's name with the ones that keep the result or run the closure later
                let function_name = link_index.name_key(function_name);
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

            // leave the closure of a new thread to the thread
            Expression::New { .. } if self.is_background_call(closure_context.list_or_call) => {
                return RunFrequency::Later;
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
}
