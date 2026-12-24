//! Holds the rule file of the PHP Security checks as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Holds the Security checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SecurityRule {
    /// Lists the checks.
    pub checks: Vec<SecurityCheckRule>,
}

/// Lists calls of functions and of methods.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CallsRule {
    /// Lists the functions.
    #[serde(default)]
    pub functions: Vec<String>,
    /// Lists the methods and the constructions.
    #[serde(default)]
    pub operations: Vec<TypeOperations>,
}

/// Holds one check.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SecurityCheckRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the calls whose result is safe for this check alone.
    #[serde(default)]
    pub escaping_calls: CallsRule,
    /// Lists the functions that undo such an escape and no other one.
    #[serde(default)]
    pub decoding_functions: Vec<String>,
    /// Lists the arguments that the check reads.
    pub checked_arguments: Vec<CheckedArgumentRule>,
    /// Says whether the check reads the text of a query in the arguments of any other call.
    #[serde(default)]
    pub should_read_query_texts: bool,
    /// Lists the words in the name of a call that escapes a value.
    #[serde(default)]
    pub escaping_name_words: Vec<String>,
    /// Lists the words in the name of a property or a call that names a table.
    #[serde(default)]
    pub safe_name_words: Vec<String>,
}

/// Names one argument of some calls and the value that is unsafe there.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CheckedArgumentRule {
    /// Counts the arguments before the checked one, if that one has no label.
    pub argument_index: usize,
    /// Lists the labels that name the argument.
    #[serde(default)]
    pub labels: Vec<String>,
    /// Says which value counts.
    #[serde(default)]
    pub unsafe_value: UnsafeValue,
    /// Names the option whose value counts alone. The argument before the value names it, or the argument is an array
    /// with the option as a key.
    pub option_name: Option<String>,
    /// Names the option that makes a call safe.
    pub safe_option: Option<String>,
    /// Names the option that holds the content type of a response. Only a page counts.
    pub type_option: Option<String>,
    /// Lists the functions.
    #[serde(default)]
    pub functions: Vec<String>,
    /// Lists the methods and the constructions.
    #[serde(default)]
    pub operations: Vec<TypeOperations>,
    /// Lists the methods of any query.
    #[serde(default)]
    pub query_methods: Vec<String>,
    /// Lists the methods of a query for rows of an entity.
    #[serde(default)]
    pub entity_query_methods: Vec<String>,
}

/// Says which value of an argument is unsafe.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum UnsafeValue {
    /// Counts any value that can change.
    #[default]
    Changing,
    /// Counts a text that can change and no list of arguments.
    Command,
    /// Counts a text that the code builds from a value that can change. An array and an object bind their values.
    BuiltText,
    /// Counts the same text and each such text in an array that has no key beside it.
    BuiltTexts,
    /// Counts a value of the request, such as `$_GET['name']` or `$request->input('name')`.
    Request,
    /// Counts the same value and one that a row of the database holds.
    Stored,
    /// Counts a value that can change and is no web address.
    Path,
    /// Counts an address whose host can change.
    Host,
    /// Counts a path that can change and holds a value of the request or of a row.
    StoredPath,
    /// Counts a web address whose host can change and no other value.
    AddressHost,
    /// Counts an address whose host the request or a row of the database holds.
    StoredHost,
}
