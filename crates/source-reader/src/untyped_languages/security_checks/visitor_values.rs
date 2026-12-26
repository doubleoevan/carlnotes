//! Says whether a value holds what a visitor sent: a value of the request, or a column of a row that holds an earlier
//! one.

use super::SecurityReader;
use super::value_search::{SearchedValue, ValueSearch};
use crate::name_table::FactId;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::result_safety::{FunctionResultSafety, RequestDataKind};
use crate::untyped_languages::value_types::ValueKind;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a value of the request is a part of a value, with any call around it.
    pub(super) fn holds_request_value(&self, checked_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let has_block_chains = self.file_typing.link_index.language_data.has_block_chains;
        let mut value_search = ValueSearch::new(checked_value);
        let mut value_parts = Vec::new();
        while let Some(searched_value) = value_search.next() {
            // look into everything that the value is made of
            let value_expression = file_facts.expression(searched_value);
            if matches!(value_expression, Expression::RequestValue { .. }) {
                return true;
            }

            // ask what a function of the read returns, and what a property keeps
            let called_function = self.file_typing.called_function(searched_value);
            if called_function.is_some_and(|function_id| self.find_result_safety(function_id).has_request_data)
                || self.find_request_data_kind(searched_value) == Some(RequestDataKind::Request)
            {
                return true;
            }

            // go on with what a block returns
            if let Expression::Closure(context_id) = value_expression {
                let closure_context = file_facts.contexts.get(context_id as usize);
                let closure_context = closure_context.filter(|_| has_block_chains);
                let block_result = closure_context.map(|closure_context| closure_context.returned_value);
                value_search.add_value_parts(block_result.into_iter());
                continue;
            }

            // skip a row of the database, which `$request->user()` returns
            let value_type = self.file_typing.value_type(searched_value);
            if value_type.kind == ValueKind::Row || self.returns_user(value_expression) {
                continue;
            }

            // find what the visitor sent in any other call on a request
            let class_roles = self.file_typing.link_index.class_roles(value_type.class);
            if class_roles.has(ClassRoles::REQUEST) {
                return true;
            }

            // search the parts of every other value
            file_facts.visit_inner_values(value_expression, &mut |inner_value| value_parts.push(inner_value));
            value_search.add_value_parts(value_parts.drain(..));
        }
        false
    }

    /// Says whether a value holds what a visitor sent, now or earlier: a value of the request or a column of a row. A
    /// call that only gets such a value can return anything, so it does not count. A value with more parts than the
    /// limit gives no lead for the parts that stay out, because old scripts build a whole page in one text.
    pub(super) fn holds_stored_value(&mut self, checked_value: FactId, security_check: &SecurityCheck) -> bool {
        let file_facts = self.file_typing.file_facts;
        let first_value = SearchedValue {
            value: checked_value,
            is_decoded: false,
        };
        let mut value_search = ValueSearch::new(first_value);
        let mut value_parts = Vec::new();
        while let Some(searched_value) = value_search.next() {
            // skip a value in a safe form, such as `e($_GET['name'])`
            if self.is_safe_value(searched_value, security_check) {
                continue;
            }

            // take a value of the request and a column of a row that a property keeps
            if self.find_request_data_kind(searched_value.value).is_some() {
                return true;
            }

            // say what the value is or go on with its parts
            let value_expression = file_facts.expression(searched_value.value);
            match value_expression {
                Expression::RequestValue { .. } => return true,

                // look at the object. `$note->body`, `$note->getBody()` and `$row['body']` read a column of a row, and
                // `$request->input('name')` a value of the request
                Expression::Property { object_value, .. }
                | Expression::Call { object_value, .. }
                | Expression::Element(object_value)
                    if self.is_stored_object(object_value) =>
                {
                    return true;
                }

                // follow a function of the project to what it returns, and go on with the arguments that it passes on
                Expression::Call { argument_list, .. } | Expression::FunctionCall { argument_list, .. }
                    if let Some(result_safety) = self.find_followed_result(searched_value.value) =>
                {
                    if result_safety.is_visitor_text {
                        return true;
                    }

                    // go on with the arguments that reach the result
                    if result_safety.passes_arguments(security_check.check_index) {
                        let argument_values = file_facts.list_values(argument_list);
                        value_parts.extend(self.list_used_arguments(result_safety, argument_values, security_check));
                    }
                }

                // go on with the object of any other member
                Expression::Property { object_value, .. }
                | Expression::Call { object_value, .. }
                | Expression::Element(object_value) => {
                    value_parts.push(object_value);

                    // go on with the names after the folder of `folder.join(name)` too
                    if let Expression::Call { argument_list, .. } = value_expression
                        && self.joins_folder(searched_value.value)
                    {
                        value_parts.extend(file_facts.list_values(argument_list));
                    }
                }
                Expression::FunctionCall { .. } if self.is_stored_object(searched_value.value) => return true,

                // go on with the text of `nl2br($text)` and of a project's own `__($text)`, which return the same text
                Expression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.is_pass_through_function(self.file_typing.link_index.name_key(function_name)) => {
                    value_parts.extend(file_facts.list_values(argument_list));
                }

                // skip a new object, which can hold anything
                Expression::New { .. } => {}

                // go on with the parts of a text, a list and what `array_map` returns. nothing is known of the rest
                _ => {
                    if !self.add_value_parts(searched_value, security_check, &mut value_parts) {
                        value_parts.clear();
                    }
                }
            }

            // mark the parts of a decoded value, which brings back what an escape inside it took out
            let is_decoded_value = self.decodes_value_parts(searched_value, security_check);
            value_search.add_value_parts(value_parts.drain(..).map(|value_part| SearchedValue {
                value: value_part,
                is_decoded: is_decoded_value,
            }));
        }
        false
    }

    /// Returns what is known about the result of a function of the read that a value calls, in a language whose results
    /// the link follows.
    fn find_followed_result(&self, checked_value: FactId) -> Option<FunctionResultSafety> {
        let language_data = self.file_typing.link_index.language_data;
        let called_function = self.file_typing.called_function(checked_value);
        let followed_function = called_function.filter(|_| language_data.follows_built_texts);
        followed_function.map(|function_id| self.find_result_safety(function_id))
    }

    /// Returns what a property keeps of what a visitor sent. A value reads one as `@kind` and through the method that
    /// `attr_reader :kind` adds.
    fn find_request_data_kind(&self, checked_value: FactId) -> Option<RequestDataKind> {
        let (object_value, member_name) = match self.file_typing.file_facts.expression(checked_value) {
            Expression::Property {
                object_value,
                property_name,
            } => (object_value, property_name),
            Expression::Call {
                object_value,
                method_name,
                ..
            } if self.file_typing.called_function(checked_value).is_none() => (object_value, method_name),
            _ => return None,
        };

        // find the property in the class of the object
        let link_index = self.file_typing.link_index;
        let object_type = self.file_typing.value_type(object_value);
        let type_id = object_type.class.to_project()?;
        let property_name = match self.file_typing.file_facts.expression(checked_value) {
            Expression::Call { .. } => {
                let linked_language = &link_index.linked_language;
                linked_language.find_read_variable(link_index, type_id, member_name)?
            }
            _ => member_name,
        };
        link_index.find_property_data_kind(type_id, property_name, |property_id| {
            self.find_data_kind_of_property(property_id)
        })
    }

    /// Says whether a value is a row of the database or the request.
    fn is_stored_object(&self, checked_value: FactId) -> bool {
        self.file_typing.value_type(checked_value).kind == ValueKind::Row || self.is_request_object(checked_value)
    }

    /// Says whether a call returns the signed-in user.
    fn returns_user(&self, call_expression: Expression) -> bool {
        let Expression::Call { method_name, .. } = call_expression else {
            return false;
        };
        let method_roles = self.file_typing.link_index.find_method_roles(method_name);
        method_roles.is_signed_in_user_method
    }
}
