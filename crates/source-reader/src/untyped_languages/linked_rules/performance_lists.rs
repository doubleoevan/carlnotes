//! Holds the lists of the Performance checks with the key of each name.

use super::ListedNames;
use crate::linked_checks::{CheckName, NameSet, OperationList};
use crate::name_table::{FactId, NameMap};
use crate::untyped_languages::rule_files::{PerformanceRule, TableReadMethodsRule};

/// Holds the methods of a framework's own query that return its rows or limit them.
#[derive(Clone, Debug)]
pub struct TableReadMethods {
    /// Lists the classes that such a query starts at.
    pub types: Vec<FactId>,
    /// Lists the methods that return every row.
    pub returns_rows: NameSet,
    /// Lists the methods that return one row.
    pub returns_row: NameSet,
    /// Finds the number of arguments from which a method limits the rows by the method's name.
    pub limit_argument_counts: NameMap<usize>,
}

/// Holds the Performance checks with the index of each name.
#[derive(Clone, Debug)]
pub struct PerformanceLists {
    /// Lists the calls whose closure runs outside a request.
    pub background_operations: OperationList,
    /// Lists the functions whose closure runs outside a request.
    pub background_functions: NameSet,

    /// Names the check for a query that runs once for each element.
    pub loop_query: CheckName,
    /// Lists the members of a related entity whose read runs no query.
    pub key_members: NameSet,
    /// Lists the methods that run a query only for the relations that the rows do not bring yet.
    pub missing_relation_methods: NameSet,
    /// Lists the methods that say whether a row brings a relation.
    pub relation_check_methods: NameSet,
    /// Lists the methods whose closure runs no query for each element: its result is stored, or its rows are loaded.
    pub storing_methods: NameSet,
    /// Lists the functions whose closure runs only if its result is not stored yet.
    pub storing_functions: NameSet,
    /// Lists the functions that split a list into batches.
    pub batch_functions: NameSet,
    /// Lists the methods that return a list no longer than their object.
    pub kept_length_methods: NameSet,

    /// Names the check for a database read with no limit.
    pub database_read: CheckName,
    /// Lists the methods that run the text of a query and return every row.
    pub rows_operations: NameSet,
    /// Lists the functions that run the text of a query and return every row.
    pub rows_functions: NameSet,
    /// Lists the methods of a framework's own queries that return every row.
    pub table_read_methods: Vec<TableReadMethods>,
    /// Lists the methods that limit the rows of such a query.
    pub row_limits: NameSet,
    /// Lists the methods whose text says by itself whether such a query returns every row.
    pub text_queries: NameSet,
    /// Lists the methods that read every row of a query among their arguments.
    pub argument_readers: NameSet,
    /// Lists the methods whose query finds no row.
    pub empty_queries: NameSet,

    /// Names the check for a call that waits for another server in a request.
    pub blocking_request: CheckName,
    /// Lists the calls that wait for the response of another server.
    pub blocking_operations: OperationList,
    /// Lists the methods after which a request waits for nothing.
    pub async_methods: NameSet,
    /// Lists the functions that wait.
    pub blocking_functions: NameSet,
    /// Lists the functions that read a web page if their first argument is a web address.
    pub address_functions: NameSet,

    /// Names the check for work that starts at once with no limit.
    pub fan_out: CheckName,
    /// Lists the calls that start everything in their list. Their second argument can limit what runs together.
    pub pool_operations: OperationList,
    /// Lists the calls that start everything that an earlier call of their chain took.
    pub send_operations: OperationList,
    /// Lists the earlier calls that take what a later call starts.
    pub collecting_methods: NameSet,
    /// Names the argument and the call that limit what runs together.
    pub limit_name: FactId,
    /// Lists the calls that start or wait for everything in their list with no limit.
    pub start_operations: OperationList,
    /// Lists the functions that start or wait for everything in their list with no limit.
    pub start_functions: NameSet,
    /// Lists the methods that limit the length of a list.
    pub limiting_methods: NameSet,
    /// Lists the functions that limit the length of a list.
    pub limiting_functions: NameSet,
    /// Lists the calls that start one task beside the code around them.
    pub task_operations: OperationList,
    /// Lists the functions that start one task beside the code around them.
    pub task_functions: NameSet,
    /// Lists the calls that limit how many tasks of a function run together.
    pub task_limits: OperationList,
    /// Lists the methods that wait for the end of a task.
    pub waiting_methods: NameSet,

    /// Names the check for a call to an AI model.
    pub model_call: CheckName,
    /// Lists the calls that ask an AI model.
    pub model_operations: OperationList,
    /// Lists the calls that ask an AI model only if they have an argument.
    pub model_argument_operations: OperationList,

    /// Names the check for a registered worker.
    pub worker_queue: CheckName,
}

impl PerformanceLists {
    /// Gives every name of the Performance rule file its index.
    pub(super) fn new(performance_rule: &PerformanceRule, listed_names: &mut ListedNames<'_>) -> Self {
        let PerformanceRule {
            loop_query,
            database_read,
            blocking_request,
            fan_out,
            model_call,
            worker_queue,
            ..
        } = performance_rule;

        // write the lists of the checks in the order of the file
        Self {
            background_operations: listed_names.intern_operation_list(&performance_rule.background_operations),
            background_functions: listed_names.intern_name_set(&performance_rule.background_functions),

            loop_query: CheckName::new(&loop_query.check_name, &loop_query.subject),
            key_members: listed_names.intern_name_set(&loop_query.key_members),
            missing_relation_methods: listed_names.intern_name_set(&loop_query.missing_relation_methods),
            relation_check_methods: listed_names.intern_name_set(&loop_query.relation_check_methods),
            storing_methods: listed_names.intern_name_set(&loop_query.storing_methods),
            storing_functions: listed_names.intern_name_set(&loop_query.storing_functions),
            batch_functions: listed_names.intern_name_set(&loop_query.batch_functions),
            kept_length_methods: listed_names.intern_name_set(&loop_query.kept_length_methods),

            database_read: CheckName::new(&database_read.check_name, &database_read.subject),
            rows_operations: listed_names.intern_name_set(&database_read.rows_operations),
            rows_functions: listed_names.intern_name_set(&database_read.rows_functions),
            table_read_methods: to_table_read_methods(listed_names, &database_read.table_read_methods),
            row_limits: listed_names.intern_name_set(&database_read.row_limits),
            text_queries: listed_names.intern_name_set(&database_read.text_queries),
            argument_readers: listed_names.intern_name_set(&database_read.argument_readers),
            empty_queries: listed_names.intern_name_set(&database_read.empty_queries),

            blocking_request: CheckName::new(&blocking_request.check_name, &blocking_request.subject),
            blocking_operations: listed_names.intern_operation_list(&blocking_request.blocking_operations),
            async_methods: listed_names.intern_name_set(&blocking_request.async_methods),
            blocking_functions: listed_names.intern_name_set(&blocking_request.blocking_functions),
            address_functions: listed_names.intern_name_set(&blocking_request.address_functions),

            fan_out: CheckName::new(&fan_out.check_name, &fan_out.subject),
            pool_operations: listed_names.intern_operation_list(&fan_out.pool_operations),
            send_operations: listed_names.intern_operation_list(&fan_out.send_operations),
            collecting_methods: listed_names.intern_name_set(&fan_out.collecting_methods),
            limit_name: listed_names.intern_key(&fan_out.limit_name),
            start_operations: listed_names.intern_operation_list(&fan_out.start_operations),
            start_functions: listed_names.intern_name_set(&fan_out.start_functions),
            limiting_methods: listed_names.intern_name_set(&fan_out.limiting_methods),
            limiting_functions: listed_names.intern_name_set(&fan_out.limiting_functions),
            task_operations: listed_names.intern_operation_list(&fan_out.task_operations),
            task_functions: listed_names.intern_name_set(&fan_out.task_functions),
            task_limits: listed_names.intern_operation_list(&fan_out.task_limits),
            waiting_methods: listed_names.intern_name_set(&fan_out.waiting_methods),

            model_call: CheckName::new(&model_call.check_name, &model_call.subject),
            model_operations: listed_names.intern_operation_list(&model_call.operations),
            model_argument_operations: listed_names.intern_operation_list(&model_call.argument_operations),

            worker_queue: CheckName::new(&worker_queue.check_name, &worker_queue.subject),
        }
    }
}

/// Gives the names of the methods that read a table their indexes.
fn to_table_read_methods(
    listed_names: &mut ListedNames<'_>,
    listed_methods: &[TableReadMethodsRule],
) -> Vec<TableReadMethods> {
    let mut table_read_methods = Vec::new();
    for method_rule in listed_methods {
        let limit_argument_counts = method_rule.limit_argument_counts.iter();
        table_read_methods.push(TableReadMethods {
            types: listed_names.intern_name_set(&method_rule.types).into_iter().collect(),
            returns_rows: listed_names.intern_name_set(&method_rule.returns_rows),
            returns_row: listed_names.intern_name_set(&method_rule.returns_row),
            limit_argument_counts: limit_argument_counts
                .map(|(method_name, argument_number)| (listed_names.intern_key(method_name), *argument_number))
                .collect(),
        });
    }
    table_read_methods
}
