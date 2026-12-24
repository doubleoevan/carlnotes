//! Finds the values that decide whether another value can change for a Security check: the parts of a text, the
//! arguments that a call passes on and the elements of a list.

use super::SecurityReader;
use super::value_search::SearchedValue;
use crate::name_table::FactId;
use crate::php_syntax::facts::{PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::linked_rules::SecurityCheck;
use crate::php_syntax::name_roles::{ClosureInput, FunctionResult};
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::written_names::starts_with_word;

/// Starts the name of each method that reads the result of a query, such as `fetch_assoc` and `fetchAll`.
const RESULT_METHOD_START: &str = "fetch";

impl SecurityReader<'_, '_, '_> {
    /// Adds the values that decide whether a value can change. Returns false for a value that can change by itself.
    pub(super) fn add_value_parts(
        &self,
        searched_value: SearchedValue,
        security_check: &SecurityCheck,
        waiting_values: &mut Vec<FactId>,
    ) -> bool {
        let file_facts = self.file_typing.file_facts;
        let php_expression = file_facts.expression(searched_value.value);
        match php_expression {
            PhpExpression::Call { .. } => return self.add_method_parts(searched_value, waiting_values),
            PhpExpression::FunctionCall { .. } => {
                return self.add_function_parts(searched_value, security_check, waiting_values);
            }
            PhpExpression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                return self.add_element_list(context_id, parameter_index, waiting_values);
            }

            // go on with what a closure returns
            PhpExpression::Closure(context_id) => {
                let closure_context = file_facts.contexts.get(context_id as usize);
                waiting_values
                    .push(closure_context.map_or(UNKNOWN_EXPRESSION, |closure_context| closure_context.returned_value));
            }

            // go on with the values of an array and not with its keys
            PhpExpression::Array(item_list) => {
                let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                waiting_values.extend(item_pairs.iter().map(|[_, item_value]| *item_value));
            }
            PhpExpression::KeyOf(list_value) => self.add_array_keys(list_value, waiting_values),

            // give up on a static property, because the code can write anything into it
            PhpExpression::Property { object_value, .. } if file_facts.expression(object_value).is_class() => {
                return false;
            }
            PhpExpression::New { argument_list, .. } => waiting_values.extend(file_facts.list_values(argument_list)),
            PhpExpression::ChangedVariable { earlier_value, .. } => waiting_values.push(earlier_value),

            // go on with every part of the other values: texts, choices, lists, items and properties
            PhpExpression::Joined(_)
            | PhpExpression::Choice(_)
            | PhpExpression::Query { .. }
            | PhpExpression::Address { .. }
            | PhpExpression::Property { .. }
            | PhpExpression::NamedArgument { .. }
            | PhpExpression::Element(_)
            | PhpExpression::ItemOf(_)
            | PhpExpression::Spread(_)
            | PhpExpression::AppendedList { .. } => {
                file_facts.visit_inner_values(php_expression, &mut |inner_value| waiting_values.push(inner_value));
            }
            _ => return false,
        }
        true
    }

    /// Adds what the result of a method is made of. Returns false for a method that can return anything.
    fn add_method_parts(&self, searched_value: SearchedValue, waiting_values: &mut Vec<FactId>) -> bool {
        let file_facts = self.file_typing.file_facts;
        let call_value = searched_value.value;
        let PhpExpression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(call_value)
        else {
            return false;
        };

        // give up on a method of the read, because an earlier step asked whether its result is fixed
        if self.file_typing.called_function(call_value).is_some() {
            return false;
        }

        // say whether the method passes a value of its arguments on
        let link_index = self.file_typing.link_index;
        let lower_name = link_index.lower_name(method_name);
        let is_pass_through_method = self.security_lists.pass_through_methods.contains(&lower_name);

        // give up on a row of the database, which holds what someone stored. its count and its new key are numbers
        let is_database_row = starts_with_word(link_index.name_table.text(method_name), RESULT_METHOD_START)
            || [call_value, object_value]
                .into_iter()
                .any(|argument_value| self.is_query_result(argument_value));
        if is_database_row && !is_pass_through_method {
            return false;
        }

        // go on with the closure of `$ids->map(fn ($id) => (int) $id)`, which returns a value for each element
        let argument_values = file_facts.list_values(argument_list);
        let is_closure =
            |argument_value: &&FactId| matches!(file_facts.expression(**argument_value), PhpExpression::Closure(_));
        let is_mapping_call = self.security_lists.mapping_calls.contains(&lower_name);
        if let Some(closure_value) = argument_values.iter().find(is_closure).filter(|_| is_mapping_call) {
            waiting_values.push(*closure_value);
            return true;
        }

        // give up on `Cache::get('sort')`, which returns any value, and on `json_decode($response->getBody())`, whose
        // text comes from outside. `$date->format('Y-m-d')` returns only a date
        if !is_pass_through_method && (searched_value.is_decoded || file_facts.expression(object_value).is_class()) {
            return false;
        }

        // go on with the object of any other method. a closure only chooses the elements
        waiting_values.extend(
            argument_values
                .iter()
                .filter(|argument_value| !is_closure(argument_value)),
        );
        if !is_pass_through_method {
            waiting_values.push(object_value);
        }
        true
    }

    /// Says whether a value is what a query of the database returned.
    fn is_query_result(&self, checked_value: FactId) -> bool {
        let used_operation = UsedOperation::read_call(self.file_typing, checked_value);
        used_operation.is_some_and(|used_operation| {
            used_operation.operation_kind == OperationKind::Method && used_operation.runs_query(self.file_typing)
        })
    }

    /// Adds what the result of a function is made of. Returns false for a function that can return anything.
    fn add_function_parts(
        &self,
        searched_value: SearchedValue,
        security_check: &SecurityCheck,
        waiting_values: &mut Vec<FactId>,
    ) -> bool {
        let file_facts = self.file_typing.file_facts;
        let PhpExpression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(searched_value.value)
        else {
            return false;
        };
        if self.file_typing.called_function(searched_value.value).is_some() {
            return false;
        }

        // go on with the keys alone of `array_keys($columns)`
        let lower_name = self.file_typing.link_index.lower_name(function_name);
        let argument_values = file_facts.list_values(argument_list);
        let first_argument = argument_values.first().copied().unwrap_or(UNKNOWN_EXPRESSION);
        if self.security_lists.key_functions.contains(&lower_name) {
            self.add_array_keys(first_argument, waiting_values);
            return true;
        }

        // go on with the closure of `array_map`, which returns a value for each element. a named function does the same
        if self.security_lists.mapping_calls.contains(&lower_name) {
            let PhpExpression::Text(function_name) = file_facts.expression(first_argument) else {
                waiting_values.push(first_argument);
                return matches!(file_facts.expression(first_argument), PhpExpression::Closure(_));
            };

            // stop if the function makes each element safe, as `escapeshellarg` does for a command
            let mapped_name = self.file_typing.link_index.lower_name(function_name);
            let is_escaping_function =
                !searched_value.is_decoded && security_check.escaping_calls.functions.contains(&mapped_name);
            if is_escaping_function || self.security_lists.safe_calls.functions.contains(&mapped_name) {
                return true;
            }

            // search the elements of each list
            waiting_values.extend(argument_values.iter().skip(1));
            return self.is_pass_through_function(mapped_name);
        }

        // go on with the arguments of a function that passes them on
        let is_pass_through_function = self.is_pass_through_function(lower_name);
        if is_pass_through_function {
            // leave out a closure, because it only chooses or orders the elements
            let is_passed_value = |argument_value: &&FactId| {
                !matches!(file_facts.expression(**argument_value), PhpExpression::Closure(_))
            };
            waiting_values.extend(argument_values.iter().filter(is_passed_value));
        }
        is_pass_through_function
    }

    /// Says whether the result of a function can change only if one of its arguments can. The name is in lower case.
    pub(super) fn is_pass_through_function(&self, function_name: FactId) -> bool {
        let function_roles = self.file_typing.link_index.linked_rules.function_roles(function_name);
        let has_known_result = function_roles.is_some_and(|function_roles| {
            !matches!(
                function_roles.result,
                FunctionResult::Unknown | FunctionResult::ContainerObject
            )
        });
        has_known_result || self.security_lists.pass_through_functions.contains(&function_name)
    }

    /// Adds the keys of an array that the code writes, or the whole list if the code does not write it.
    fn add_array_keys(&self, list_value: FactId, waiting_values: &mut Vec<FactId>) {
        let file_facts = self.file_typing.file_facts;
        let PhpExpression::Array(item_list) = file_facts.expression(list_value) else {
            waiting_values.push(list_value);
            return;
        };

        // add the keys that the code writes. an item with no key has a number for it
        let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
        let item_keys = item_pairs.iter().map(|[item_key, _]| *item_key);
        waiting_values.extend(item_keys.filter(|item_key| *item_key != UNKNOWN_EXPRESSION));
    }

    /// Adds the list whose elements a closure gets. Returns false if the parameter of the closure is no element.
    fn add_element_list(&self, context_id: FactId, parameter_index: u32, waiting_values: &mut Vec<FactId>) -> bool {
        let file_facts = self.file_typing.file_facts;
        let link_index = self.file_typing.link_index;

        // find the call that receives the closure
        let receiving_call = file_facts
            .contexts
            .get(context_id as usize)
            .map(|closure_context| closure_context.list_or_call);
        let element_list = match file_facts.expression(receiving_call.unwrap_or(UNKNOWN_EXPRESSION)) {
            PhpExpression::Call {
                object_value,
                method_name,
                ..
            } => {
                let method_roles = link_index.find_method_roles(method_name);
                let is_element = matches!(
                    (method_roles.closure_input, parameter_index),
                    (ClosureInput::EachElement, 0) | (ClosureInput::ResultAndElement, 1)
                );
                is_element.then_some(object_value)
            }
            PhpExpression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let lower_name = link_index.lower_name(function_name);
                self.file_typing
                    .find_element_list(lower_name, argument_list, parameter_index)
            }
            _ => None,
        };
        waiting_values.extend(element_list);
        element_list.is_some()
    }
}
