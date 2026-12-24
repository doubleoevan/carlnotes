//! Says whether a value can change for a Security check. A literal, a constant and a number cannot, and neither can a
//! value that a listed call makes safe. Any other value can change if a part of it can.

use super::SecurityReader;
use super::value_search::SearchedValue;
use crate::name_table::FactId;
use crate::php_syntax::facts::{PhpExpression, PhpTypeKind};
use crate::php_syntax::linked_rules::SecurityCheck;
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_types::ValueKind;
use crate::php_syntax::written_names::holds_any_word;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a part of a value can change and no call makes it safe for the check. The check reads each value of
    /// the file once, so this search needs no limit.
    pub(super) fn can_change_value(&mut self, checked_value: FactId, security_check: &SecurityCheck) -> bool {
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
        let php_expression = self.file_typing.file_facts.expression(searched_value.value);
        if php_expression.is_written() {
            return true;
        }

        // take the result of an earlier search
        let safe_values = &self.check_results[security_check.check_index].safe_values;
        if let Some(is_safe_value) = safe_values.get(searched_value) {
            return is_safe_value;
        }

        // read a property and the chain of a call once
        let is_safe_value = match php_expression {
            PhpExpression::Property {
                object_value,
                property_name,
            } => self.is_safe_property(object_value, property_name, security_check),
            PhpExpression::Call { .. } | PhpExpression::FunctionCall { .. } => {
                self.is_safe_call(searched_value, security_check)
            }
            _ => return false,
        };
        let safe_values = &mut self.check_results[security_check.check_index].safe_values;
        safe_values.set(searched_value, is_safe_value);
        is_safe_value
    }

    /// Says whether a function decodes what a value is made of, at the value itself or further out. `urldecode` turns
    /// `..%2F` back into a path, so a `basename` inside it makes nothing safe.
    pub(super) fn decodes_value_parts(&self, searched_value: SearchedValue, security_check: &SecurityCheck) -> bool {
        let PhpExpression::FunctionCall { function_name, .. } =
            self.file_typing.file_facts.expression(searched_value.value)
        else {
            return searched_value.is_decoded;
        };

        // look the function up among the decoders of every check and of this one
        let lower_name = self.file_typing.link_index.lower_name(function_name);
        searched_value.is_decoded
            || self.security_lists.decoding_functions.contains(&lower_name)
            || security_check.decoding_functions.contains(&lower_name)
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
        if object_type.kind == ValueKind::Row && safe_row_properties.contains(&link_index.lower_name(property_name)) {
            return true;
        }

        // trust a property that the code fixes. the code of an enum writes the value of each case
        let Some(type_id) = object_type.class.to_project() else {
            return false;
        };
        let linked_type = link_index.linked_type(type_id);
        let linked_property = link_index.find_property(type_id, property_name);
        linked_type.is_some_and(|linked_type| linked_type.kind == PhpTypeKind::Enum)
            || linked_property.is_some_and(|linked_property| linked_property.has_fixed_value == Some(true))
    }

    /// Says whether a call returns a value that is safe for a check. An escape does not count if a later call decodes
    /// its result.
    fn is_safe_call(&self, searched_value: SearchedValue, security_check: &SecurityCheck) -> bool {
        // read the name of the call. one such as `real_escape_string` or `tableName` says that the result is safe
        let file_typing = self.file_typing;
        let link_index = file_typing.link_index;
        let (call_value, is_escape_kept) = (searched_value.value, !searched_value.is_decoded);
        let called_text = match file_typing.file_facts.expression(call_value) {
            PhpExpression::Call {
                method_name: called_name,
                ..
            }
            | PhpExpression::FunctionCall {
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

        // trust a listed call, because its value can't change the operation
        if self.is_listed_call(&used_operation, &self.security_lists.safe_calls)
            || (is_escape_kept && self.is_listed_call(&used_operation, &security_check.escaping_calls))
        {
            return true;
        }

        // trust a function of the read if it returns only what the code writes
        if let Some(function_id) = file_typing.called_function(call_value) {
            let linked_function = link_index.linked_function(function_id);
            return linked_function.is_some_and(|linked_function| linked_function.has_fixed_result);
        }

        // trust `$query->createNamedParameter($id)`, which binds its value
        let lower_name = link_index.lower_name(used_operation.operation_name);
        if used_operation.operation_kind == OperationKind::Method
            && self.security_lists.safe_query_methods.contains(&lower_name)
        {
            return true;
        }

        // leave the arguments of the check's own operations to the check, which reads them where they stand
        let mut checked_arguments = security_check.checked_arguments.iter();
        checked_arguments.any(|checked_argument| self.is_checked_call(&used_operation, checked_argument))
    }
}
