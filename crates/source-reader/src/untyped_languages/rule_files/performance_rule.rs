//! Holds the rule file of the Performance checks as its lists of names.

use std::collections::BTreeMap;

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Holds the Performance checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PerformanceRule {
    /// Lists the calls whose closure runs outside a request.
    pub background_operations: Vec<TypeOperations>,
    /// Lists the functions whose closure runs outside a request.
    pub background_functions: Vec<String>,
    /// Holds the check for a query that runs once for each element.
    pub loop_query: LoopQueryRule,
    /// Holds the check for a database read with no limit.
    pub database_read: DatabaseReadRule,
    /// Holds the check for a call that waits for another server in a request.
    pub blocking_request: BlockingRequestRule,
    /// Holds the check for work that starts at once with no limit.
    pub fan_out: FanOutRule,
    /// Holds the check for a call to an AI model.
    pub model_call: ModelCallRule,
    /// Holds the check for a registered worker.
    pub worker_queue: WorkerQueueRule,
}

/// Holds the check for a query that runs once for each element.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoopQueryRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the members of a related entity whose read runs no query.
    pub key_members: Vec<String>,
    /// Lists the methods that run a query only for the relations that the rows do not bring yet.
    pub missing_relation_methods: Vec<String>,
    /// Lists the methods that say whether a row brings a relation.
    pub relation_check_methods: Vec<String>,
    /// Lists the methods whose closure runs no query for each element: its result is stored, or its rows are loaded.
    pub storing_methods: Vec<String>,
    /// Lists the functions whose closure runs only if its result is not stored yet.
    pub storing_functions: Vec<String>,
    /// Lists the functions that split a list into batches.
    pub batch_functions: Vec<String>,
    /// Lists the methods that return a list no longer than their object.
    #[serde(default)]
    pub kept_length_methods: Vec<String>,
}

/// Holds the check for a database read with no limit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DatabaseReadRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the methods that run the text of a query and return every row.
    pub rows_operations: Vec<String>,
    /// Lists the functions that run the text of a query and return every row.
    pub rows_functions: Vec<String>,
    /// Lists the methods of a framework's own queries that return every row.
    pub table_read_methods: Vec<TableReadMethodsRule>,
    /// Lists the methods that limit the rows of such a query.
    pub row_limits: Vec<String>,
    /// Lists the methods whose text says by itself whether such a query returns every row.
    pub text_queries: Vec<String>,
    /// Lists the methods that read every row of a query among their arguments.
    #[serde(default)]
    pub argument_readers: Vec<String>,
    /// Lists the methods whose query finds no row.
    #[serde(default)]
    pub empty_queries: Vec<String>,
}

/// Names the methods of a framework's own query that return its rows or limit them.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableReadMethodsRule {
    /// Lists the classes that such a query starts at.
    pub types: Vec<String>,
    /// Lists the methods that return every row.
    pub returns_rows: Vec<String>,
    /// Lists the methods that return one row. A method with a listed name reads no table after one of them.
    #[serde(default)]
    pub returns_row: Vec<String>,
    /// Finds the number of arguments from which a method limits the rows by the method's name. A method with 0 always
    /// limits them.
    #[serde(default)]
    pub limit_argument_counts: BTreeMap<String, usize>,
}

/// Holds the check for a call that waits for another server in a request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlockingRequestRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the calls that wait for the response of another server.
    pub blocking_operations: Vec<TypeOperations>,
    /// Lists the methods after which a request waits for nothing.
    pub async_methods: Vec<String>,
    /// Lists the functions that wait.
    pub blocking_functions: Vec<String>,
    /// Lists the functions that read a web page if their first argument is a web address.
    pub address_functions: Vec<String>,
}

/// Holds the check for work that starts at once with no limit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FanOutRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the calls that start everything in their list. Their second argument can limit what runs together.
    pub pool_operations: Vec<TypeOperations>,
    /// Lists the calls that start everything that an earlier call of their chain took.
    pub send_operations: Vec<TypeOperations>,
    /// Lists the earlier calls that take what a later call starts.
    pub collecting_methods: Vec<String>,
    /// Names the argument and the call that limit what runs together.
    pub limit_name: String,
    /// Lists the calls that start or wait for everything in their list with no limit.
    pub start_operations: Vec<TypeOperations>,
    /// Lists the functions that start or wait for everything in their list with no limit.
    pub start_functions: Vec<String>,
    /// Lists the methods that limit the length of a list.
    pub limiting_methods: Vec<String>,
    /// Lists the functions that limit the length of a list.
    pub limiting_functions: Vec<String>,
    /// Lists the calls that start one task beside the code around them.
    #[serde(default)]
    pub task_operations: Vec<TypeOperations>,
    /// Lists the functions that start one task beside the code around them.
    #[serde(default)]
    pub task_functions: Vec<String>,
    /// Lists the calls that limit how many tasks of a function run together.
    #[serde(default)]
    pub task_limits: Vec<TypeOperations>,
    /// Lists the methods that wait for the end of a task.
    #[serde(default)]
    pub waiting_methods: Vec<String>,
}

/// Holds the check for a call to an AI model.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelCallRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the calls that ask an AI model.
    pub operations: Vec<TypeOperations>,
    /// Lists the calls that ask an AI model only if they have an argument.
    #[serde(default)]
    pub argument_operations: Vec<TypeOperations>,
}

/// Holds the check for a registered worker.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkerQueueRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
}
