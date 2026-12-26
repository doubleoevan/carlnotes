//! Holds the rule file of the calls that run a database query as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Names the calls that run a database query on a value other than a query, rows, a repository or a manager.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct DatabaseRule {
    /// Lists the words in the name of a call that runs the query that it gets as a text.
    pub query_call_words: Vec<String>,
    /// Lists the words in the name of a call that only gets such a query ready.
    pub preparing_call_words: Vec<String>,
    /// Lists the other calls that run a query.
    pub database_operations: Vec<TypeOperations>,
    /// Lists the functions that run a query.
    pub database_functions: Vec<String>,
    /// Lists the classes whose code changes the tables of a database or fills them for development or for tests.
    pub database_setup_types: Vec<String>,
}
