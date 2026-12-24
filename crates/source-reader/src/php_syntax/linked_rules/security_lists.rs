//! Holds the lists of the PHP Security checks with the index of each name in lower case.

use super::{to_name_set, to_operation_list};
use crate::linked_checks::{CheckName, NameSet, OperationList, TypeOperations};
use crate::name_table::NameTable;
use crate::php_syntax::rule_files::{CallsRule, ChangingValuesRule, CheckedArgumentRule, SecurityRule, UnsafeValue};

/// Holds the Security checks with the index of each name.
#[derive(Debug)]
pub struct SecurityLists {
    /// Lists the calls whose result holds no text that a visitor can choose.
    pub safe_calls: ListedCalls,
    /// Lists the methods of a query whose result is safe.
    pub safe_query_methods: NameSet,
    /// Lists the methods that return a builder of conditions. Its calls write their arguments into the condition.
    pub condition_builders: NameSet,
    /// Lists the properties of a row that hold its key.
    pub safe_row_properties: NameSet,
    /// Lists the methods whose result can change only if one of their arguments can, no matter what the object is.
    pub pass_through_methods: NameSet,
    /// Lists the functions whose result can change only if one of their arguments can.
    pub pass_through_functions: NameSet,
    /// Lists the functions that bring back what an escape in their argument took out, for every check.
    pub decoding_functions: NameSet,
    /// Lists the calls that return what a closure or a named function returns for each element of a list.
    pub mapping_calls: NameSet,
    /// Lists the functions that return the keys of an array and none of its values.
    pub key_functions: NameSet,
    /// Lists the functions that put the application's address before a path and return a whole address as it is.
    pub address_functions: NameSet,
    /// Lists the checks.
    pub checks: Vec<SecurityCheck>,
    /// Lists every function, method and class that some check reads, to rule out most operations with one lookup.
    pub checked_names: NameSet,
}

/// Holds calls of functions and of methods.
#[derive(Debug)]
pub struct ListedCalls {
    /// Lists the functions.
    pub functions: NameSet,
    /// Lists the methods and the constructions.
    pub operations: OperationList,
}

/// Holds one check.
#[derive(Debug)]
pub struct SecurityCheck {
    /// Counts the checks before this one.
    pub check_index: usize,
    /// Names the check and its subject.
    pub check_name: CheckName,
    /// Lists the calls whose result is safe for this check alone.
    pub escaping_calls: ListedCalls,
    /// Lists the functions that undo such an escape and no other one.
    pub decoding_functions: NameSet,
    /// Lists the arguments that the check reads.
    pub checked_arguments: Vec<CheckedArgument>,
    /// Says whether the check reads the text of a query in the arguments of any other call.
    pub should_read_query_texts: bool,
    /// Lists the words in the name of a call that escapes a value.
    pub escaping_name_words: Vec<String>,
    /// Lists the words in the name of a property or a call that names a table.
    pub safe_name_words: Vec<String>,
}

/// Holds one argument of some calls and the value that is unsafe there.
#[derive(Debug)]
pub struct CheckedArgument {
    /// Lists the calls.
    pub calls: ListedCalls,
    /// Lists the methods of any query.
    pub query_methods: NameSet,
    /// Lists the methods of a query for rows of an entity.
    pub entity_query_methods: NameSet,
    /// Counts the arguments before the checked one, if that one has no label.
    pub argument_index: usize,
    /// Lists the labels that name the argument.
    pub labels: Vec<String>,
    /// Says which value counts.
    pub unsafe_value: UnsafeValue,
    /// Names the option whose value counts alone.
    pub option_name: Option<String>,
    /// Names the option that makes a call safe.
    pub safe_option: Option<String>,
    /// Names the option that holds the content type of a response.
    pub type_option: Option<String>,
}

impl SecurityLists {
    /// Gives every name of the two Security rule files its index.
    pub(super) fn new(
        security_rule: &SecurityRule,
        changing_values_rule: &ChangingValuesRule,
        name_table: &mut NameTable,
    ) -> Self {
        let mut security_checks = Vec::new();
        let mut checked_names = NameSet::default();
        for (check_index, check_rule) in security_rule.checks.iter().enumerate() {
            // collect the names of the calls that the check reads
            for argument_rule in &check_rule.checked_arguments {
                checked_names.extend(to_name_set(name_table, &list_call_names(argument_rule)));
            }

            // give the names of the check their indexes
            let argument_rules = check_rule.checked_arguments.iter();
            security_checks.push(SecurityCheck {
                check_index,
                check_name: CheckName::new(&check_rule.check_name, &check_rule.subject),
                escaping_calls: ListedCalls::new(&check_rule.escaping_calls, name_table),
                decoding_functions: to_name_set(name_table, &check_rule.decoding_functions),
                checked_arguments: argument_rules
                    .map(|argument_rule| CheckedArgument::new(argument_rule, name_table))
                    .collect(),
                should_read_query_texts: check_rule.should_read_query_texts,
                escaping_name_words: check_rule.escaping_name_words.clone(),
                safe_name_words: check_rule.safe_name_words.clone(),
            });
        }
        Self {
            safe_calls: ListedCalls::new(&changing_values_rule.safe_calls, name_table),
            safe_query_methods: to_name_set(name_table, &changing_values_rule.safe_query_methods),
            condition_builders: to_name_set(name_table, &changing_values_rule.condition_builders),
            safe_row_properties: to_name_set(name_table, &changing_values_rule.safe_row_properties),
            pass_through_methods: to_name_set(name_table, &changing_values_rule.pass_through_methods),
            pass_through_functions: to_name_set(name_table, &changing_values_rule.pass_through_functions),
            decoding_functions: to_name_set(name_table, &changing_values_rule.decoding_functions),
            mapping_calls: to_name_set(name_table, &changing_values_rule.mapping_calls),
            key_functions: to_name_set(name_table, &changing_values_rule.key_functions),
            address_functions: to_name_set(name_table, &changing_values_rule.address_functions),
            checks: security_checks,
            checked_names,
        }
    }
}

impl ListedCalls {
    /// Gives the names of the calls their indexes.
    fn new(calls_rule: &CallsRule, name_table: &mut NameTable) -> Self {
        Self::from_lists(&calls_rule.functions, &calls_rule.operations, name_table)
    }

    /// Gives the names of some functions and of some methods their indexes.
    fn from_lists(function_names: &[String], type_operations: &[TypeOperations], name_table: &mut NameTable) -> Self {
        Self {
            functions: to_name_set(name_table, function_names),
            operations: to_operation_list(name_table, type_operations),
        }
    }
}

impl CheckedArgument {
    /// Gives the names of an argument's calls their indexes.
    fn new(argument_rule: &CheckedArgumentRule, name_table: &mut NameTable) -> Self {
        Self {
            calls: ListedCalls::from_lists(&argument_rule.functions, &argument_rule.operations, name_table),
            query_methods: to_name_set(name_table, &argument_rule.query_methods),
            entity_query_methods: to_name_set(name_table, &argument_rule.entity_query_methods),
            argument_index: argument_rule.argument_index,
            labels: argument_rule.labels.clone(),
            unsafe_value: argument_rule.unsafe_value,
            option_name: argument_rule.option_name.clone(),
            safe_option: argument_rule.safe_option.clone(),
            type_option: argument_rule.type_option.clone(),
        }
    }
}

/// Lists the functions, the methods and the constructed classes of an argument's calls.
fn list_call_names(argument_rule: &CheckedArgumentRule) -> Vec<String> {
    let type_operations = argument_rule.operations.iter();
    let operation_names = type_operations.flat_map(|listed_type| {
        let class_name = listed_type.is_constructed.then_some(&listed_type.type_name);
        listed_type.operations.iter().chain(class_name)
    });

    // take the methods of a query, which have no type
    let method_names = argument_rule
        .query_methods
        .iter()
        .chain(&argument_rule.entity_query_methods);

    // list the functions first
    argument_rule
        .functions
        .iter()
        .chain(operation_names)
        .chain(method_names)
        .cloned()
        .collect()
}
