//! Says whether a value holds what a visitor sent: a value of the request, or a column of a row that holds an earlier
//! one.

use super::SecurityReader;
use super::value_search::{SearchedValue, ValueSearch};
use crate::name_table::FactId;
use crate::php_syntax::facts::PhpExpression;
use crate::php_syntax::linked_rules::SecurityCheck;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::value_types::ValueKind;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a value of the request is a part of a value, with any call around it.
    pub(super) fn holds_request_value(&self, checked_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut value_search = ValueSearch::new(checked_value);
        let mut value_parts = Vec::new();
        while let Some(searched_value) = value_search.next() {
            // look into everything that the value is made of
            let php_expression = file_facts.expression(searched_value);
            if matches!(php_expression, PhpExpression::RequestValue { .. }) {
                return true;
            }

            // skip a row of the database, which `$request->user()` returns
            let value_type = self.file_typing.value_type(searched_value);
            if value_type.kind == ValueKind::Row || self.returns_user(php_expression) {
                continue;
            }

            // find what the visitor sent in any other call on a request
            let class_roles = self.file_typing.link_index.class_roles(value_type.class);
            if class_roles.has(ClassRoles::REQUEST) {
                return true;
            }

            // search the parts of every other value
            file_facts.visit_inner_values(php_expression, &mut |inner_value| value_parts.push(inner_value));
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

            // say what the value is or go on with its parts
            match file_facts.expression(searched_value.value) {
                PhpExpression::RequestValue { .. } => return true,

                // look at the object. `$note->body`, `$note->getBody()` and `$row['body']` read a column of a row, and
                // `$request->input('name')` a value of the request
                PhpExpression::Property { object_value, .. }
                | PhpExpression::Call { object_value, .. }
                | PhpExpression::Element(object_value) => {
                    if self.is_stored_object(object_value) {
                        return true;
                    }
                    value_parts.push(object_value);
                }
                PhpExpression::FunctionCall { .. } if self.is_stored_object(searched_value.value) => return true,

                // go on with the text of `nl2br($text)` and of a project's own `__($text)`, which return the same text
                PhpExpression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.is_pass_through_function(self.file_typing.link_index.lower_name(function_name)) => {
                    value_parts.extend(file_facts.list_values(argument_list));
                }

                // skip a new object, which can hold anything
                PhpExpression::New { .. } => {}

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

    /// Says whether a value is a row of the database or the request.
    fn is_stored_object(&self, checked_value: FactId) -> bool {
        let value_type = self.file_typing.value_type(checked_value);
        let class_roles = self.file_typing.link_index.class_roles(value_type.class);
        value_type.kind == ValueKind::Row || class_roles.has(ClassRoles::REQUEST)
    }

    /// Says whether a call returns the signed-in user.
    fn returns_user(&self, php_expression: PhpExpression) -> bool {
        let PhpExpression::Call { method_name, .. } = php_expression else {
            return false;
        };
        let method_roles = self.file_typing.link_index.find_method_roles(method_name);
        method_roles.is_signed_in_user_method
    }
}
