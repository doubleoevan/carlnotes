//! Types what the call of a function with no class returns, and what a method returns for the object it is called on.

use super::FileTyping;
use crate::name_table::FactId;
use crate::type_ref::TypeRef;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::name_roles::FunctionResult;
use crate::untyped_languages::value_types::{ValueKind, ValueType};

impl FileTyping<'_, '_> {
    /// Types the call of a function and keeps the function if the read declares it.
    pub(super) fn type_function_call(
        &mut self,
        call_id: FactId,
        function_name: FactId,
        namespace_name: FactId,
        argument_list: FactId,
    ) -> ValueType {
        let own_functions = self.link_index.linked_language.list_called_functions(
            self.link_index,
            self.linked_file,
            function_name,
            namespace_name,
        );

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

        // ask for a function that a library of the language declares
        let linked_language = &self.link_index.linked_language;
        if let Some(known_type) = linked_language.type_undeclared_function(self, function_name) {
            return known_type;
        }

        // read what a listed function returns: its list, an element of it or an object of the class that it gets
        let name_key = self.link_index.name_key(function_name);
        let function_roles = self.link_index.linked_rules.function_roles(name_key);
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
            _ => match self.link_index.linked_rules.function_returned_type(name_key) {
                Some(returned_type) => self.link_index.type_object(TypeRef::outside(returned_type)),
                None => ValueType::new(ValueKind::CallResult, TypeRef::outside(function_name)),
            },
        }
    }
}

/// Returns the type of a result. A method that returns its own object returns the value that it is called on, or an
/// object of the class if the code calls it on the class.
pub fn to_result_type(returned_type: ValueType, object_type: ValueType, link_index: &LinkIndex<'_>) -> ValueType {
    match (returned_type.kind, object_type.kind) {
        (ValueKind::CalledObject, ValueKind::ClassName) => link_index.type_object(object_type.class),
        (ValueKind::CalledObject, _) => object_type,
        _ => returned_type,
    }
}
