//! Types the parameters of a closure from the call that receives the closure.

use super::FileTyping;
use crate::name_table::FactId;
use crate::php_syntax::facts::PhpExpression;
use crate::php_syntax::loaded_relations::NO_RELATIONS_LOADED;
use crate::php_syntax::name_roles::ClosureInput;
use crate::php_syntax::used_operations::UsedOperation;
use crate::php_syntax::value_types::{ValueKind, ValueType};

impl FileTyping<'_, '_> {
    /// Types a parameter of a closure from the call that receives the closure.
    pub(super) fn type_closure_parameter(
        &mut self,
        parameter_id: FactId,
        context_id: FactId,
        parameter_index: u32,
    ) -> ValueType {
        let Some(closure_context) = self.file_facts.contexts.get(context_id as usize) else {
            return ValueType::UNKNOWN;
        };
        match self.file_facts.expression(closure_context.list_or_call) {
            PhpExpression::Call {
                object_value,
                method_name,
                ..
            } => {
                // leave out the closure of a route, which finds its rows itself. only the declared type says what they
                // are
                if self.registers_route(parameter_id, closure_context.list_or_call) {
                    return ValueType {
                        relation_set_id: NO_RELATIONS_LOADED,
                        ..ValueType::UNKNOWN
                    };
                }

                // start a query for a call such as `Order::chunk(100, ...)`, which gives the closure its rows
                let object_type = self.read_later_type(parameter_id, object_value);
                let object_type = self.to_started_query(object_type, method_name);
                let method_roles = self.link_index.find_method_roles(method_name);
                match (method_roles.closure_input, parameter_index) {
                    (ClosureInput::EachElement, 0) | (ClosureInput::ResultAndElement, 1) => {
                        // take one row after another from a query, as from a list of rows
                        let has_rows = object_type.is_query() || object_type.kind == ValueKind::Rows;
                        let element_list = if has_rows {
                            object_type.to_rows(ValueKind::Rows)
                        } else {
                            object_type
                        };
                        element_list.to_item()
                    }

                    // give the closure of a batch several rows
                    (ClosureInput::Batch, 0) if object_type.is_query() || object_type.kind == ValueKind::Rows => {
                        object_type.to_rows(ValueKind::Rows)
                    }
                    (ClosureInput::SameValue, 0) => object_type,

                    // give the closure of `whereHas('items', fn ($query) => ...)` a query of other rows
                    (ClosureInput::Unknown, 0) if object_type.is_query() => ValueType {
                        kind: ValueKind::Query,
                        ..ValueType::UNKNOWN
                    },
                    _ => ValueType::UNKNOWN,
                }
            }

            // find the list of `array_map`, which stands after the closure
            PhpExpression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let element_list = self.find_element_list(
                    self.link_index.lower_name(function_name),
                    argument_list,
                    parameter_index,
                );
                element_list.map_or(ValueType::UNKNOWN, |element_list| {
                    self.read_later_type(parameter_id, element_list).to_item()
                })
            }
            _ => ValueType::UNKNOWN,
        }
    }

    /// Returns the list whose elements a function gives to a parameter of its closure. `array_map` gives each parameter
    /// the elements of a list of its own, and `usort` gives every parameter the ones of its only list. The function's
    /// name is in lower case.
    pub fn find_element_list(
        &self,
        function_name: FactId,
        argument_list: FactId,
        argument_index: u32,
    ) -> Option<FactId> {
        let function_roles = self.link_index.linked_rules.function_roles(function_name);
        let first_list_index = function_roles.and_then(|function_roles| function_roles.element_list_index)?;
        let list_index = match first_list_index {
            0 => 0,
            _ => first_list_index.saturating_add(argument_index),
        };
        let argument_values = self.file_facts.list_values(argument_list);
        argument_values.get(list_index as usize).copied()
    }

    /// Says whether the call that receives a closure registers a route.
    fn registers_route(&mut self, parameter_id: FactId, call_value: FactId) -> bool {
        let PhpExpression::Call {
            object_value,
            method_name,
            ..
        } = self.file_facts.expression(call_value)
        else {
            return false;
        };

        // leave out a method that registers no route
        let route_operations = &self.link_index.linked_rules.route_operations;
        if !route_operations.has_name(self.link_index.lower_name(method_name)) {
            return false;
        }

        // read the class of `Route::get(...)` first, because it stands after the arguments
        if object_value > parameter_id {
            self.later_types.push((object_value, self.value_type(object_value)));
        }
        let route_call = UsedOperation::read_call(self, call_value);
        route_call.is_some_and(|route_call| route_call.is_listed(self, route_operations))
    }

    /// Returns the type of a value that can stand after the one that reads it.
    fn read_later_type(&mut self, reading_id: FactId, value_id: FactId) -> ValueType {
        if value_id < reading_id {
            return self.value_type(value_id);
        }

        // look for a value that reads no other one: a class name or a declared type
        let php_expression = self.file_facts.expression(value_id);
        let is_class_or_declared_type = matches!(
            php_expression,
            PhpExpression::Typed(_)
                | PhpExpression::ClassName(_)
                | PhpExpression::OwnClass(_)
                | PhpExpression::OwnObject(_)
        );
        if is_class_or_declared_type {
            return self.type_expression(value_id);
        }

        // keep the type to compare it with the one that the pass gives the value
        let later_type = self.value_type(value_id);
        self.later_types.push((value_id, later_type));
        later_type
    }
}
