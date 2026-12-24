//! Holds the lists of names of the rule file that says which values the PHP Security checks count as fixed.

use serde::Deserialize;

use super::security_rule::CallsRule;

/// Names the calls and the properties whose value cannot change, or only if one of their arguments can.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangingValuesRule {
    /// Lists the calls whose result holds no text that a visitor can choose.
    pub safe_calls: CallsRule,
    /// Lists the methods of a query that return its text or one of its names, or that bind or quote a value.
    pub safe_query_methods: Vec<String>,
    /// Lists the methods that return a builder of conditions. Its calls write their arguments into the condition.
    pub condition_builders: Vec<String>,
    /// Lists the properties of a row that hold its key.
    pub safe_row_properties: Vec<String>,
    /// Lists the methods whose result can change only if one of their arguments can, no matter what the object is.
    pub pass_through_methods: Vec<String>,
    /// Lists the functions whose result can change only if one of their arguments can.
    pub pass_through_functions: Vec<String>,
    /// Lists the functions that bring back what an escape in their argument took out, for every check.
    pub decoding_functions: Vec<String>,
    /// Lists the calls that return what a closure or a named function returns for each element of a list.
    pub mapping_calls: Vec<String>,
    /// Lists the functions that return the keys of an array and none of its values.
    pub key_functions: Vec<String>,
    /// Lists the functions that put the application's address before a path and return a whole address as it is.
    pub address_functions: Vec<String>,
}
