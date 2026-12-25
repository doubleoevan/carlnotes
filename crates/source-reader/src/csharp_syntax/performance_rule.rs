//! Reads the rule file of the C# Performance checks as its lists of names.

use serde::Deserialize;

use crate::csharp_syntax::namespace_members::ExtensionOperations;
use crate::csharp_syntax::value_type_lists::TASK_CALL_ENDING;
use crate::linked_checks::TypeOperations;

/// Holds the C# Performance checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CSharpPerformanceRule {
    /// Says what a query is and what limits its rows.
    pub queries: QueryRule,
    /// Says which calls run a lambda for each element of a list, and which lists stay short.
    pub lists: ListRule,
    /// Holds the check for a query that runs once for each element.
    pub loop_query: LoopQueryRule,
    /// Holds the check for a database read with no limit.
    pub database_read: DatabaseReadRule,
    /// Holds the check for a call that blocks a thread that serves requests.
    pub blocking_request: BlockingRequestRule,
    /// Holds the check for work that starts with no limit.
    pub fan_out: FanOutRule,
    /// Holds the check for a call to a model.
    pub model_call: PackageCallRule,
    /// Holds the check for a registered worker.
    pub worker_queue: PackageCallRule,
}

impl CSharpPerformanceRule {
    /// Adds to each method of a database list the form of it that returns a task, as `SaveChangesAsync` is of
    /// `SaveChanges`. The rule file names the plain form.
    pub fn add_task_forms(&mut self) {
        let (query_rule, loop_rule, read_rule) = (&mut self.queries, &mut self.loop_query, &mut self.database_read);
        let type_lists = [
            &mut loop_rule.query_operations,
            &mut loop_rule.saving_operations,
            &mut loop_rule.key_operations,
            &mut read_rule.load_operations,
            &mut read_rule.text_operations,
        ];
        let extension_lists = [
            &mut loop_rule.query_extensions,
            &mut read_rule.load_extensions,
            &mut read_rule.text_extensions,
        ];
        let name_lists = [
            &mut query_rule.load_operations,
            &mut query_rule.run_operations,
            &mut loop_rule.helper_operations,
        ];

        // take the names of the methods out of each list
        let type_operations = type_lists
            .into_iter()
            .flatten()
            .map(|listed_type| &mut listed_type.operations);
        let extension_operations = extension_lists
            .into_iter()
            .flatten()
            .map(|listed_extension| &mut listed_extension.operations);

        // write each name with the ending of a method that returns a task
        for operation_names in type_operations.chain(extension_operations).chain(name_lists) {
            let task_forms: Vec<String> = operation_names
                .iter()
                .map(|operation_name| format!("{operation_name}{TASK_CALL_ENDING}"))
                .collect();

            // keep the plain names too
            operation_names.extend(task_forms);
        }
    }
}

/// Says what a query is and what limits its rows.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueryRule {
    /// Lists the types of a query.
    pub query_types: Vec<String>,
    /// Lists the types of a whole table.
    pub table_types: Vec<String>,
    /// Lists the calls that limit the rows.
    pub limit_operations: Vec<String>,
    /// Lists the words in the name of a method that can limit the rows.
    pub limit_words: Vec<String>,
    /// Lists the operations whose first argument is the text of the query.
    pub text_operations: Vec<TypeOperations>,
    /// Lists the calls that read every row into memory.
    pub load_operations: Vec<String>,
    /// Lists the calls that run a query for one row, for one value or for a change.
    pub run_operations: Vec<String>,
}

/// Says which calls run a lambda for each element of a list, and which lists stay short.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListRule {
    /// Lists the calls whose lambda runs once for each element of a list in memory.
    pub per_element_operations: Vec<String>,
    /// Lists the calls whose lambda runs once for each element, on a query too.
    pub each_row_operations: Vec<String>,
    /// Lists the calls that split a list into parts.
    pub chunk_operations: Vec<String>,
    /// Lists the types that hold one part, in what a method of the repository returns.
    pub part_types: Vec<String>,
    /// Lists the calls that return the messages of a queue one by one.
    pub stream_operations: Vec<String>,
    /// Lists the operations that return as many items as the code says.
    pub fixed_size_list_operations: Vec<TypeOperations>,
    /// Lists the operations that return as many items as their fixed arguments say.
    pub counted_list_operations: Vec<TypeOperations>,
    /// Lists the calls that add items to a list.
    pub fill_operations: Vec<String>,
    /// Lists the members that say how many items a list has.
    pub count_members: Vec<String>,
    /// Lists the words in the name of a number that the code or its settings choose, in lower case.
    pub count_words: Vec<String>,
}

/// Holds the check for a query that runs once for each element.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoopQueryRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations that run a query.
    pub query_operations: Vec<TypeOperations>,
    /// Lists the operations that run a query only if a later argument says so.
    pub saving_operations: Vec<TypeOperations>,
    /// Lists the operations that run a query if their first argument is a key and no row.
    pub key_operations: Vec<TypeOperations>,
    /// Lists the extension methods that run a query.
    pub query_extensions: Vec<ExtensionOperations>,
    /// Lists the names of a database's commands. A call with such a name runs a query if the reader does not know the
    /// class. A method of the repository runs a query only if its own code does.
    pub helper_operations: Vec<String>,
    /// Lists the words that the name of a call starts with if it runs the query that its first argument writes.
    pub query_verbs: Vec<String>,
    /// Lists the endings of a generic type that is the repository of a package that no rule lists.
    pub repository_endings: Vec<String>,
    /// Lists the words that the name of a call starts with if it reads rows of such a repository.
    pub repository_verbs: Vec<String>,
    /// Lists the types of a connection. A call with one of the verbs on one runs a query.
    pub connection_types: Vec<String>,
    /// Lists the members of a connection that start with a verb and run no query.
    pub connection_members: Vec<String>,
    /// Lists the calls that turn lazy loading on.
    pub lazy_loading_operations: Vec<String>,
    /// Lists the members whose value turns the lazy loading of the older Entity Framework off.
    pub lazy_loading_members: Vec<String>,
    /// Lists the words in the name of a call that runs its lambda at once. A query inside runs with the method around
    /// it.
    pub immediate_call_words: Vec<String>,
    /// Lists the words in the name of a cache, in lower case.
    pub cache_words: Vec<String>,
    /// Lists the words that the name of a call starts with if it only changes a cache.
    pub cache_change_verbs: Vec<String>,
    /// Lists the types whose subclasses name entities.
    pub entity_sources: Vec<String>,
    /// Lists the types whose subclasses name entities that load a virtual relation with no setting.
    pub lazy_entity_sources: Vec<String>,
    /// Lists the calls that name a relation that a query loads with its rows.
    pub loaded_relation_operations: Vec<String>,
    /// Lists the types that a migration extends.
    pub migration_types: Vec<String>,
    /// Lists the words that name a folder of migrations, such as `Migrations` in `ManualMigrations`, or a file of them.
    pub migration_folders: Vec<String>,
}

/// Holds the check for a database read with no limit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DatabaseReadRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations that return every row that matches.
    pub load_operations: Vec<TypeOperations>,
    /// Lists the operations that return every row unless their first argument limits them.
    pub text_operations: Vec<TypeOperations>,
    /// Lists the extension methods that return every row of a table.
    pub load_extensions: Vec<ExtensionOperations>,
    /// Lists the extension methods that return every row unless their first argument limits them.
    pub text_extensions: Vec<ExtensionOperations>,
}

/// Holds the check for a call that blocks a thread that serves requests.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlockingRequestRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the members of a task that block the thread until the task is done.
    pub task_operations: Vec<String>,
    /// Lists the members of a task that say whether it is done.
    pub completion_members: Vec<String>,
    /// Lists the operations that block the thread.
    pub blocking_operations: Vec<TypeOperations>,
    /// Lists the calls whose lambda serves a request.
    pub request_operations: Vec<String>,
    /// Lists the operations whose lambda runs on another thread.
    pub background_operations: Vec<TypeOperations>,
    /// Lists the types whose subclasses serve requests.
    pub handler_types: Vec<String>,
    /// Lists the attributes of a class that serves requests.
    pub handler_attributes: Vec<String>,
    /// Lists the names of a middleware's method.
    pub middleware_names: Vec<String>,
    /// Lists the types of a middleware's parameter.
    pub middleware_parameter_types: Vec<String>,
    /// Lists the types whose new value opens connections of its own.
    pub client_types: Vec<String>,
    /// Lists the parameter types of a method that runs while the program starts.
    pub startup_types: Vec<String>,
}

/// Holds the check for work that starts with no limit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FanOutRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations that wait for every task of a list.
    pub wait_operations: Vec<TypeOperations>,
    /// Lists the calls that make a new list from what their lambda returns for each element.
    pub map_operations: Vec<String>,
    /// Lists the operations that work on the rows of a list side by side.
    pub parallel_operations: Vec<TypeOperations>,
    /// Lists the members that limit the rows in flight.
    pub limit_members: Vec<String>,
    /// Lists the operations that start work.
    pub start_operations: Vec<TypeOperations>,
    /// Lists the operations that wait for a free place before the code goes on.
    pub semaphore_operations: Vec<TypeOperations>,
}

/// Holds a check for the calls of packages.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PackageCallRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations.
    pub operations: Vec<TypeOperations>,
    /// Lists the extension methods.
    pub extensions: Vec<ExtensionOperations>,
    /// Lists the attributes of a function that the check marks.
    #[serde(default)]
    pub attributes: Vec<String>,
}
