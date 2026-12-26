//! Says whether the code builds the text of a query, a command or a page itself.

use super::SecurityReader;
use super::value_search::ValueSearch;
use crate::name_table::FactId;
use crate::untyped_languages::facts::{Expression, UNKNOWN_EXPRESSION};
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::UsedOperation;

/// Limits the calls that the search for an earlier value of a variable goes back over.
const MAXIMUM_PASSED_CALLS: usize = 64;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a value is an array.
    pub(super) fn is_array_value(&self, checked_value: FactId) -> bool {
        let value_expression = self.file_typing.file_facts.expression(checked_value);
        matches!(value_expression, Expression::Array(_) | Expression::AppendedList { .. })
    }

    /// Lists the values that a query reads as conditions of their own. An array gives each value that has no key beside
    /// it, and any other value gives itself.
    pub(super) fn list_condition_values(&self, condition_value: FactId) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts;
        let Expression::Array(item_list) = file_facts.expression(condition_value) else {
            return vec![condition_value];
        };

        // keep each value that has no key
        let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
        let own_conditions = item_pairs
            .iter()
            .filter(|[item_key, _]| *item_key == UNKNOWN_EXPRESSION);
        own_conditions.map(|[_, item_value]| *item_value).collect()
    }

    /// Says whether the code writes the text of a condition, itself or through a builder such as
    /// `$query->expr()->eq('uid', $uid)`.
    pub(super) fn is_built_condition(&self, condition_value: FactId) -> bool {
        let condition_builders = &self.security_lists.condition_builders;
        self.is_built_text(condition_value)
            || UsedOperation::read_call(self.file_typing, condition_value)
                .is_some_and(|used_operation| used_operation.follows_call(self.file_typing, condition_builders))
    }

    /// Returns the text of a statement, which is the value itself or the first item of a list. The later items of the
    /// list are bound, and the list can stand after a `*`. A hash has no text, and neither has a list that starts
    /// elsewhere.
    pub(super) fn find_statement_text(&self, checked_value: FactId) -> Option<FactId> {
        let file_facts = self.file_typing.file_facts;
        let mut searched_value = checked_value;
        let mut last_added_item = None;
        loop {
            match file_facts.expression(searched_value) {
                // go back to the start of a list that the code adds items to
                Expression::AppendedList {
                    earlier_list,
                    added_item,
                } => {
                    searched_value = earlier_list;
                    last_added_item = Some(added_item);
                }
                Expression::Spread(list_value) => searched_value = list_value,
                Expression::Array(item_list) => {
                    let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                    return match item_pairs.first() {
                        Some([item_key, item_value]) => (*item_key == UNKNOWN_EXPRESSION).then_some(*item_value),
                        None => last_added_item,
                    };
                }
                _ => return last_added_item.is_none().then_some(searched_value),
            }
        }
    }

    /// Says whether a query gets a text that the code or the request writes and that can change.
    pub(super) fn is_unsafe_text(&mut self, checked_value: FactId, security_check: &SecurityCheck) -> bool {
        let statement_text = self.find_statement_text(checked_value);
        statement_text.is_some_and(|statement_text| {
            self.is_query_text(statement_text) && self.can_change_value(statement_text, security_check)
        })
    }

    /// Says whether a value is surely a text, because the code builds it, a method for texts returns it or the request
    /// holds it. Any other value can be a hash or a name, which a query quotes.
    pub(super) fn is_query_text(&self, checked_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut value_search = ValueSearch::new(checked_value);
        let mut value_parts = Vec::new();
        while let Some(searched_value) = value_search.next() {
            let value_expression = file_facts.expression(searched_value);
            match value_expression {
                Expression::Joined(_) | Expression::Query { .. } | Expression::RequestValue { .. } => return true,

                // go on with every value that this one can be
                Expression::Choice(value_list) => value_parts.extend(file_facts.list_values(value_list)),
                Expression::ChangedVariable {
                    earlier_value,
                    changing_call,
                } => {
                    value_parts.push(earlier_value);
                    value_parts.extend(self.adds_to_argument(changing_call).then_some(changing_call));
                }

                // take a list that a block or a method adds a text to as one that holds a text
                Expression::AppendedList { added_item, .. } => value_parts.push(added_item),
                Expression::Closure(context_id) => {
                    let closure_context = file_facts.contexts.get(context_id as usize);
                    value_parts.extend(closure_context.map(|closure_context| closure_context.returned_value));
                }

                // look for a text among the items of a list
                Expression::Element(list_value) => {
                    if self.is_request_object(list_value) {
                        return true;
                    }
                    self.add_list_items(list_value, &mut value_parts);
                }

                // ask what a call returns
                Expression::Call { .. } | Expression::FunctionCall { .. }
                    if self.returns_text(searched_value, &mut value_parts) =>
                {
                    return true;
                }
                _ => {}
            }

            // search the parts that are new
            value_search.add_value_parts(value_parts.drain(..));
        }
        false
    }

    /// Says whether a call returns a text. Adds the values that the result can be if they decide it.
    fn returns_text(&self, call_value: FactId, value_parts: &mut Vec<FactId>) -> bool {
        let file_facts = self.file_typing.file_facts;
        if let Some(function_id) = self.file_typing.called_function(call_value) {
            return self.find_result_safety(function_id).is_query_text;
        }

        // read a function, which returns a text if it joins one that the code writes
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(call_value)
        else {
            return self.is_built_text(call_value);
        };

        // take an item of the request or of a list
        let name_key = self.file_typing.link_index.name_key(method_name);
        if self.security_lists.item_methods.contains(&name_key) {
            self.add_list_items(object_value, value_parts);
            return self.is_request_object(object_value);
        }

        // go on with the list whose items a method returns, and with the text that `split` takes apart
        if self.security_lists.list_methods.contains(&name_key) {
            self.add_list_items(object_value, value_parts);
            value_parts.push(object_value);
            return false;
        }

        // take what a block returns
        if self.security_lists.mapping_calls.contains(&name_key) {
            let argument_values = file_facts.list_values(argument_list).iter().copied();
            value_parts.extend(
                argument_values
                    .filter(|argument_value| matches!(file_facts.expression(*argument_value), Expression::Closure(_))),
            );
        }
        self.security_lists.text_methods.contains(&name_key)
    }

    /// Says whether a call runs a method of the project that adds something to one of its arguments.
    pub(super) fn adds_to_argument(&self, call_value: FactId) -> bool {
        let called_function = self.file_typing.called_function(call_value);
        called_function.is_some_and(|function_id| self.find_result_safety(function_id).adds_to_argument)
    }

    /// Returns a variable's value as it was before the calls that got the variable. Stops at a call that adds
    /// something to it, and at a part that the code gives it.
    pub(super) fn find_value_before_calls(&self, checked_value: FactId) -> FactId {
        let file_facts = self.file_typing.file_facts;
        let mut earlier_value = checked_value;
        for _ in 0..MAXIMUM_PASSED_CALLS {
            match file_facts.expression(earlier_value) {
                Expression::ChangedVariable {
                    earlier_value: value_before,
                    changing_call,
                } if !self.changes_variable(changing_call) => earlier_value = value_before,
                _ => break,
            }
        }
        earlier_value
    }

    /// Says whether a call adds something to the variable that it got, or stands for a part that the code gives it.
    pub(super) fn changes_variable(&self, changing_call: FactId) -> bool {
        self.is_given_part(changing_call) || self.adds_to_argument(changing_call)
    }

    /// Says whether the change of a variable is a part that the code gives it, as in `client.url_prefix = address`.
    pub(super) fn is_given_part(&self, changing_call: FactId) -> bool {
        let call_expression = self.file_typing.file_facts.expression(changing_call);
        matches!(call_expression, Expression::NamedArgument { .. })
    }

    /// Says whether a value is an argument of the function around it with something added to it.
    pub(super) fn is_changed_argument(&self, checked_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut choice_values = file_facts.list_choices(&checked_value).iter();
        choice_values.any(|choice_value| {
            let mut earlier_value = *choice_value;
            while let Expression::AppendedList { earlier_list, .. } = file_facts.expression(earlier_value) {
                earlier_value = earlier_list;
            }

            // compare it with the value before every change
            earlier_value != *choice_value
                && matches!(file_facts.expression(earlier_value), Expression::Parameter { .. })
        })
    }

    /// Adds the items that the code writes into a list or a hash, and the last ones that it adds to the list.
    fn add_list_items(&self, list_value: FactId, value_parts: &mut Vec<FactId>) {
        let file_facts = self.file_typing.file_facts;
        let mut earlier_value = list_value;
        for _ in 0..MAXIMUM_PASSED_CALLS {
            let Expression::AppendedList {
                earlier_list,
                added_item,
            } = file_facts.expression(earlier_value)
            else {
                break;
            };
            value_parts.push(added_item);
            earlier_value = earlier_list;
        }

        // add the items that the list starts with
        if let Expression::Array(item_list) = file_facts.expression(earlier_value) {
            let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
            value_parts.extend(item_pairs.iter().map(|[_, item_value]| *item_value));
        }
    }

    /// Says whether a value is the request or what a call on it returned.
    pub(super) fn is_request_object(&self, checked_value: FactId) -> bool {
        let value_type = self.file_typing.value_type(checked_value);
        let class_roles = self.file_typing.link_index.class_roles(value_type.class);
        class_roles.has(ClassRoles::REQUEST)
    }

    /// Says whether a value is a text that the code joins, as in `"status = '$status'"` and `implode(' AND ',
    /// $conditions)`. The text of a query and a value of the request count too.
    pub(super) fn is_built_text(&self, text_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        match file_facts.expression(text_value) {
            Expression::Joined(_) | Expression::Query { .. } | Expression::RequestValue { .. } => true,
            Expression::NamedArgument { argument_value, .. } => self.is_built_text(argument_value),
            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let mut argument_values = file_facts.list_values(argument_list).iter();
                let is_text =
                    |argument_value: &FactId| matches!(file_facts.expression(*argument_value), Expression::Text(_));
                self.is_pass_through_function(self.file_typing.link_index.name_key(function_name))
                    && argument_values.any(is_text)
            }
            _ => false,
        }
    }
}
