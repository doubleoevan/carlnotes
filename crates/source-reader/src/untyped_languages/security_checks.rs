//! Lists the Security candidates of one file. A candidate is a listed operation, or a call that gets the text of a
//! query, with an argument that can change.
//!
//! A type or a function counts only through a declaration, an import or its full name. `changing_values` says which
//! values can change, `changing_paths` which paths can, `changing_hosts` which hosts can, and `visitor_values` which
//! values a visitor sent. `value_search` holds what these searches share. `returned_values` and `kept_properties` say what
//! the functions and the properties of a file hold for the code that uses them. `checked_arguments` lists the values that
//! an operation gives a check, and `built_texts` says whether the code builds the text of a query itself.

// ask whether a value can change
mod changing_hosts;
mod changing_paths;
mod changing_values;
mod visitor_values;

// follow a value to its parts, to the functions that return it and to the properties that keep it
mod kept_properties;
mod returned_values;
mod value_parts;
mod value_search;

// read what an operation gets
mod built_texts;
mod checked_arguments;

use std::cell::OnceCell;

use crate::linked_checks::FoundCandidate;
use crate::name_table::{FactId, NO_FACT};
use crate::untyped_languages::known_values::KnownValueReader;
use crate::untyped_languages::linked_rules::{SecurityCheck, SecurityLists};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::result_safety::{RequestDataProperties, SafeFunctionResults};
use crate::untyped_languages::rule_files::{PageOutput, UnsafeValue};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_typing::FileTyping;
use returned_values::UnfinishedResults;
pub use returned_values::read_safe_results;
use value_search::CheckResults;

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
    /// Finds the functions of the file whose results are safe while the link still reads them.
    file_results: SafeFunctionResults,
    /// Finds the properties of the file that keep what a visitor sent while the link still reads them.
    file_properties: RequestDataProperties,
    /// Holds what the searches need while the link still reads the results of the functions. During that time a search
    /// keeps no result that can still change, because each function that returns the same value has to come to the
    /// waiting function itself.
    unfinished_results: UnfinishedResults,
    /// Says whether each parameter of a function counts as fixed, to find the functions that only pass their arguments
    /// on.
    has_fixed_parameters: bool,
    /// Keeps what the framework around the file does with a shown value once a check has asked.
    page_output: OnceCell<PageOutput>,
}

/// Lists the Security candidates of one file in the order of its operations.
pub fn list_security_candidates<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
    security_lists: &'link SecurityLists,
) -> Vec<FoundCandidate<'link>> {
    let mut security_reader = SecurityReader::new(file_typing, security_lists);

    // rule out most operations by their name and their arguments. no request reaches a migration or a seeder
    let mut found_candidates = Vec::new();
    for used_operation in used_operations {
        let query_texts = used_operation.list_query_texts(file_typing);
        let is_checked_operation = !query_texts.is_empty() || security_reader.is_checked_name(used_operation);
        let outer_roles = file_typing.find_outer_roles(used_operation.operation_fact.function);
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
            let operation_line = used_operation.operation_fact.line;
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

impl<'typing, 'link, 'read> SecurityReader<'typing, 'link, 'read> {
    /// Starts with no result.
    fn new(file_typing: &'typing FileTyping<'link, 'read>, security_lists: &'link SecurityLists) -> Self {
        let known_value_reader =
            KnownValueReader::new(file_typing.link_index, file_typing.linked_file, file_typing.file_facts);

        // keep the results of the widest check after those of the listed ones
        let check_count = security_lists.checks.len() + 1;
        Self {
            file_typing,
            security_lists,
            known_value_reader,
            check_results: (0..check_count).map(|_| CheckResults::default()).collect(),
            file_results: SafeFunctionResults::default(),
            file_properties: RequestDataProperties::default(),
            unfinished_results: UnfinishedResults::default(),
            has_fixed_parameters: false,
            page_output: OnceCell::new(),
        }
    }

    /// Says whether some check names the function, the method or the class of an operation.
    fn is_checked_name(&self, used_operation: &UsedOperation) -> bool {
        let used_name = match used_operation.operation_kind {
            OperationKind::Creation => used_operation.object_type.class.to_outside().unwrap_or(NO_FACT),
            _ => used_operation.operation_name,
        };
        let name_key = self.file_typing.link_index.name_key(used_name);
        self.security_lists.checked_names.contains(&name_key)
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
                self.is_unsafe_value(
                    *checked_value,
                    checked_argument.argument_rule.unsafe_value,
                    security_check,
                )
            })
        })
    }

    /// Says whether a value, or one of the values that the code chooses from, is one that a check counts.
    fn is_unsafe_value(
        &mut self,
        checked_value: FactId,
        unsafe_value: UnsafeValue,
        security_check: &SecurityCheck,
    ) -> bool {
        // take the value as it was before a call that only reads it, as in `log_export(path)`
        let earlier_value = self.find_value_before_calls(checked_value);
        let mut choice_values = self.file_typing.file_facts.list_choices(&earlier_value).iter();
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

            // look at the text of a statement, alone or as the first item of a list
            UnsafeValue::Statement => self
                .find_statement_text(checked_value)
                .is_some_and(|statement_text| self.can_change_value(statement_text, security_check)),
            UnsafeValue::QueryText => self.is_unsafe_text(checked_value, security_check),
            UnsafeValue::ListedQueryText => {
                self.is_array_value(checked_value) && self.is_unsafe_text(checked_value, security_check)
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
            UnsafeValue::BuiltPath => {
                !self.is_address(checked_value)
                    && self.can_change_path(checked_value, security_check)
                    && (self.has_changing_name(checked_value, security_check)
                        || self.holds_stored_value(checked_value, security_check))
            }

            // look at the host. an address that is joined to another one changes the host only if it is a whole address
            UnsafeValue::Host if self.is_joined_address(checked_value) => {
                self.has_stored_host(checked_value, security_check)
            }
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
            UnsafeValue::StoredHost => self.has_stored_host(checked_value, security_check),
        };

        // keep the result for the next statement
        let unsafe_values = &mut self.check_results[security_check.check_index].unsafe_values;
        unsafe_values.insert(result_key, is_unsafe_value);
        is_unsafe_value
    }
}
