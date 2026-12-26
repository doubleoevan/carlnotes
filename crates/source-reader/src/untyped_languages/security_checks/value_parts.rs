//! Finds the values that decide whether another value can change for a Security check: the parts of a text, the
//! arguments that a call passes on and the elements of a list.

use super::SecurityReader;
use super::value_search::SearchedValue;
use crate::name_table::{FactId, NO_FACT};
use crate::untyped_languages::facts::{Expression, UNKNOWN_EXPRESSION};
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::name_roles::{ClosureInput, FunctionResult};
use crate::untyped_languages::name_words::starts_with_word;
use crate::untyped_languages::result_safety::FunctionResultSafety;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueKind;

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
        let value_expression = file_facts.expression(searched_value.value);
        match value_expression {
            // follow a call into its method or its function
            Expression::Call { .. } => {
                return self.add_method_parts(searched_value, security_check, waiting_values);
            }
            Expression::FunctionCall { .. } => {
                return self.add_function_parts(searched_value, security_check, waiting_values);
            }

            // take what the call gives to a block
            Expression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                return self.add_element_list(context_id, parameter_index, waiting_values);
            }

            // go on with what a closure returns
            Expression::Closure(context_id) => {
                let closure_context = file_facts.contexts.get(context_id as usize);
                waiting_values
                    .push(closure_context.map_or(UNKNOWN_EXPRESSION, |closure_context| closure_context.returned_value));
            }

            // go on with the values of an array and not with its keys
            Expression::Array(item_list) => {
                let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                waiting_values.extend(item_pairs.iter().map(|[_, item_value]| *item_value));
            }
            Expression::KeyOf(list_value) => self.add_array_keys(list_value, waiting_values),

            // give up on a static property, because the code can write anything into it
            Expression::Property { object_value, .. } if file_facts.expression(object_value).is_class() => {
                return false;
            }
            Expression::New { argument_list, .. } => waiting_values.extend(file_facts.list_values(argument_list)),
            Expression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                // take a value that the code gives a part of the variable, or what a method adds to it
                waiting_values.push(earlier_value);
                waiting_values.extend(self.changes_variable(changing_call).then_some(changing_call));
            }

            // go on with every part of the other values: texts, choices, lists, items and properties
            Expression::Joined(_)
            | Expression::Choice(_)
            | Expression::Query { .. }
            | Expression::Address { .. }
            | Expression::Property { .. }
            | Expression::NamedArgument { .. }
            | Expression::Element(_)
            | Expression::ItemOf(_)
            | Expression::Spread(_)
            | Expression::AppendedList { .. } => {
                file_facts.visit_inner_values(value_expression, &mut |inner_value| waiting_values.push(inner_value));
            }
            _ => return false,
        }
        true
    }

    /// Adds what the result of a method is made of. Returns false for a method that can return anything.
    fn add_method_parts(
        &self,
        searched_value: SearchedValue,
        security_check: &SecurityCheck,
        waiting_values: &mut Vec<FactId>,
    ) -> bool {
        let file_facts = self.file_typing.file_facts;
        let call_value = searched_value.value;
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(call_value)
        else {
            return false;
        };

        // go on with the arguments of a method of the read. an earlier step asked whether its result is fixed
        let argument_values = file_facts.list_values(argument_list);
        if let Some(function_id) = self.file_typing.called_function(call_value) {
            return self.add_passed_arguments(function_id, argument_values, security_check, waiting_values);
        }

        // go on with the list of `SORTS.fetch(params[:sort], 'title')` and with the default value
        let link_index = self.file_typing.link_index;
        let name_key = link_index.name_key(method_name);
        if self.security_lists.item_methods.contains(&name_key) {
            waiting_values.push(object_value);
            waiting_values.extend(argument_values.iter().skip(1));
            return true;
        }

        // say whether the method passes a value of its arguments on
        let is_pass_through_method = self.security_lists.pass_through_methods.contains(&name_key)
            || self.is_own_object(object_value) && self.is_pass_through_function(name_key);

        // give up on a row of the database, which holds what someone stored. its count and its new key are numbers
        let is_database_row = starts_with_word(link_index.name_table.text(method_name), RESULT_METHOD_START)
            || [call_value, object_value]
                .into_iter()
                .any(|argument_value| self.is_query_result(argument_value));
        if is_database_row && !is_pass_through_method {
            return false;
        }

        // go on with the closure of `$ids->map(fn ($id) => (int) $id)`, which returns a value for each element
        let is_closure =
            |argument_value: &&FactId| matches!(file_facts.expression(**argument_value), Expression::Closure(_));
        let is_mapping_call = self.security_lists.mapping_calls.contains(&name_key);
        if let Some(closure_value) = argument_values.iter().find(is_closure).filter(|_| is_mapping_call) {
            waiting_values.push(*closure_value);
            return true;
        }

        // trust the text of a file that comes with the code. an uploaded one has its path in the request
        let is_class_call = self.is_class_value(object_value);
        if is_class_call && self.security_lists.file_text_methods.contains(&name_key) {
            let mut file_paths = argument_values.iter();
            return !file_paths.any(|file_path| self.holds_request_value(*file_path));
        }

        // give up on `Cache::get('sort')`, which returns any value, and on `json_decode($response->getBody())`, whose
        // text comes from outside. `$date->format('Y-m-d')` returns only a date
        let is_class_function = is_class_call && self.security_lists.pass_through_class_methods.contains(&name_key);
        if !is_pass_through_method && !is_class_function && (searched_value.is_decoded || is_class_call) {
            return false;
        }

        // go on with the object of any other method. a closure only chooses the elements, unless it returns a part of a
        // text, as in `text.gsub(/\d+/) { |number| ... }`
        let is_text_method = self.security_lists.text_methods.contains(&name_key);
        let is_passed_value = |argument_value: &&FactId| is_text_method || !is_closure(argument_value);
        waiting_values.extend(argument_values.iter().filter(is_passed_value));
        if !is_pass_through_method {
            waiting_values.push(object_value);
        }
        true
    }

    /// Adds the arguments of a function of the read if its result can change only with one of them.
    fn add_passed_arguments(
        &self,
        function_id: u32,
        argument_values: &[FactId],
        security_check: &SecurityCheck,
        waiting_values: &mut Vec<FactId>,
    ) -> bool {
        let result_safety = self.find_result_safety(function_id);
        waiting_values.extend(self.list_used_arguments(result_safety, argument_values, security_check));
        result_safety.passes_arguments(security_check.check_index)
    }

    /// Lists the arguments of a call that can reach the result of its function. An argument with a label, a block and
    /// everything after a list that the call spreads count too, because their index says nothing about their parameter.
    pub(super) fn list_used_arguments(
        &self,
        result_safety: FunctionResultSafety,
        argument_values: &[FactId],
        security_check: &SecurityCheck,
    ) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts;

        // count everything from the first spread list on
        let mut is_behind_spread = false;
        let is_used_argument = |(argument_index, argument_value): &(usize, FactId)| {
            let argument_expression = file_facts.expression(*argument_value);
            is_behind_spread |= matches!(argument_expression, Expression::Spread(_));
            is_behind_spread
                || matches!(
                    argument_expression,
                    Expression::NamedArgument { .. } | Expression::Closure(_)
                )
                || result_safety.uses_argument(security_check.check_index, *argument_index)
        };

        // ask for each argument in its order, because the first spread list ends the known ones
        let numbered_arguments = argument_values.iter().copied().enumerate();
        let used_arguments = numbered_arguments.filter(is_used_argument);
        used_arguments.map(|(_, argument_value)| argument_value).collect()
    }

    /// Says whether a value is a class or a module. Most constants with another value have a name in capital letters.
    fn is_class_value(&self, checked_value: FactId) -> bool {
        let value_expression = self.file_typing.file_facts.expression(checked_value);
        let Expression::ConstantName { constant_name, .. } = value_expression else {
            return value_expression.is_class();
        };

        // read the last part of a name such as `Admin::Report`
        let constant_text = self.file_typing.link_index.own_name(constant_name);
        let has_class_name = constant_text.contains(|name_letter: char| name_letter.is_ascii_lowercase())
            || self.security_lists.capital_class_names.contains(&constant_name);
        has_class_name && self.file_typing.value_type(checked_value).kind == ValueKind::ClassName
    }

    /// Says whether an object is the one around the code, in a language whose code does not have to write it.
    pub(super) fn is_own_object(&self, object_value: FactId) -> bool {
        let object_expression = self.file_typing.file_facts.expression(object_value);
        self.file_typing.link_index.language_data.has_implicit_object
            && matches!(object_expression, Expression::OwnObject(_) | Expression::OwnClass(_))
    }

    /// Says whether a value is what a query of the database returned. The keys that `Site.pluck(:shop_id)` reads are
    /// numbers.
    fn is_query_result(&self, checked_value: FactId) -> bool {
        let used_operation = UsedOperation::read_call(self.file_typing, checked_value);
        let has_implicit_object = self.file_typing.link_index.language_data.has_implicit_object;

        // leave out a Ruby query that reads only keys
        used_operation.is_some_and(|used_operation| {
            used_operation.operation_kind == OperationKind::Method
                && used_operation.runs_query(self.file_typing)
                && !(has_implicit_object && self.is_safe_member(&used_operation))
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
        let Expression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(searched_value.value)
        else {
            return false;
        };

        // go on with the arguments of a function of the read
        let argument_values = file_facts.list_values(argument_list);
        if let Some(function_id) = self.file_typing.called_function(searched_value.value) {
            return self.add_passed_arguments(function_id, argument_values, security_check, waiting_values);
        }

        // go on with the keys alone of `array_keys($columns)`
        let name_key = self.file_typing.link_index.name_key(function_name);
        let first_argument = argument_values.first().copied().unwrap_or(UNKNOWN_EXPRESSION);
        if self.security_lists.key_functions.contains(&name_key) {
            self.add_array_keys(first_argument, waiting_values);
            return true;
        }

        // go on with the closure of `array_map`, which returns a value for each element. a named function does the same
        if self.security_lists.mapping_calls.contains(&name_key) {
            let Expression::Text(function_name) = file_facts.expression(first_argument) else {
                waiting_values.push(first_argument);
                return matches!(file_facts.expression(first_argument), Expression::Closure(_));
            };

            // stop if the function makes each element safe, as `escapeshellarg` does for a command
            let mapped_name = self.file_typing.link_index.name_key(function_name);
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
        let is_pass_through_function = self.is_pass_through_function(name_key);
        if is_pass_through_function {
            // leave out a closure, because it only chooses or orders the elements
            let is_passed_value =
                |argument_value: &&FactId| !matches!(file_facts.expression(**argument_value), Expression::Closure(_));
            waiting_values.extend(argument_values.iter().filter(is_passed_value));
        }
        is_pass_through_function
    }

    /// Says whether the result of a function can change only if one of its arguments can. The name is a key.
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
        let Expression::Array(item_list) = file_facts.expression(list_value) else {
            waiting_values.push(list_value);
            return;
        };

        // add the keys that the code writes. an item with no key has a number for it
        let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
        let item_keys = item_pairs.iter().map(|[item_key, _]| *item_key);
        waiting_values.extend(item_keys.filter(|item_key| *item_key != UNKNOWN_EXPRESSION));
    }

    /// Adds the values that a block gets from the method that runs it. They are the elements of the object, the object
    /// itself or what the arguments of the call bring. Returns false for a method that can give the block anything.
    fn add_block_input(&self, receiving_call: FactId, parameter_index: u32, waiting_values: &mut Vec<FactId>) -> bool {
        let file_facts = self.file_typing.file_facts;
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(receiving_call)
        else {
            return false;
        };

        // skip the number of an element, which `each_with_index` gives its own block or the one of the next call
        let link_index = self.file_typing.link_index;
        let name_key = link_index.name_key(method_name);
        let object_name = match file_facts.expression(object_value) {
            Expression::Call { method_name, .. } => link_index.name_key(method_name),
            _ => NO_FACT,
        };
        let numbering_methods = &self.security_lists.numbering_methods;
        let is_number = match parameter_index {
            0 => self.security_lists.counting_methods.contains(&name_key),
            _ => numbering_methods.contains(&name_key) || numbering_methods.contains(&object_name),
        };
        if is_number {
            return true;
        }

        // go on with the object and with the first value of `inject('') { |text, name| ... }`
        let argument_values = file_facts.list_values(argument_list).iter().copied();
        let is_closure =
            |argument_value: &FactId| matches!(file_facts.expression(*argument_value), Expression::Closure(_));
        match link_index.find_method_roles(method_name).closure_input {
            ClosureInput::Unknown | ClosureInput::Batch => return false,
            ClosureInput::ResultAndElement if parameter_index == 0 => {
                waiting_values.extend(argument_values.filter(|argument_value| !is_closure(argument_value)));
            }

            // read the argument of `each_with_object({})`, which the block gets after the element
            ClosureInput::EachElement if parameter_index > 0 => {
                waiting_values.push(object_value);
                waiting_values.extend(argument_values.filter(|argument_value| !is_closure(argument_value)));
            }
            _ => {
                waiting_values.push(object_value);

                // add the keys of a written hash, which its blocks get first
                if matches!(file_facts.expression(object_value), Expression::Array(_)) {
                    self.add_array_keys(object_value, waiting_values);
                }
            }
        }
        true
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
            Expression::Call {
                object_value,
                method_name,
                ..
            } => {
                if link_index.language_data.has_implicit_object {
                    let receiving_call = receiving_call.unwrap_or(UNKNOWN_EXPRESSION);
                    return self.add_block_input(receiving_call, parameter_index, waiting_values);
                }
                let method_roles = link_index.find_method_roles(method_name);
                let is_element = matches!(
                    (method_roles.closure_input, parameter_index),
                    (ClosureInput::EachElement, 0) | (ClosureInput::ResultAndElement, 1)
                );
                is_element.then_some(object_value)
            }
            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let name_key = link_index.name_key(function_name);
                self.file_typing
                    .find_element_list(name_key, argument_list, parameter_index)
            }
            _ => None,
        };
        waiting_values.extend(element_list);
        element_list.is_some()
    }
}
