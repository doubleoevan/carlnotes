//! Types what a call of a PHP file returns and keeps the function of the read that the call reaches.

use super::FileTyping;
use crate::name_table::FactId;
use crate::php_syntax::facts::PhpExpression;
use crate::php_syntax::link_index::LinkIndex;
use crate::php_syntax::name_roles::{ClassRoles, FunctionResult};
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::type_ref::TypeRef;

impl FileTyping<'_, '_> {
    /// Types a call of a method and keeps the function that it reaches.
    pub(super) fn type_call(
        &mut self,
        call_id: FactId,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        if let Some(loaded_rows) = self.type_loaded_relation(object_value, written_name, argument_list) {
            return loaded_rows;
        }
        let object_type = self.find_member_owner(object_value, written_name);
        let method_name = self.link_index.lower_name(written_name);

        // look for the method in the read before the library's own ones
        let own_result = object_type
            .class
            .to_project()
            .and_then(|type_id| self.type_own_call(call_id, object_value, object_type, type_id, method_name));
        own_result.unwrap_or_else(|| self.type_library_call(object_value, object_type, written_name, argument_list))
    }

    /// Types a call of a method that the read declares.
    fn type_own_call(
        &mut self,
        call_id: FactId,
        object_value: FactId,
        object_type: ValueType,
        type_id: u32,
        method_name: FactId,
    ) -> Option<ValueType> {
        // look for a local scope, which a query of a model, the model's class and an object of it call by its short
        // name
        if let Some(scope_method) = self.link_index.find_scope(type_id, method_name) {
            let query_type = match object_type.kind {
                ValueKind::Row => self.to_model_query(object_type.class),
                _ => self.to_started_query(object_type, method_name),
            };
            if query_type.is_query() {
                self.called_functions[call_id as usize] = scope_method;
                return Some(self.type_scoped_query(query_type, scope_method));
            }
        }

        // leave out a query and a list, which have the methods of their library alone
        if !matches!(
            object_type.kind,
            ValueKind::Object | ValueKind::ClassName | ValueKind::Row
        ) {
            return None;
        }

        // start at what the class extends for `parent::`
        let is_parent_call = matches!(self.file_facts.expression(object_value), PhpExpression::ParentClass(_));
        let own_method = if is_parent_call {
            self.link_index.find_inherited_method(type_id, method_name)
        } else {
            self.link_index.find_method(type_id, method_name)
        };
        if let Some(own_method) = own_method {
            self.called_functions[call_id as usize] = own_method;

            // take the related rows for the getter of an entity's relation
            let is_getter = self.link_index.find_entity_relation(type_id, method_name).is_some();
            let related_rows = is_getter
                .then(|| self.type_relation(object_type, type_id, method_name))
                .flatten();
            let result_type = self.link_index.linked_function(own_method)?.result_type;
            let own_result = related_rows.unwrap_or_else(|| to_result_type(result_type, object_type, self.link_index));

            // look the method up among the listed ones if its declaration tells no result. a library that the
            // repository holds itself can declare it so
            return match own_result.kind {
                ValueKind::Unknown => self.find_member_type(object_type, method_name).or(Some(own_result)),
                _ => Some(own_result),
            };
        }

        // follow a facade to the class behind it, which gets the call
        if !self.link_index.class_roles(object_type.class).has(ClassRoles::FACADE) {
            return None;
        }
        let facade_class = self.link_index.find_facade_class(type_id);
        let class_id = facade_class.to_project()?;
        let facade_method = self.link_index.find_method(class_id, method_name)?;

        // keep the method and return its result
        self.called_functions[call_id as usize] = facade_method;
        let result_type = self.link_index.linked_function(facade_method)?.result_type;
        let class_type = self.link_index.type_object(facade_class);
        Some(to_result_type(result_type, class_type, self.link_index))
    }

    /// Types the call of a function and keeps the function if the read declares it.
    pub(super) fn type_function_call(
        &mut self,
        call_id: FactId,
        function_name: FactId,
        namespace_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        let project_id = self.linked_file.project_id;
        let own_functions = self
            .link_index
            .list_called_functions(project_id, function_name, namespace_name);

        // take the result of a function that one file declares
        match own_functions[..] {
            [] => {}
            [own_function] => {
                self.called_functions[call_id as usize] = own_function;
                let linked_function = self.link_index.linked_function(own_function);
                return linked_function.map_or_else(ValueType::default, |linked_function| linked_function.result_type);
            }

            // keep the functions of several files as candidates, because they leave the call with no single result
            _ => {
                self.candidate_functions.extend(own_functions);
                return ValueType::UNKNOWN;
            }
        }

        // read what a listed function returns: its list, an element of it or an object of the class that it gets
        let lower_name = self.link_index.lower_name(function_name);
        let function_roles = self.link_index.linked_rules.function_roles(lower_name);
        let first_argument = self.file_facts.list_values(argument_list).first();
        let argument_type =
            first_argument.map_or(ValueType::UNKNOWN, |argument_value| self.value_type(*argument_value));
        match function_roles.map(|function_roles| &function_roles.result) {
            Some(FunctionResult::SameList) => argument_type,
            Some(FunctionResult::Item) => argument_type.to_element(),
            Some(FunctionResult::ContainerObject) if argument_type.kind == ValueKind::ClassName => {
                self.link_index.type_object(argument_type.class)
            }

            // look for a framework's helper, which returns an object of a known class. any other result goes on with
            // the function's name
            _ => match self.link_index.linked_rules.function_returned_type(lower_name) {
                Some(returned_type) => self.link_index.type_object(TypeRef::outside(returned_type)),
                None => ValueType::new(ValueKind::CallResult, TypeRef::outside(function_name)),
            },
        }
    }
}

/// Returns the type of a result. A method that returns its own object returns the value that it is called on, or an
/// object of the class if the code calls it on the class.
pub(super) fn to_result_type(
    returned_type: ValueType,
    object_type: ValueType,
    link_index: &LinkIndex<'_>,
) -> ValueType {
    match (returned_type.kind, object_type.kind) {
        (ValueKind::CalledObject, ValueKind::ClassName) => link_index.type_object(object_type.class),
        (ValueKind::CalledObject, _) => object_type,
        _ => returned_type,
    }
}
