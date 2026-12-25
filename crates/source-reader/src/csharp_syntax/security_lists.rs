//! Holds the lists of the C# Security checks with the index of each name.

use crate::csharp_syntax::namespace_members::NamespaceMembers;
use crate::csharp_syntax::security_rule::{
    CSharpSecurityRule, CheckedArgumentRule, KnownValueRule, PassedValueRule, RequestDataRule, SecurityCheckRule,
    UnsafeValue,
};
use crate::linked_checks::{CheckName, NameSet, OperationList};
use crate::name_table::NameTable;
use crate::typed_languages::facts::{OperationFact, OperationKind};
use crate::typed_languages::linked_rules::{ListedNames, to_name_set};

/// Holds the C# Security checks with the index of each name.
#[derive(Debug)]
pub struct CSharpSecurityLists {
    /// Says which values cannot change.
    pub known_values: KnownValueLists,
    /// Holds the types whose values hold the rows of a database.
    pub loaded_types: NameSet,
    /// Says how one value becomes a part of another.
    pub passed_values: PassedValueLists,
    /// Says where the data of a visitor starts.
    pub request_data: RequestDataLists,
    /// Lists the checks.
    pub checks: Vec<SecurityCheckLists>,
    /// Holds the name of every call and every member that some check reads.
    checked_names: NameSet,
}

/// Says which values cannot change, or not in a way that a visitor can shape.
#[derive(Debug)]
pub struct KnownValueLists {
    /// Holds the types whose values hold no free text.
    pub safe_types: NameSet,
    /// Holds the types whose values make a text together, as the bytes of a list do.
    pub text_element_types: NameSet,
    /// Holds the types whose values hold settings or say something about the server.
    pub trusted_types: NameSet,
    /// Lists the words in the name of any other type that holds settings.
    pub trusted_type_words: Vec<String>,
    /// Holds the members that are numbers, or an address made of numbers.
    pub safe_members: NameSet,
    /// Holds the members that are the key of a row.
    pub key_members: NameSet,
    /// Holds the calls on any value that return a number, a type or true or false.
    pub safe_calls: NameSet,
    /// Holds the operations that return no free text.
    pub safe_operations: OperationList,
}

/// Says how one value becomes a part of another.
#[derive(Debug)]
pub struct PassedValueLists {
    /// Holds the types whose new values are made of their arguments.
    pub passing_types: NameSet,
    /// Holds the types whose new values any call can write into.
    pub filled_types: NameSet,
    /// Holds the calls that put their arguments into the list or the text that they are on.
    pub fill_operations: NameSet,
    /// Holds the calls on a text that return the text, a changed copy or a part of it.
    pub text_operations: NameSet,
    /// Holds the calls on a list that return what their lambda returns for each element.
    pub map_operations: NameSet,
    /// Holds the calls on a list that return the element that their first argument picks.
    pub lookup_operations: NameSet,
    /// Holds the operations that join their arguments in their order.
    pub joining_operations: OperationList,
    /// Holds the operations that join the arguments after the first one.
    pub separator_operations: OperationList,
    /// Holds the operations that join the parts of a path with a slash between them.
    pub path_operations: OperationList,
    /// Holds the calls on a web address that return an address with the same host.
    pub address_operations: NameSet,
    /// Holds the types that hold a web address.
    pub address_types: NameSet,
    /// Holds the members of a value that are a web address made of the other members of the value.
    pub address_builders: OperationList,
    /// Holds the members that hold the host of an address.
    pub host_members: NameSet,
    /// Lists the words in the name of a call that takes back what an escape inside it did.
    pub decoding_words: Vec<String>,
}

/// Says where the data of a visitor starts.
#[derive(Debug)]
pub struct RequestDataLists {
    /// Holds the types whose values hold what a visitor sent.
    pub request_types: NameSet,
    /// Holds the members that hold what a visitor sent if nothing tells their type.
    pub request_members: NameSet,
    /// Holds the calls that return what a visitor sent, or that write it into an argument, if nothing tells their type.
    pub request_calls: NameSet,
    /// Holds the static members that say something about the visitor at hand.
    pub visitor_members: OperationList,
    /// Holds the members that a class can inherit from an unknown type. None of them names a type.
    pub inherited_members: NameSet,
    /// Holds the types whose subclasses get the arguments of their public methods from a request.
    pub handler_types: NameSet,
    /// Holds the attributes of a class or of a method that gets its arguments from a request.
    pub handler_attributes: NamespaceMembers,
    /// Holds the types that only a method that serves requests takes as a parameter.
    pub handler_parameter_types: NameSet,
    /// Holds the types whose subclasses are pages.
    pub page_types: NameSet,
    /// Lists how the names of a page's methods start that get their arguments from a request.
    pub page_handler_starts: Vec<String>,
    /// Holds the calls that give a function its arguments from a request.
    pub route_operations: NameSet,
    /// Holds the attributes of a property that a request fills.
    pub bound_attributes: NamespaceMembers,
    /// Holds the members of a control that a visitor fills.
    pub input_members: OperationList,
    /// Holds the types of a handler's parameters that hold no data of a visitor.
    pub service_types: NameSet,
}

/// Holds one Security check.
#[derive(Debug)]
pub struct SecurityCheckLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the index of the check in the rule file.
    pub check_index: usize,
    /// Trusts a text that a service of the app gives.
    pub should_trust_services: bool,
    /// Lists the words in the name of a call that makes its result safe.
    pub safe_call_words: Vec<String>,
    /// Lists the words that start a word in the name of a value that is safe.
    pub safe_name_words: Vec<String>,
    /// Lists the words in the name of any other call that runs the text of a query.
    pub query_text_words: Vec<String>,
    /// Holds the calls that make a parameter of each value inside the text of a query.
    pub parameter_operations: NameSet,
    /// Holds the types whose values are safe.
    pub safe_types: NameSet,
    /// Holds the operations whose result is safe.
    pub safe_operations: OperationList,
    /// Holds the calls and the members with a value from outside the app.
    pub changing_operations: OperationList,
    /// Holds the operations that a safe word names and that escape a text for something else.
    pub other_escapes: OperationList,
    /// Holds the members that no safe operation makes safe.
    pub unsafe_members: OperationList,
    /// Holds the operations that return signs. A call that gets them takes them out of a text.
    pub removed_signs: OperationList,
    /// Lists the operations that the check reads.
    pub checked_arguments: Vec<CheckedArgumentLists>,
}

/// Holds operations with the indexes of the arguments that a check reads.
#[derive(Debug)]
pub struct CheckedArgumentLists {
    /// Lists the indexes of the arguments.
    pub argument_indexes: Vec<usize>,
    /// Checks the value that a call is on too.
    pub should_check_receiver: bool,
    /// Holds the members that name the type of a content. An operation with this list counts only for HTML.
    pub type_members: NameSet,
    /// Counts only a call with one argument.
    pub has_one_argument: bool,
    /// Says which value of an argument counts.
    pub unsafe_value: UnsafeValue,
    /// Marks operations that take other values than a text too.
    pub can_take_other_values: bool,
    /// Holds the operations by their types.
    pub operations: OperationList,
    /// Holds the extension methods by their namespaces.
    pub extensions: NamespaceMembers,
    /// Holds the members whose new value counts.
    pub written_members: OperationList,
    /// Holds the calls and the members that count on a value of any type that no rule lists and no file declares.
    pub members_of_unknown_types: NameSet,
    /// Holds the names of the values that do not count.
    pub safe_value_names: NameSet,
}

impl CSharpSecurityLists {
    /// Gives every name of the Security checks its index.
    pub fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, security_rule: &CSharpSecurityRule) -> Self {
        let mut security_checks = Vec::new();
        let mut checked_names = NameSet::default();
        for (check_index, check_rule) in security_rule.checks.iter().enumerate() {
            security_checks.push(SecurityCheckLists::new(
                listed_names,
                name_table,
                check_rule,
                check_index,
            ));
            for argument_rule in &check_rule.checked_arguments {
                checked_names.extend(to_name_set(name_table, &list_checked_names(argument_rule)));
            }
        }
        Self {
            known_values: KnownValueLists::new(listed_names, name_table, &security_rule.known_values),
            loaded_types: listed_names.add_names(name_table, &security_rule.loaded_data.types),
            passed_values: PassedValueLists::new(listed_names, name_table, &security_rule.passed_values),
            request_data: RequestDataLists::new(listed_names, name_table, &security_rule.request_data),
            checks: security_checks,
            checked_names,
        }
    }

    /// Says whether some check can read an operation. The name of a call or a member rules most operations out, and any
    /// type that the code creates can be a listed one.
    pub fn can_check_operation(&self, operation_fact: &OperationFact) -> bool {
        operation_fact.kind == OperationKind::Construct || self.checked_names.contains(&operation_fact.name)
    }
}

/// Lists the names of the calls and the members that a check reads.
fn list_checked_names(argument_rule: &CheckedArgumentRule) -> Vec<String> {
    let typed_operations = argument_rule.operations.iter().chain(&argument_rule.written_members);
    let typed_names = typed_operations.flat_map(|type_operations| &type_operations.operations);
    let listed_extensions = argument_rule.extensions.iter();
    let extension_names = listed_extensions.flat_map(|listed_extension| &listed_extension.operations);

    // add the members that count on a value of an unknown type
    let checked_names = typed_names
        .chain(extension_names)
        .chain(&argument_rule.members_of_unknown_types);
    checked_names.cloned().collect()
}

impl KnownValueLists {
    /// Gives the names of the fixed values their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, known_value_rule: &KnownValueRule) -> Self {
        Self {
            safe_types: listed_names.add_names(name_table, &known_value_rule.safe_types),
            text_element_types: listed_names.add_names(name_table, &known_value_rule.text_element_types),
            trusted_types: listed_names.add_names(name_table, &known_value_rule.trusted_types),
            trusted_type_words: known_value_rule.trusted_type_words.clone(),
            safe_members: to_name_set(name_table, &known_value_rule.safe_members),
            key_members: to_name_set(name_table, &known_value_rule.key_members),
            safe_calls: to_name_set(name_table, &known_value_rule.safe_calls),
            safe_operations: OperationList::new(listed_names, name_table, &known_value_rule.safe_operations),
        }
    }
}

impl PassedValueLists {
    /// Gives the names of the operations that pass a value on their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, passed_rule: &PassedValueRule) -> Self {
        Self {
            passing_types: listed_names.add_names(name_table, &passed_rule.passing_types),
            filled_types: listed_names.add_names(name_table, &passed_rule.filled_types),
            fill_operations: to_name_set(name_table, &passed_rule.fill_operations),
            text_operations: to_name_set(name_table, &passed_rule.text_operations),
            map_operations: to_name_set(name_table, &passed_rule.map_operations),
            lookup_operations: to_name_set(name_table, &passed_rule.lookup_operations),
            joining_operations: OperationList::new(listed_names, name_table, &passed_rule.joining_operations),
            separator_operations: OperationList::new(listed_names, name_table, &passed_rule.separator_operations),
            path_operations: OperationList::new(listed_names, name_table, &passed_rule.path_operations),
            address_operations: to_name_set(name_table, &passed_rule.address_operations),
            address_types: listed_names.add_names(name_table, &passed_rule.address_types),
            address_builders: OperationList::new(listed_names, name_table, &passed_rule.address_builders),
            host_members: to_name_set(name_table, &passed_rule.host_members),
            decoding_words: passed_rule.decoding_words.clone(),
        }
    }
}

impl RequestDataLists {
    /// Gives the names that show the data of a visitor their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, request_rule: &RequestDataRule) -> Self {
        Self {
            request_types: listed_names.add_names(name_table, &request_rule.types),
            request_members: to_name_set(name_table, &request_rule.request_members),
            request_calls: to_name_set(name_table, &request_rule.request_calls),
            visitor_members: OperationList::new(listed_names, name_table, &request_rule.visitor_members),
            inherited_members: to_name_set(name_table, &request_rule.inherited_members),
            handler_types: listed_names.add_names(name_table, &request_rule.handler_types),
            handler_attributes: NamespaceMembers::of_attributes(
                listed_names,
                name_table,
                &request_rule.handler_attributes,
            ),
            handler_parameter_types: listed_names.add_names(name_table, &request_rule.handler_parameter_types),
            page_types: listed_names.add_names(name_table, &request_rule.page_types),
            page_handler_starts: request_rule.page_handler_starts.clone(),
            route_operations: to_name_set(name_table, &request_rule.route_operations),
            bound_attributes: NamespaceMembers::of_attributes(listed_names, name_table, &request_rule.bound_attributes),
            input_members: OperationList::new(listed_names, name_table, &request_rule.input_members),
            service_types: listed_names.add_names(name_table, &request_rule.service_types),
        }
    }
}

impl SecurityCheckLists {
    /// Gives the names of one check their indexes.
    fn new(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        check_rule: &SecurityCheckRule,
        check_index: usize,
    ) -> Self {
        let mut checked_arguments = Vec::new();
        for argument_rule in &check_rule.checked_arguments {
            checked_arguments.push(CheckedArgumentLists::new(listed_names, name_table, argument_rule));
        }
        Self {
            check_name: CheckName::new(&check_rule.check_name, &check_rule.subject),
            check_index,
            should_trust_services: check_rule.should_trust_services,
            safe_call_words: check_rule.safe_call_words.clone(),
            safe_name_words: check_rule.safe_name_words.clone(),
            query_text_words: check_rule.query_text_words.clone(),
            parameter_operations: to_name_set(name_table, &check_rule.parameter_operations),
            safe_types: listed_names.add_names(name_table, &check_rule.safe_types),
            safe_operations: OperationList::new(listed_names, name_table, &check_rule.safe_operations),
            changing_operations: OperationList::new(listed_names, name_table, &check_rule.changing_operations),
            other_escapes: OperationList::new(listed_names, name_table, &check_rule.other_escapes),
            unsafe_members: OperationList::new(listed_names, name_table, &check_rule.unsafe_members),
            removed_signs: OperationList::new(listed_names, name_table, &check_rule.removed_signs),
            checked_arguments,
        }
    }
}

impl CheckedArgumentLists {
    /// Gives the names of the operations with a checked argument their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, argument_rule: &CheckedArgumentRule) -> Self {
        Self {
            argument_indexes: argument_rule.argument_indexes.clone(),
            should_check_receiver: argument_rule.should_check_receiver,
            type_members: to_name_set(name_table, &argument_rule.type_members),
            has_one_argument: argument_rule.has_one_argument,
            unsafe_value: argument_rule.unsafe_value,
            can_take_other_values: argument_rule.can_take_other_values,
            operations: OperationList::new(listed_names, name_table, &argument_rule.operations),
            extensions: NamespaceMembers::of_extensions(listed_names, name_table, &argument_rule.extensions),
            written_members: OperationList::new(listed_names, name_table, &argument_rule.written_members),
            members_of_unknown_types: to_name_set(name_table, &argument_rule.members_of_unknown_types),
            safe_value_names: to_name_set(name_table, &argument_rule.safe_value_names),
        }
    }
}
