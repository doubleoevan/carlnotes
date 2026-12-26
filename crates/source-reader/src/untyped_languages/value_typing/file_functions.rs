//! Says what the functions of a file get and return, which class declares each one and which one a call reaches.

use super::FileTyping;
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, FunctionFact, ParameterKey};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::passed_rows::RowDestination;
use crate::untyped_languages::value_types::{ValueKind, ValueType};

impl<'link> FileTyping<'link, '_> {
    /// Returns the type of what other code passes to a parameter of a function of the file. The rows that the project's
    /// own code passes say more than the kind of the class around the function.
    pub(super) fn type_parameter(&self, function_index: FactId, parameter_key: ParameterKey) -> ValueType {
        let received_type = self.type_received_parameter(function_index, parameter_key);
        if received_type != ValueType::UNKNOWN {
            return received_type;
        }

        // ask what the framework passes
        self.link_index
            .linked_language
            .type_parameter(self, function_index, parameter_key)
    }

    /// Looks for a parameter among the received rows.
    fn type_received_parameter(&self, function_index: FactId, parameter_key: ParameterKey) -> ValueType {
        if self.received_rows.row_types.is_empty() {
            return ValueType::UNKNOWN;
        }

        // the rows name a function by its id
        let function_id = self.find_function_id(function_index);
        function_id.map_or(ValueType::UNKNOWN, |function_id| {
            self.type_received_rows(RowDestination::Parameter(function_id, parameter_key))
        })
    }

    /// Types a value that a function returns. The object around the code counts as the one that the function is called
    /// on.
    pub fn type_returned_value(&self, returned_value: FactId) -> ValueType {
        let is_own_object = match self.file_facts.expression(returned_value) {
            Expression::OwnObject(_) => true,
            Expression::New { class_value, .. } => {
                matches!(self.file_facts.expression(class_value), Expression::OwnClass(_))
            }
            _ => false,
        };
        if is_own_object {
            ValueType {
                kind: ValueKind::CalledObject,
                ..ValueType::UNKNOWN
            }
        } else {
            self.value_type(returned_value)
        }
    }

    /// Returns the id of a function of the file, which is its index among the functions of the read.
    pub fn find_function_id(&self, function_index: FactId) -> Option<u32> {
        let function_ids = self.function_ids.get_or_init(|| {
            // give each function its id once
            let mut function_ids = vec![NO_FACT; self.file_facts.functions.len()];
            for (function_id, function_index) in self.link_index.list_function_ids(self.linked_file, self.file_facts) {
                function_ids[function_index as usize] = function_id;
            }
            function_ids
        });

        // look up the id of the function
        function_ids.get(function_index as usize).copied()
    }

    /// Lists the functions of the file in the order of the index.
    fn ordered_functions(&self) -> &[u32] {
        self.ordered_functions
            .get_or_init(|| self.link_index.order_functions(self.file_facts))
    }

    /// Names a function of the file with its class, such as `RentalsController.index`.
    pub fn describe_function(&self, function_index: FactId) -> Option<String> {
        let function_fact = self.file_facts.functions.get(function_index as usize)?;
        let class_type = match function_fact.owner {
            NO_FACT => TypeRef::NONE,
            owner_type => TypeRef::project(self.linked_file.first_type_id + owner_type),
        };
        Some(self.link_index.describe_member(class_type, function_fact.name))
    }

    /// Returns the index of the class that declares a function of the file, or none.
    pub fn find_outer_type(&self, function_index: FactId) -> FactId {
        let function_fact = self.file_facts.functions.get(function_index as usize);
        function_fact.map_or(NO_FACT, |function_fact| function_fact.owner)
    }

    /// Returns the roles of the class that declares a function of the file, with those of the file's path.
    pub fn find_outer_roles(&self, function_index: FactId) -> ClassRoles {
        let outer_type = self.find_outer_type(function_index);
        if outer_type == NO_FACT {
            return self.path_roles;
        }

        // join the roles of the class with the ones of the path
        let type_id = self.linked_file.first_type_id + outer_type;
        self.link_index
            .class_roles(TypeRef::project(type_id))
            .join(self.path_roles)
    }

    /// Returns the function that a call reaches.
    pub fn called_function(&self, expression_id: FactId) -> Option<u32> {
        let called_function = self.called_functions.get(expression_id as usize).copied();
        called_function.filter(|function_id| *function_id != NO_FACT)
    }

    /// Returns the function that a call reaches if the file declares it.
    pub fn called_own_function(&self, expression_id: FactId) -> Option<&'link FunctionFact> {
        let function_id = self.called_function(expression_id)?;
        let ordered_index = function_id.checked_sub(self.linked_file.first_function_id)?;
        let function_index = *self.ordered_functions().get(ordered_index as usize)?;
        self.file_facts.functions.get(function_index as usize)
    }

    /// Keeps the function that a call reaches.
    pub fn set_called_function(&mut self, call_id: FactId, function_id: u32) {
        if let Some(called_function) = self.called_functions.get_mut(call_id as usize) {
            *called_function = function_id;
        }
    }
}
