//! Lists the Security candidates of one PHP file. A candidate is a listed operation, or a call that gets the text of a
//! query, with an argument that can change.
//!
//! A type or a function counts only through a declaration, an import or its full name. `changing_values` says which
//! values can change, `changing_paths` which paths and hosts can, and `visitor_values` which values a visitor sent.
//! `value_search` holds what the three searches share.

mod changing_paths;
mod changing_values;
mod value_parts;
mod value_search;
mod visitor_values;

use crate::linked_checks::FoundCandidate;
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{PhpExpression, TRUE_TEXT, UNKNOWN_EXPRESSION};
use crate::php_syntax::known_values::KnownValueReader;
use crate::php_syntax::linked_rules::{CheckedArgument, ListedCalls, SecurityCheck, SecurityLists};
use crate::php_syntax::name_roles::{ClassRoles, QueriedValues};
use crate::php_syntax::rule_files::UnsafeValue;
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_typing::FileTyping;
use value_search::CheckResults;

/// Lists the content types of a page whose scripts a browser runs.
const PAGE_TYPES: [&str; 5] = [
    "application/xhtml+xml",
    "application/xml",
    "image/svg+xml",
    "text/html",
    "text/xml",
];

/// Reads the Security candidates of one file.
struct SecurityReader<'typing, 'link, 'read> {
    /// Types the file's values.
    file_typing: &'typing FileTyping<'link, 'read>,
    /// Holds the Security lists.
    security_lists: &'link SecurityLists,
    /// Reads the properties and the addresses that the code fixes.
    known_value_reader: KnownValueReader<'link, 'read>,
    /// Keeps the results of each check by its index.
    check_results: Vec<CheckResults>,
}

/// Lists the Security candidates of one file in the order of its operations.
pub fn list_security_candidates<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
    security_lists: &'link SecurityLists,
) -> Vec<FoundCandidate<'link>> {
    let mut security_reader = SecurityReader {
        file_typing,
        security_lists,
        known_value_reader: KnownValueReader::new(
            file_typing.link_index,
            file_typing.linked_file,
            file_typing.file_facts,
        ),
        check_results: security_lists.checks.iter().map(|_| CheckResults::default()).collect(),
    };

    // rule out most operations by their name and their arguments. no request reaches a migration or a seeder
    let mut found_candidates = Vec::new();
    for used_operation in used_operations {
        let query_texts = used_operation.list_query_texts(file_typing);
        let is_checked_operation = !query_texts.is_empty() || security_reader.is_checked_name(used_operation);
        let outer_roles = file_typing.find_outer_roles(used_operation.php_operation.function);
        if !is_checked_operation || outer_roles.has(ClassRoles::SETS_UP_DATABASE) {
            continue;
        }

        // run every check, because one operation can give several checks an unsafe value
        for security_check in &security_lists.checks {
            let unsafe_value = security_reader
                .find_unsafe_value(used_operation, security_check)
                .or_else(|| security_reader.find_changing_query(&query_texts, security_check));
            let Some(unsafe_value) = unsafe_value else {
                continue;
            };

            // say whether a visitor chooses the value
            let operation_line = used_operation.php_operation.line;
            found_candidates.push(FoundCandidate {
                has_request_data: security_reader.holds_request_value(unsafe_value),
                ..FoundCandidate::new(
                    operation_line,
                    &security_check.check_name,
                    used_operation.describe_operation(file_typing),
                )
            });
        }
    }
    found_candidates
}

impl SecurityReader<'_, '_, '_> {
    /// Says whether some check names the function, the method or the class of an operation.
    fn is_checked_name(&self, used_operation: &UsedOperation) -> bool {
        let used_name = match used_operation.operation_kind {
            OperationKind::Creation => used_operation.object_type.class.to_outside().unwrap_or(NO_FACT),
            _ => used_operation.operation_name,
        };
        let lower_name = self.file_typing.link_index.lower_name(used_name);
        self.security_lists.checked_names.contains(&lower_name)
    }

    /// Finds a text that can change among the texts of queries that a call gets.
    fn find_changing_query(&mut self, query_texts: &[FactId], security_check: &SecurityCheck) -> Option<FactId> {
        if !security_check.should_read_query_texts {
            return None;
        }
        let mut query_texts = query_texts.iter().copied();
        query_texts.find(|query_text| self.can_change_value(*query_text, security_check))
    }

    /// Returns the first unsafe value that an operation gives a check.
    fn find_unsafe_value(&mut self, used_operation: &UsedOperation, security_check: &SecurityCheck) -> Option<FactId> {
        security_check.checked_arguments.iter().find_map(|checked_argument| {
            if !self.is_checked_call(used_operation, checked_argument)
                || self.has_safe_option(used_operation, checked_argument)
            {
                return None;
            }

            // read the argument, or only one of its options
            let mut checked_values = self.list_checked_values(used_operation, checked_argument).into_iter();
            checked_values.find(|checked_value| {
                self.is_unsafe_value(*checked_value, checked_argument.unsafe_value, security_check)
            })
        })
    }

    /// Says whether an operation is one of the calls that an argument belongs to.
    fn is_checked_call(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> bool {
        if self.is_listed_call(used_operation, &checked_argument.calls) {
            return true;
        }
        if used_operation.operation_kind != OperationKind::Method {
            return false;
        }

        // compare the name of a query's method, no matter which class its rows have
        let link_index = self.file_typing.link_index;
        let lower_name = link_index.lower_name(used_operation.operation_name);
        if checked_argument.query_methods.contains(&lower_name) {
            return used_operation.to_queried_value(self.file_typing) == QueriedValues::QUERY;
        }

        // look for a condition on a query for an entity, which is a text. one on a query for a model is not
        let object_type = used_operation.object_type;
        checked_argument.entity_query_methods.contains(&lower_name)
            && object_type.is_query()
            && link_index.class_roles(object_type.class).has(ClassRoles::ENTITY)
    }

    /// Says whether a list names the function, the method or the construction of an operation.
    fn is_listed_call(&self, used_operation: &UsedOperation, listed_calls: &ListedCalls) -> bool {
        used_operation.is_listed(self.file_typing, &listed_calls.operations)
            || used_operation.is_listed_function(self.file_typing, &listed_calls.functions)
    }

    /// Says whether an argument of an operation is an array with an option that makes the call safe.
    fn has_safe_option(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> bool {
        // look for an option that makes the call safe. `'allowed_classes' => true` allows every class, and any other
        // value limits them
        let safe_value = self.find_used_option(used_operation, checked_argument.safe_option.as_deref());
        if safe_value.is_some_and(|safe_value| !self.matches_name(safe_value, TRUE_TEXT)) {
            return true;
        }

        // look for a type such as `'Content-Type' => 'text/csv'`, which says that the response is no page. an unknown
        // type counts as a page
        let type_value = self.find_used_option(used_operation, checked_argument.type_option.as_deref());
        type_value.is_some_and(|type_value| {
            let type_expression = self.file_typing.file_facts.expression(type_value);
            let mut page_types = PAGE_TYPES.iter();
            matches!(type_expression, PhpExpression::Text(_))
                && !page_types.any(|page_type| self.matches_name(type_value, page_type))
        })
    }

    /// Finds the value of an option among the arguments of an operation.
    fn find_used_option(&self, used_operation: &UsedOperation, option_name: Option<&str>) -> Option<FactId> {
        let option_name = option_name?;
        let file_facts = self.file_typing.file_facts;
        let mut argument_values = file_facts.list_values(used_operation.argument_list).iter();
        argument_values.find_map(|option_argument| {
            // take the array out of its label
            let option_list = match file_facts.expression(*option_argument) {
                PhpExpression::NamedArgument { argument_value, .. } => argument_value,
                _ => *option_argument,
            };
            self.find_option_value(option_list, option_name)
        })
    }

    /// Lists the values of an argument that a check reads.
    fn list_checked_values(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgument) -> Vec<FactId> {
        let (argument_list, argument_index) = (used_operation.argument_list, checked_argument.argument_index);
        let is_wanted_label = |argument_label: &str| {
            let mut argument_labels = checked_argument.labels.iter();
            argument_labels.any(|wanted_label| wanted_label == argument_label)
        };
        let file_typing = self.file_typing;
        let argument_values = file_typing.list_arguments(argument_list, is_wanted_label, argument_index);

        // take each argument as a whole if the check names no option
        let Some(option_name) = checked_argument.option_name.as_deref() else {
            return argument_values.collect();
        };

        // look for the option before its value, as in `curl_setopt($handle, CURLOPT_URL, $url)`
        let listed_arguments = self.file_typing.file_facts.list_values(argument_list);
        let option_argument = argument_index
            .checked_sub(1)
            .and_then(|option_index| listed_arguments.get(option_index));
        if option_argument.is_some_and(|option_argument| self.matches_name(*option_argument, option_name)) {
            return argument_values.collect();
        }

        // look for the option in an array, which holds the value beside the option's name
        argument_values
            .filter_map(|argument_value| self.find_option_value(argument_value, option_name))
            .collect()
    }

    /// Returns the value of an option in an array of options.
    fn find_option_value(&self, argument_value: FactId, option_name: &str) -> Option<FactId> {
        let PhpExpression::Array(item_list) = self.file_typing.file_facts.expression(argument_value) else {
            return None;
        };

        // find the last item with the option's name, because it counts over an equal key before it. the list holds each
        // key before its value
        let (item_pairs, _) = self.file_typing.file_facts.list_values(item_list).as_chunks::<2>();
        let mut named_items = item_pairs
            .iter()
            .filter(|[item_key, _]| self.matches_name(*item_key, option_name));
        named_items.next_back().map(|[_, item_value]| *item_value)
    }

    /// Says whether a value is the constant or the text of a name. A header can have its name in lower case.
    fn matches_name(&self, checked_value: FactId, wanted_name: &str) -> bool {
        let value_name = match self.file_typing.file_facts.expression(checked_value) {
            PhpExpression::ConstantName {
                constant_name: name_id, ..
            }
            | PhpExpression::Text(name_id) => name_id,
            _ => return false,
        };
        let value_text = self.file_typing.link_index.name_table.text(value_name);
        value_text.eq_ignore_ascii_case(wanted_name)
    }

    /// Says whether a value, or one of the values that the code chooses from, is one that a check counts.
    fn is_unsafe_value(
        &mut self,
        checked_value: FactId,
        unsafe_value: UnsafeValue,
        security_check: &SecurityCheck,
    ) -> bool {
        let mut choice_values = self.file_typing.file_facts.list_choices(&checked_value).iter();
        choice_values.any(|choice_value| self.is_unsafe_choice(*choice_value, unsafe_value, security_check))
    }

    /// Says whether a value that is no choice is one that a check counts. Many statements can use one value, and the
    /// check reads it once.
    fn is_unsafe_choice(
        &mut self,
        checked_value: FactId,
        unsafe_value: UnsafeValue,
        security_check: &SecurityCheck,
    ) -> bool {
        let result_key = (unsafe_value, checked_value);
        let unsafe_values = &self.check_results[security_check.check_index].unsafe_values;
        if let Some(is_unsafe_value) = unsafe_values.get(&result_key) {
            return *is_unsafe_value;
        }

        // read the value
        let is_unsafe_value = match unsafe_value {
            UnsafeValue::Changing => self.can_change_value(checked_value, security_check),
            UnsafeValue::Command => {
                !self.is_array_value(checked_value) && self.can_change_value(checked_value, security_check)
            }
            UnsafeValue::BuiltText => {
                self.is_built_condition(checked_value) && self.can_change_value(checked_value, security_check)
            }

            // look for a built text among several conditions
            UnsafeValue::BuiltTexts => {
                let mut condition_values = self.list_condition_values(checked_value).into_iter();
                condition_values.any(|condition_value| {
                    self.is_built_text(condition_value) && self.can_change_value(condition_value, security_check)
                })
            }

            // look for a value of the request
            UnsafeValue::Request => {
                self.holds_request_value(checked_value) && self.can_change_value(checked_value, security_check)
            }

            // leave out an array, which becomes no page
            UnsafeValue::Stored => {
                !self.is_array_value(checked_value)
                    && self.holds_stored_value(checked_value, security_check)
                    && self.can_change_value(checked_value, security_check)
            }

            // look for a path or a host that can change
            UnsafeValue::Path => !self.is_address(checked_value) && self.can_change_path(checked_value, security_check),
            UnsafeValue::Host => self.can_change_host(checked_value, security_check),
            UnsafeValue::StoredPath => {
                self.holds_stored_value(checked_value, security_check)
                    && !self.is_address(checked_value)
                    && self.can_change_path(checked_value, security_check)
            }

            // look for a host that can change in a web address, and for one that the request or a row gives
            UnsafeValue::AddressHost => {
                self.is_address(checked_value) && self.can_change_host(checked_value, security_check)
            }
            UnsafeValue::StoredHost => {
                let host_part = self.find_changing_host(checked_value, security_check);
                host_part.is_some_and(|host_part| self.holds_stored_value(host_part, security_check))
            }
        };

        // keep the result for the next statement
        let unsafe_values = &mut self.check_results[security_check.check_index].unsafe_values;
        unsafe_values.insert(result_key, is_unsafe_value);
        is_unsafe_value
    }

    /// Says whether a value is an array.
    fn is_array_value(&self, checked_value: FactId) -> bool {
        let php_expression = self.file_typing.file_facts.expression(checked_value);
        matches!(
            php_expression,
            PhpExpression::Array(_) | PhpExpression::AppendedList { .. }
        )
    }

    /// Lists the values that a query reads as conditions of their own: the value itself, or each value of an array that
    /// has no key beside it.
    fn list_condition_values(&self, condition_value: FactId) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts;
        let PhpExpression::Array(item_list) = file_facts.expression(condition_value) else {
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
    fn is_built_condition(&self, condition_value: FactId) -> bool {
        let condition_builders = &self.security_lists.condition_builders;
        self.is_built_text(condition_value)
            || UsedOperation::read_call(self.file_typing, condition_value)
                .is_some_and(|used_operation| used_operation.follows_call(self.file_typing, condition_builders))
    }

    /// Says whether the code writes a text and puts other values into it, as `"status = '$status'"` and
    /// `implode(' AND ', $conditions)` do.
    fn is_built_text(&self, text_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        match file_facts.expression(text_value) {
            PhpExpression::Joined(_) | PhpExpression::Query { .. } | PhpExpression::RequestValue { .. } => true,
            PhpExpression::NamedArgument { argument_value, .. } => self.is_built_text(argument_value),
            PhpExpression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let mut argument_values = file_facts.list_values(argument_list).iter();
                let is_text =
                    |argument_value: &FactId| matches!(file_facts.expression(*argument_value), PhpExpression::Text(_));
                self.is_pass_through_function(self.file_typing.link_index.lower_name(function_name))
                    && argument_values.any(is_text)
            }
            _ => false,
        }
    }
}
