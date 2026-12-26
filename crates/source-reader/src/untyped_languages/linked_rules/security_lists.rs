//! Holds the lists of the Security checks with the key of each name.

use super::ListedNames;
use crate::linked_checks::{CheckName, NameSet, OperationList};
use crate::untyped_languages::rule_files::{
    CallsRule, ChangingValuesRule, CheckedArgumentRule, SecurityCheckRule, SecurityRule,
};

/// Holds the Security checks with the index of each name.
#[derive(Clone, Debug)]
pub struct SecurityLists {
    /// Lists the calls whose result holds no text that a visitor can choose.
    pub safe_calls: ListedCalls,
    /// Lists the methods that return a builder of conditions. Its calls write their arguments into the condition.
    pub condition_builders: NameSet,
    /// Lists the properties of a row that hold its key.
    pub safe_row_properties: NameSet,
    /// Lists the ends of the names of a row's other keys.
    pub row_key_ends: Vec<String>,
    /// Lists the methods of a query that return the columns which their arguments name.
    pub column_methods: NameSet,
    /// Lists the methods whose closure gets the number of each element after the element.
    pub numbering_methods: NameSet,
    /// Lists the methods whose closure gets a number alone.
    pub counting_methods: NameSet,
    /// Lists the methods whose result can change only if one of their arguments can, no matter what the object is.
    pub pass_through_methods: NameSet,
    /// Lists the methods of a class whose result can change only if one of their arguments can.
    pub pass_through_class_methods: NameSet,
    /// Lists the classes whose names have only capital letters.
    pub capital_class_names: NameSet,
    /// Lists the methods of a class that return the text of a file. It can change only if the request names the file.
    pub file_text_methods: NameSet,
    /// Lists the functions whose result can change only if one of their arguments can.
    pub pass_through_functions: NameSet,
    /// Lists the functions that bring back what an escape in their argument took out, for every check.
    pub decoding_functions: NameSet,
    /// Lists the methods that do the same.
    pub decoding_methods: NameSet,
    /// Lists the calls that return what a closure or a named function returns for each element of a list.
    pub mapping_calls: NameSet,
    /// Lists the functions that return the keys of an array and none of its values.
    pub key_functions: NameSet,
    /// Lists the methods that return items of a list or a hash. The first argument only says which ones.
    pub item_methods: NameSet,
    /// Lists the methods that return the items of their object or some of them, and those that take a text apart.
    pub list_methods: NameSet,
    /// Lists the methods that add names to the folder before them. A list puts their argument between its items.
    pub path_joining_methods: NameSet,
    /// Lists the methods that return a text, no matter what the object is.
    pub text_methods: NameSet,
    /// Lists the functions that put the application's address before a path and return a whole address as it is.
    pub address_functions: NameSet,
    /// Lists the checks.
    pub checks: Vec<SecurityCheck>,
    /// Takes the escapes of every check. A value that can change for this check can change for every check, so one
    /// search rules it out.
    pub widest_check: SecurityCheck,
    /// Lists every function, method and class that some check reads, to rule out most operations with one lookup.
    pub checked_names: NameSet,
}

/// Holds calls of functions and of methods.
#[derive(Clone, Debug)]
pub struct ListedCalls {
    /// Lists the functions.
    pub functions: NameSet,
    /// Lists the methods that count on any object.
    pub methods: NameSet,
    /// Lists the methods of a type and the constructions.
    pub operations: OperationList,
    /// Lists the types of which every method counts.
    pub types: NameSet,
    /// Lists the starts of the names of functions.
    pub function_starts: Vec<String>,
    /// Lists the ends of the names of functions that a framework builds.
    pub function_ends: Vec<String>,
}

/// Holds one check.
#[derive(Clone, Debug)]
pub struct SecurityCheck {
    /// Counts the checks before this one.
    pub check_index: usize,
    /// Names the check and its subject.
    pub check_name: CheckName,
    /// Lists the calls whose result is safe for this check alone.
    pub escaping_calls: ListedCalls,
    /// Lists the calls that have the name of such an escape and escape a value for something else.
    pub other_escaping_calls: ListedCalls,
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

/// Holds one argument of some calls, or their object, and the value that is unsafe there.
#[derive(Clone, Debug)]
pub struct CheckedArgument {
    /// Lists the calls.
    pub calls: ListedCalls,
    /// Lists the methods of any query.
    pub query_methods: NameSet,
    /// Lists the methods of a query for rows of an entity.
    pub entity_query_methods: NameSet,
    /// Counts the arguments before the checked one. Holds the largest number if the rule gives no count, because no
    /// call has as many arguments.
    pub argument_index: usize,
    /// Holds the rule, which says how the check reads the argument.
    pub argument_rule: CheckedArgumentRule,
}

impl SecurityLists {
    /// Gives every name of the two Security rule files its index.
    pub(super) fn new(
        security_rule: &SecurityRule,
        changing_values_rule: &ChangingValuesRule,
        listed_names: &mut ListedNames<'_>,
    ) -> Self {
        let mut security_checks = Vec::new();
        let mut checked_names = NameSet::default();
        for (check_index, check_rule) in security_rule.checks.iter().enumerate() {
            // collect the names of the calls that the check reads
            for argument_rule in &check_rule.checked_arguments {
                checked_names.extend(listed_names.intern_name_set(&list_call_names(argument_rule)));
            }
            security_checks.push(SecurityCheck::new(check_index, check_rule, listed_names));
        }

        // join the checks after the last one
        let widest_check = SecurityCheck::new(
            security_rule.checks.len(),
            &join_check_rules(&security_rule.checks),
            listed_names,
        );
        Self {
            safe_calls: ListedCalls::new(&changing_values_rule.safe_calls, listed_names),
            condition_builders: listed_names.intern_name_set(&changing_values_rule.condition_builders),
            safe_row_properties: listed_names.intern_name_set(&changing_values_rule.safe_row_properties),
            row_key_ends: changing_values_rule.row_key_ends.clone(),
            column_methods: listed_names.intern_name_set(&changing_values_rule.column_methods),
            numbering_methods: listed_names.intern_name_set(&changing_values_rule.numbering_methods),
            counting_methods: listed_names.intern_name_set(&changing_values_rule.counting_methods),
            pass_through_methods: listed_names.intern_name_set(&changing_values_rule.pass_through_methods),
            pass_through_class_methods: listed_names.intern_name_set(&changing_values_rule.pass_through_class_methods),
            capital_class_names: listed_names.intern_name_set(&changing_values_rule.capital_class_names),
            file_text_methods: listed_names.intern_name_set(&changing_values_rule.file_text_methods),
            pass_through_functions: listed_names.intern_name_set(&changing_values_rule.pass_through_functions),
            decoding_functions: listed_names.intern_name_set(&changing_values_rule.decoding_functions),
            decoding_methods: listed_names.intern_name_set(&changing_values_rule.decoding_methods),
            mapping_calls: listed_names.intern_name_set(&changing_values_rule.mapping_calls),
            key_functions: listed_names.intern_name_set(&changing_values_rule.key_functions),
            item_methods: listed_names.intern_name_set(&changing_values_rule.item_methods),
            list_methods: listed_names.intern_name_set(&changing_values_rule.list_methods),
            path_joining_methods: listed_names.intern_name_set(&changing_values_rule.path_joining_methods),
            text_methods: listed_names.intern_name_set(&changing_values_rule.text_methods),
            address_functions: listed_names.intern_name_set(&changing_values_rule.address_functions),
            checks: security_checks,
            widest_check,
            checked_names,
        }
    }
}

impl SecurityCheck {
    /// Gives the names of a check their indexes.
    fn new(check_index: usize, check_rule: &SecurityCheckRule, listed_names: &mut ListedNames<'_>) -> Self {
        let argument_rules = check_rule.checked_arguments.iter();
        Self {
            check_index,
            check_name: CheckName::new(&check_rule.check_name, &check_rule.subject),
            escaping_calls: ListedCalls::new(&check_rule.escaping_calls, listed_names),
            other_escaping_calls: ListedCalls::new(&check_rule.other_escaping_calls, listed_names),
            decoding_functions: listed_names.intern_name_set(&check_rule.decoding_functions),
            checked_arguments: argument_rules
                .map(|argument_rule| CheckedArgument::new(argument_rule, listed_names))
                .collect(),
            should_read_query_texts: check_rule.should_read_query_texts,
            escaping_name_words: check_rule.escaping_name_words.clone(),
            safe_name_words: check_rule.safe_name_words.clone(),
        }
    }
}

/// Returns a check with the escapes and the calls of every check. It leaves out the calls that a check lists as no
/// escape, because another check can count them as one.
fn join_check_rules(check_rules: &[SecurityCheckRule]) -> SecurityCheckRule {
    let mut joined_rule = SecurityCheckRule::default();
    for check_rule in check_rules {
        let (joined_calls, escaping_calls) = (&mut joined_rule.escaping_calls, &check_rule.escaping_calls);
        for (joined_names, check_names) in [
            (&mut joined_calls.functions, &escaping_calls.functions),
            (&mut joined_calls.methods, &escaping_calls.methods),
            (&mut joined_calls.types, &escaping_calls.types),
            (&mut joined_calls.function_starts, &escaping_calls.function_starts),
            (&mut joined_calls.function_ends, &escaping_calls.function_ends),
            (&mut joined_rule.escaping_name_words, &check_rule.escaping_name_words),
            (&mut joined_rule.safe_name_words, &check_rule.safe_name_words),
        ] {
            joined_names.extend_from_slice(check_names);
        }

        // add the operations and the arguments
        let joined_arguments = &mut joined_rule.checked_arguments;
        joined_arguments.extend_from_slice(&check_rule.checked_arguments);
        joined_calls.operations.extend_from_slice(&escaping_calls.operations);
    }
    joined_rule
}

impl ListedCalls {
    /// Gives the names of the calls their indexes.
    fn new(calls_rule: &CallsRule, listed_names: &mut ListedNames<'_>) -> Self {
        Self {
            functions: listed_names.intern_name_set(&calls_rule.functions),
            methods: listed_names.intern_name_set(&calls_rule.methods),
            operations: listed_names.intern_operation_list(&calls_rule.operations),
            types: listed_names.intern_name_set(&calls_rule.types),
            function_starts: calls_rule.function_starts.clone(),
            function_ends: calls_rule.function_ends.clone(),
        }
    }
}

impl CheckedArgument {
    /// Gives the names of an argument's calls their indexes.
    fn new(argument_rule: &CheckedArgumentRule, listed_names: &mut ListedNames<'_>) -> Self {
        let checked_calls = CallsRule {
            functions: argument_rule.functions.clone(),
            methods: argument_rule.methods.clone(),
            operations: argument_rule.operations.clone(),
            ..CallsRule::default()
        };
        Self {
            calls: ListedCalls::new(&checked_calls, listed_names),
            query_methods: listed_names.intern_name_set(&argument_rule.query_methods),
            entity_query_methods: listed_names.intern_name_set(&argument_rule.entity_query_methods),
            argument_index: argument_rule.argument_index.unwrap_or(usize::MAX),
            argument_rule: argument_rule.clone(),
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

    // take the methods that have no type
    let method_names = argument_rule
        .methods
        .iter()
        .chain(&argument_rule.query_methods)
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
