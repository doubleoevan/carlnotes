//! Holds the lists of names of the rule file that says which values the Security checks count as fixed.

use serde::Deserialize;

use super::security_rule::CallsRule;

/// Names the calls and the properties whose value cannot change, or only if one of their arguments can.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangingValuesRule {
    /// Lists the calls whose result holds no text that a visitor can choose.
    pub safe_calls: CallsRule,
    /// Lists the methods that return a builder of conditions. Its calls write their arguments into the condition.
    pub condition_builders: Vec<String>,
    /// Lists the properties of a row that hold its key.
    pub safe_row_properties: Vec<String>,
    /// Lists the ends of the names of a row's other keys, such as `_id`.
    #[serde(default)]
    pub row_key_ends: Vec<String>,
    /// Lists the methods of a query that return the columns which their arguments name.
    #[serde(default)]
    pub column_methods: Vec<String>,
    /// Lists the methods whose closure gets the number of each element after the element.
    #[serde(default)]
    pub numbering_methods: Vec<String>,
    /// Lists the methods whose closure gets a number alone.
    #[serde(default)]
    pub counting_methods: Vec<String>,
    /// Lists the methods whose result can change only if one of their arguments can, no matter what the object is.
    pub pass_through_methods: Vec<String>,
    /// Lists the methods of a class whose result can change only if one of their arguments can, no matter which class
    /// has them. Any other call on a class can return anything.
    #[serde(default)]
    pub pass_through_class_methods: Vec<String>,
    /// Lists the classes whose names have only capital letters. Any other constant with such a name holds a value.
    #[serde(default)]
    pub capital_class_names: Vec<String>,
    /// Lists the methods of a class that return the text of a file. It can change only if the request names the file.
    #[serde(default)]
    pub file_text_methods: Vec<String>,
    /// Lists the functions whose result can change only if one of their arguments can.
    pub pass_through_functions: Vec<String>,
    /// Lists the functions that bring back what an escape in their argument took out, for every check.
    pub decoding_functions: Vec<String>,
    /// Lists the methods that do the same.
    #[serde(default)]
    pub decoding_methods: Vec<String>,
    /// Lists the calls that return what a closure or a named function returns for each element of a list.
    pub mapping_calls: Vec<String>,
    /// Lists the functions that return the keys of an array and none of its values.
    pub key_functions: Vec<String>,
    /// Lists the methods that return items of a list or a hash. The first argument only says which ones.
    #[serde(default)]
    pub item_methods: Vec<String>,
    /// Lists the methods that return the items of their object or some of them, and those that take a text apart.
    #[serde(default)]
    pub list_methods: Vec<String>,
    /// Lists the methods that add names to the folder before them, as in `folder.join(name)`.
    #[serde(default)]
    pub path_joining_methods: Vec<String>,
    /// Lists the methods that return a text, no matter what the object is.
    #[serde(default)]
    pub text_methods: Vec<String>,
    /// Lists the functions that put the application's address before a path and return a whole address as it is.
    pub address_functions: Vec<String>,
}
