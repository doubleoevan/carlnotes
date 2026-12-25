//! Holds the C# Security checks as their rule file writes them. `security_lists` gives each name its index.

use serde::Deserialize;

use crate::csharp_syntax::namespace_members::ExtensionOperations;
use crate::linked_checks::TypeOperations;

/// Holds the C# Security checks with what decides whether a value can change.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CSharpSecurityRule {
    /// Says which values cannot change, or not in a way that a visitor can shape.
    pub known_values: KnownValueRule,
    /// Says which values come from outside the code.
    pub loaded_data: LoadedDataRule,
    /// Says how one value becomes a part of another.
    pub passed_values: PassedValueRule,
    /// Says where the data of a visitor starts.
    pub request_data: RequestDataRule,
    /// Lists the checks.
    pub checks: Vec<SecurityCheckRule>,
}

/// Says which values cannot change, or not in a way that a visitor can shape.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KnownValueRule {
    /// Lists the types whose values hold no free text, such as a number, a date and a key.
    pub safe_types: Vec<String>,
    /// Lists the types whose values make a text together, as the bytes of a list do.
    pub text_element_types: Vec<String>,
    /// Lists the types whose values hold settings or say something about the server.
    pub trusted_types: Vec<String>,
    /// Lists the words in the name of any other type that holds settings.
    pub trusted_type_words: Vec<String>,
    /// Lists the members that are numbers, or an address made of numbers.
    pub safe_members: Vec<String>,
    /// Lists the members that are the key of a row.
    pub key_members: Vec<String>,
    /// Lists the calls on any value that return a number, a type or true or false.
    pub safe_calls: Vec<String>,
    /// Lists the operations that return no free text.
    pub safe_operations: Vec<TypeOperations>,
}

/// Says which values come from outside the code.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadedDataRule {
    /// Lists the types whose values hold the rows of a database.
    pub types: Vec<String>,
}

/// Says how one value becomes a part of another.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PassedValueRule {
    /// Lists the types whose new values are made of their arguments.
    pub passing_types: Vec<String>,
    /// Lists the types whose new values any call can write into.
    pub filled_types: Vec<String>,
    /// Lists the calls that put their arguments into the list or the text that they are on.
    pub fill_operations: Vec<String>,
    /// Lists the calls on a text that return the text, a changed copy or a part of it.
    pub text_operations: Vec<String>,
    /// Lists the calls on a list that return what their lambda returns for each element.
    pub map_operations: Vec<String>,
    /// Lists the calls on a list that return the element that their first argument picks.
    pub lookup_operations: Vec<String>,
    /// Lists the operations that join their arguments in their order.
    pub joining_operations: Vec<TypeOperations>,
    /// Lists the operations that join the arguments after the first one.
    pub separator_operations: Vec<TypeOperations>,
    /// Lists the operations that join the parts of a path with a slash between them.
    pub path_operations: Vec<TypeOperations>,
    /// Lists the calls on a web address that return an address with the same host.
    pub address_operations: Vec<String>,
    /// Lists the types that hold a web address. Any call on an address that returns one of them keeps the host.
    pub address_types: Vec<String>,
    /// Lists the members of a value that are a web address made of the other members of the value.
    pub address_builders: Vec<TypeOperations>,
    /// Lists the members that hold the host of an address.
    pub host_members: Vec<String>,
    /// Lists the words in the name of a call that takes back what an escape inside it did.
    pub decoding_words: Vec<String>,
}

/// Says where the data of a visitor starts.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestDataRule {
    /// Lists the types whose values hold what a visitor sent.
    pub types: Vec<String>,
    /// Lists the members that hold what a visitor sent if nothing tells their type.
    pub request_members: Vec<String>,
    /// Lists the calls that return what a visitor sent, or that write it into an argument, if nothing tells their type.
    pub request_calls: Vec<String>,
    /// Lists the static members that say something about the visitor at hand.
    pub visitor_members: Vec<TypeOperations>,
    /// Lists the members that a class can inherit from an unknown type. None of them names a type.
    pub inherited_members: Vec<String>,
    /// Lists the types whose subclasses get the arguments of their public methods from a request.
    pub handler_types: Vec<String>,
    /// Lists the attributes of a class or of a method that gets its arguments from a request.
    pub handler_attributes: Vec<String>,
    /// Lists the types that only a method that serves requests takes as a parameter.
    pub handler_parameter_types: Vec<String>,
    /// Lists the types whose subclasses are pages.
    pub page_types: Vec<String>,
    /// Lists how the names of a page's methods start that get their arguments from a request.
    pub page_handler_starts: Vec<String>,
    /// Lists the calls that give a function its arguments from a request.
    pub route_operations: Vec<String>,
    /// Lists the attributes of a property that a request fills.
    pub bound_attributes: Vec<String>,
    /// Lists the members of a control that a visitor fills.
    pub input_members: Vec<TypeOperations>,
    /// Lists the types of a handler's parameters that hold no data of a visitor.
    pub service_types: Vec<String>,
}

/// Holds one Security check.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SecurityCheckRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject of the check's candidates.
    pub subject: String,
    /// Trusts a text that a service of the app gives, such as the folder of its files.
    #[serde(default)]
    pub should_trust_services: bool,
    /// Lists the words in the name of a call that makes its result safe.
    #[serde(default)]
    pub safe_call_words: Vec<String>,
    /// Lists the words that start a word in the name of a value that is safe.
    #[serde(default)]
    pub safe_name_words: Vec<String>,
    /// Lists the words in the name of any other call that runs the text of a query.
    #[serde(default)]
    pub query_text_words: Vec<String>,
    /// Lists the calls that make a parameter of each value inside the text of a query.
    #[serde(default)]
    pub parameter_operations: Vec<String>,
    /// Lists the types whose values are safe.
    #[serde(default)]
    pub safe_types: Vec<String>,
    /// Lists the operations whose result is safe.
    #[serde(default)]
    pub safe_operations: Vec<TypeOperations>,
    /// Lists the calls and the members with a value from outside the app, such as the names in an archive.
    #[serde(default)]
    pub changing_operations: Vec<TypeOperations>,
    /// Lists the operations that a safe word names and that escape a text for something else.
    #[serde(default)]
    pub other_escapes: Vec<TypeOperations>,
    /// Lists the members that no safe operation makes safe, such as the name that a visitor gives a file.
    #[serde(default)]
    pub unsafe_members: Vec<TypeOperations>,
    /// Lists the operations that return signs. A call that gets them takes them out of a text.
    #[serde(default)]
    pub removed_signs: Vec<TypeOperations>,
    /// Lists the operations that the check reads.
    pub checked_arguments: Vec<CheckedArgumentRule>,
}

/// Names operations with the indexes of the arguments that a check reads.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckedArgumentRule {
    /// Lists the indexes of the arguments, counted from zero.
    #[serde(default)]
    pub argument_indexes: Vec<usize>,
    /// Checks the value that a call is on too, as in `url.GetStringAsync()`.
    #[serde(default)]
    pub should_check_receiver: bool,
    /// Lists the members that name the type of a content. With this list, an operation counts only if the code names
    /// HTML in one of them or in an argument.
    #[serde(default)]
    pub type_members: Vec<String>,
    /// Counts only a call with one argument. With more arguments the operation does something else.
    #[serde(default)]
    pub has_one_argument: bool,
    /// Says which value of an argument counts.
    #[serde(default)]
    pub unsafe_value: UnsafeValue,
    /// Marks operations that take other values than a text too. Only a text counts.
    #[serde(default)]
    pub can_take_other_values: bool,
    /// Lists the operations by their types.
    #[serde(default)]
    pub operations: Vec<TypeOperations>,
    /// Lists the extension methods by their namespaces.
    #[serde(default)]
    pub extensions: Vec<ExtensionOperations>,
    /// Lists the members whose new value counts.
    #[serde(default)]
    pub written_members: Vec<TypeOperations>,
    /// Lists the calls and the members that count on a value of any type that no rule lists and no file declares.
    #[serde(default)]
    pub members_of_unknown_types: Vec<String>,
    /// Lists the names of the values that do not count.
    #[serde(default)]
    pub safe_value_names: Vec<String>,
}

/// Says which value of an argument counts.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum UnsafeValue {
    /// Counts a value that can change.
    #[default]
    Changing,
    /// Counts any value, and an operation with no argument too.
    Any,
    /// Counts a text that can change. A list of arguments that can change counts only if the program is a shell.
    Command,
    /// Counts a value with a part that comes straight from a visitor.
    Request,
    /// Counts a path that can change. A fixed file in a folder that can change counts only if a visitor sent the
    /// folder.
    Path,
    /// Counts an address whose host can change.
    Host,
}
