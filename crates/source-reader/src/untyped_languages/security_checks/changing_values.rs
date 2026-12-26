//! Says whether a value can change for a Security check. A literal, a constant and a number cannot, and neither can a
//! value that a listed call makes safe. Any other value can change if a part of it can.

use super::SecurityReader;
use super::value_search::SearchedValue;
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, TypeKind};
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::name_words::holds_any_word;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueKind;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a part of a value can change and no call makes it safe for the check. The check reads each value of
    /// the file once, so this search needs no limit.
    pub(super) fn can_change_value(&mut self, checked_value: FactId, security_check: &SecurityCheck) -> bool {
        let asked_count = self.unfinished_results.count_asked_functions();
        let mut read_values = Vec::new();
        let can_change = self.holds_changing_part(checked_value, security_check, &mut read_values);

        // forget what the search found if it needs the result of a function that can still change
        if self.unfinished_results.count_asked_functions() > asked_count {
            let changing_values = &mut self.check_results[security_check.check_index].changing_values;
            for read_value in read_values {
                changing_values.forget_result(read_value);
            }
        }
        can_change
    }

    /// Looks for a part of a value that can change. Lists the values that it reads while the link reads the results of
    /// the functions.
    fn holds_changing_part(
        &mut self,
        checked_value: FactId,
        security_check: &SecurityCheck,
        read_values: &mut Vec<SearchedValue>,
    ) -> bool {
        let first_value = SearchedValue {
            value: checked_value,
            is_decoded: false,
        };
        let mut waiting_values = vec![(first_value, false)];
        let mut value_parts = Vec::new();
        while let Some((searched_value, has_fixed_parts)) = waiting_values.pop() {
            // count the value as fixed after its last part, because the first part that can change ends the search
            let changing_values = &mut self.check_results[security_check.check_index].changing_values;
            if has_fixed_parts {
                changing_values.set(searched_value, false);
                continue;
            }

            // take the result of an earlier search
            match changing_values.get(searched_value) {
                Some(true) => return true,
                Some(false) => continue,
                None => {}
            }

            // let the value count as one that can change until its parts are read. a value that is made of itself
            // keeps that result
            changing_values.set(searched_value, true);
            waiting_values.push((searched_value, true));
            read_values.extend(self.unfinished_results.is_reading_results().then_some(searched_value));
            if self.is_safe_value(searched_value, security_check) {
                continue;
            }

            // go on with the parts of a value that is not safe as a whole
            if !self.add_value_parts(searched_value, security_check, &mut value_parts) {
                return true;
            }

            // tell each part whether a function around it decodes it
            let is_decoded_value = self.decodes_value_parts(searched_value, security_check);
            let searched_parts = value_parts.drain(..).map(|value_part| SearchedValue {
                value: value_part,
                is_decoded: is_decoded_value,
            });
            waiting_values.extend(searched_parts.map(|searched_part| (searched_part, false)));
        }
        false
    }

    /// Says whether a value is fixed, or safe as a whole.
    pub(super) fn is_safe_value(&mut self, searched_value: SearchedValue, security_check: &SecurityCheck) -> bool {
        let value_expression = self.file_typing.file_facts.expression(searched_value.value);
        if value_expression.is_written() {
            return true;
        }

        // keep each parameter that the search comes to, because its value can reach the result
        if self.has_fixed_parameters
            && let Expression::Parameter {
                function_index,
                parameter_key,
            } = value_expression
        {
            let check_results = &mut self.check_results[security_check.check_index];
            check_results.reached_parameters.insert((function_index, parameter_key));
            return true;
        }

        // take the result of an earlier search
        let safe_values = &self.check_results[security_check.check_index].safe_values;
        if let Some(is_safe_value) = safe_values.get(searched_value) {
            return is_safe_value;
        }

        // read a property and the chain of a call once
        let asked_count = self.unfinished_results.count_asked_functions();
        let is_safe_value = match value_expression {
            Expression::Property {
                object_value,
                property_name,
            } => self.is_safe_property(object_value, property_name, security_check),
            Expression::Call { .. } | Expression::FunctionCall { .. } => {
                self.is_safe_call(searched_value, security_check)
            }

            // look at the function of the same name for what a template can get from its caller
            Expression::PassedVariable(variable_name) => self.is_safe_name(variable_name, security_check),
            _ => return false,
        };

        // keep the result unless it needs one that can still change
        if self.unfinished_results.count_asked_functions() == asked_count {
            let safe_values = &mut self.check_results[security_check.check_index].safe_values;
            safe_values.set(searched_value, is_safe_value);
        }
        is_safe_value
    }

    /// Says whether a function decodes what a value is made of, at the value itself or further out. `urldecode` turns
    /// `..%2F` back into a path, so a `basename` inside it makes nothing safe.
    pub(super) fn decodes_value_parts(&self, searched_value: SearchedValue, security_check: &SecurityCheck) -> bool {
        let link_index = self.file_typing.link_index;
        match self.file_typing.file_facts.expression(searched_value.value) {
            // look the function up among the decoders of every check and of this one
            Expression::FunctionCall { function_name, .. } => {
                let name_key = link_index.name_key(function_name);
                searched_value.is_decoded
                    || self.security_lists.decoding_functions.contains(&name_key)
                    || security_check.decoding_functions.contains(&name_key)
            }

            // look for the method among the ones that decode a text
            Expression::Call { method_name, .. } => {
                let name_key = link_index.name_key(method_name);
                searched_value.is_decoded || self.security_lists.decoding_methods.contains(&name_key)
            }
            _ => searched_value.is_decoded,
        }
    }

    /// Says whether a name in a template belongs to a function and to no variable. The call of a function of the read is
    /// a value of its own beside the name. A framework builds a function such as `rentals_path` itself.
    fn is_safe_name(&self, variable_name: FactId, security_check: &SecurityCheck) -> bool {
        let (file_typing, link_index) = (self.file_typing, self.file_typing.link_index);
        if !link_index.language_data.has_implicit_object {
            return false;
        }

        // look for the function in the read, and then among the listed safe ones
        let linked_language = &link_index.linked_language;
        let called_functions =
            linked_language.list_called_functions(link_index, file_typing.linked_file, variable_name, NO_FACT);
        let safe_functions = &self.security_lists.safe_calls.functions;
        !called_functions.is_empty()
            || safe_functions.contains(&link_index.name_key(variable_name))
            || self.has_listed_name(variable_name, &security_check.escaping_calls)
    }

    /// Says whether a property holds a value that the code writes, or the key of a row.
    fn is_safe_property(&self, object_value: FactId, property_name: FactId, security_check: &SecurityCheck) -> bool {
        // trust a name such as `tableName`, unless it is a property of a request, which holds what a visitor sent
        let link_index = self.file_typing.link_index;
        let property_text = link_index.name_table.text(property_name);
        if holds_any_word(property_text, &security_check.safe_name_words) {
            return !self.holds_request_value(object_value);
        }

        // trust the key of a row, because no visitor chooses it
        let object_type = self.file_typing.value_type(object_value);
        let safe_row_properties = &self.security_lists.safe_row_properties;
        if object_type.kind == ValueKind::Row && safe_row_properties.contains(&link_index.name_key(property_name)) {
            return true;
        }

        // trust a property that the code fixes. the code of an enum writes the value of each case
        let Some(type_id) = object_type.class.to_project() else {
            return false;
        };
        let linked_type = link_index.linked_type(type_id);
        let linked_property = link_index.find_property(type_id, property_name);
        linked_type.is_some_and(|linked_type| linked_type.kind == TypeKind::Enum)
            || linked_property.is_some_and(|linked_property| linked_property.has_fixed_value == Some(true))
    }

    /// Says whether a call only reads the key of a row, or an attribute that the code fixes. No request holds either.
    pub(super) fn is_safe_member(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let member_name = used_operation.operation_name;
        if used_operation.operation_kind != OperationKind::Method {
            return false;
        }

        // take the columns of `Rental.pluck(:id)` as keys too
        let name_key = link_index.name_key(member_name);
        let object_type = used_operation.object_type;
        if self.security_lists.column_methods.contains(&name_key) {
            let argument_values = self.file_typing.file_facts.list_values(used_operation.argument_list);
            let mut column_values = argument_values.iter();
            return !argument_values.is_empty()
                && column_values.all(|column_value| self.is_key_name(*column_value, object_type.class));
        }

        // trust the key of a model's row. trust the key of any other object too, but not of the request or of the
        // object around the code, which can have an argument of that name. a class has no columns, so its method makes
        // a key
        let has_key = match object_type.kind {
            ValueKind::ClassName => self.has_key_name(member_name),
            _ => self.is_row_key(member_name, object_type.class),
        };
        if has_key {
            let is_model_row = link_index.class_roles(object_type.class).has(ClassRoles::MODEL);
            return is_model_row
                || !self.is_own_object(used_operation.object_value)
                    && !self.holds_request_value(used_operation.object_value);
        }

        // look for an attribute that the code fixes
        let read_property = object_type.class.to_project().and_then(|type_id| {
            link_index
                .linked_language
                .find_read_property(link_index, type_id, member_name)
        });
        read_property.is_some_and(|read_property| read_property.has_fixed_value == Some(true))
    }

    /// Says whether a call reads a member of the request itself. `request.path` is what the visitor sent, and
    /// `upload.path` is not.
    fn reads_request_member(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let object_type = used_operation.object_type;
        link_index.language_data.has_implicit_object
            && object_type.kind == ValueKind::Object
            && link_index.class_roles(object_type.class).has(ClassRoles::REQUEST)
    }

    /// Says whether a value is the name of a row's key.
    fn is_key_name(&self, column_value: FactId, model_class: TypeRef) -> bool {
        match self.file_typing.file_facts.expression(column_value) {
            Expression::Text(column_name) => self.is_row_key(column_name, model_class),
            _ => false,
        }
    }

    /// Says whether a name belongs to the key of a row, such as `id` and `shop_id`. The models of the read say more about
    /// their columns than the names. An object of a library keeps its own keys.
    fn is_row_key(&self, member_name: FactId, model_class: TypeRef) -> bool {
        let link_index = self.file_typing.link_index;
        if self.is_known_row_member(member_name) {
            return true;
        }
        if !self.has_key_name(member_name) {
            return false;
        }

        // ask what the relations say
        let project_id = self.file_typing.linked_file.project_id;
        let is_model = link_index.class_roles(model_class).has(ClassRoles::MODEL);
        let model_id = model_class.to_project().filter(|_| is_model);
        model_class.to_outside().is_some()
            || link_index
                .linked_language
                .is_key_column(link_index, project_id, model_id, member_name)
    }

    /// Says whether every row has a member of this name, such as `id` and `created_at`.
    fn is_known_row_member(&self, member_name: FactId) -> bool {
        let name_key = self.file_typing.link_index.name_key(member_name);
        self.security_lists.safe_row_properties.contains(&name_key)
    }

    /// Says whether a name is one that every row has, or ends like the name of a key.
    fn has_key_name(&self, member_name: FactId) -> bool {
        let member_text = self.file_typing.link_index.name_table.text(member_name);
        let mut key_ends = self.security_lists.row_key_ends.iter();
        self.is_known_row_member(member_name) || key_ends.any(|key_end| member_text.ends_with(key_end.as_str()))
    }

    /// Says whether a call returns a value that is safe for a check. An escape does not count if a later call decodes
    /// its result.
    fn is_safe_call(&self, searched_value: SearchedValue, security_check: &SecurityCheck) -> bool {
        let file_typing = self.file_typing;
        let link_index = file_typing.link_index;
        let (call_value, is_escape_kept) = (searched_value.value, !searched_value.is_decoded);

        // trust a function of the read if it returns only what the code writes
        let called_function = file_typing.called_function(call_value);
        let result_safety = called_function.map(|function_id| self.find_result_safety(function_id));
        if result_safety.is_some_and(|result_safety| result_safety.is_fixed(security_check.check_index)) {
            return true;
        }

        // read the name of the call. one such as `real_escape_string` or `tableName` says that the result is safe
        let called_text = match file_typing.file_facts.expression(call_value) {
            Expression::Call {
                method_name: called_name,
                ..
            }
            | Expression::FunctionCall {
                function_name: called_name,
                ..
            } => link_index.name_table.text(called_name),
            _ => "",
        };
        if holds_any_word(called_text, &security_check.safe_name_words)
            || (is_escape_kept && holds_any_word(called_text, &security_check.escaping_name_words))
        {
            return true;
        }

        // read the call with its chain. a project can hold the library that a list names
        let Some(used_operation) = UsedOperation::read_call(file_typing, call_value) else {
            return false;
        };

        // trust a listed call, because its value can't change the operation. an escape can have the name of a member that
        // a request has too, such as `path`
        if self.is_listed_call(&used_operation, &self.security_lists.safe_calls)
            || (is_escape_kept
                && !self.reads_request_member(&used_operation)
                && self.is_listed_call(&used_operation, &security_check.escaping_calls)
                && !self.is_listed_call(&used_operation, &security_check.other_escaping_calls))
        {
            return true;
        }

        // trust the fixed values of any other function of the read. a language that follows built texts trusts only the
        // results by check above, because they join the methods of the subclasses
        if let Some(function_id) = called_function {
            let linked_function = link_index.linked_function(function_id);
            return !link_index.language_data.follows_built_texts
                && linked_function.is_some_and(|linked_function| linked_function.has_fixed_result);
        }

        // trust the key of a row and a variable of the object that the code fixes
        if link_index.language_data.has_implicit_object && self.is_safe_member(&used_operation) {
            return true;
        }

        // leave the arguments of the check's own operations to the check, which reads them where they stand
        let mut checked_arguments = security_check.checked_arguments.iter();
        self.is_checked_name(&used_operation)
            && checked_arguments.any(|checked_argument| self.is_checked_call(&used_operation, checked_argument))
    }
}
