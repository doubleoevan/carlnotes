//! Holds the lists of the C# Performance checks with the index of each name.

use std::collections::HashSet;

use crate::csharp_syntax::namespace_members::NamespaceMembers;
use crate::csharp_syntax::performance_rule::{
    BlockingRequestRule, CSharpPerformanceRule, DatabaseReadRule, FanOutRule, ListRule, LoopQueryRule, PackageCallRule,
    QueryRule,
};
use crate::linked_checks::{CheckName, NameSet, OperationList};
use crate::name_table::NameTable;
use crate::typed_languages::linked_rules::{ListedNames, to_name_set};

/// Holds the C# Performance checks with the index of each name.
#[derive(Debug)]
pub struct CSharpPerformanceLists {
    /// Says what a query is and what limits its rows.
    pub queries: QueryLists,
    /// Says which calls run a lambda for each element of a list, and which lists stay short.
    pub lists: ListCalls,
    /// Holds the check for a query that runs once for each element.
    pub loop_query: LoopQueryLists,
    /// Holds the check for a database read with no limit.
    pub database_read: DatabaseReadLists,
    /// Holds the check for a call that blocks a thread that serves requests.
    pub blocking_request: BlockingRequestLists,
    /// Holds the check for work that starts with no limit.
    pub fan_out: FanOutLists,
    /// Holds the check for a call to a model.
    pub model_call: PackageCallLists,
    /// Holds the check for a registered worker.
    pub worker_queue: PackageCallLists,
}

/// Says what a query is and what limits its rows.
#[derive(Debug)]
pub struct QueryLists {
    /// Holds the types of a query.
    pub query_types: NameSet,
    /// Holds the types of a whole table.
    pub table_types: NameSet,
    /// Holds the calls that limit the rows.
    pub limit_operations: NameSet,
    /// Lists the words in the name of a method that can limit the rows.
    pub limit_words: Vec<String>,
    /// Holds the operations whose first argument is the text of the query.
    pub text_operations: OperationList,
    /// Holds the calls that read every row into memory.
    pub load_operations: NameSet,
    /// Holds the calls that run a query for one row, for one value or for a change.
    pub run_operations: NameSet,
}

/// Says which calls run a lambda for each element of a list, and which lists stay short.
#[derive(Debug)]
pub struct ListCalls {
    /// Holds the calls whose lambda runs once for each element of a list in memory.
    pub per_element_operations: NameSet,
    /// Holds the calls whose lambda runs once for each element, on a query too.
    pub each_row_operations: NameSet,
    /// Holds the calls that split a list into parts.
    pub chunk_operations: NameSet,
    /// Holds the types that hold one part, in what a method of the repository returns.
    pub part_types: NameSet,
    /// Holds the calls that return the messages of a queue one by one.
    pub stream_operations: NameSet,
    /// Holds the operations that return as many items as the code says.
    pub fixed_size_list_operations: OperationList,
    /// Holds the operations that return as many items as their fixed arguments say.
    pub counted_list_operations: OperationList,
    /// Holds the calls that add items to a list.
    pub fill_operations: NameSet,
    /// Holds the members that say how many items a list has.
    pub count_members: NameSet,
    /// Lists the words in the name of a number that the code or its settings choose, in lower case.
    pub count_words: Vec<String>,
}

/// Holds the check for a query that runs once for each element.
#[derive(Debug)]
pub struct LoopQueryLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the operations that run a query.
    pub query_operations: OperationList,
    /// Holds the operations that run a query only if a later argument says so.
    pub saving_operations: OperationList,
    /// Holds the operations that run a query if their first argument is a key and no row.
    pub key_operations: OperationList,
    /// Holds the extension methods that run a query.
    pub query_extensions: NamespaceMembers,
    /// Holds the names of a database's commands. A call with such a name runs a query if the reader does not know the
    /// class. A method of the repository runs a query only if its own code does.
    pub helper_operations: NameSet,
    /// Lists the words that the name of a call starts with if it runs the query that its first argument writes.
    pub query_verbs: Vec<String>,
    /// Lists the endings of a generic type that is the repository of a package that no rule lists.
    pub repository_endings: Vec<String>,
    /// Lists the words that the name of a call starts with if it reads rows of such a repository.
    pub repository_verbs: Vec<String>,
    /// Holds the types of a connection. A call with one of the verbs on one runs a query.
    pub connection_types: NameSet,
    /// Holds the members of a connection that start with a verb and run no query.
    pub connection_members: NameSet,
    /// Lists the words in the name of a call that runs its lambda at once.
    pub immediate_call_words: Vec<String>,
    /// Lists the words in the name of a cache, in lower case.
    pub cache_words: Vec<String>,
    /// Lists the words that the name of a call starts with if it only changes a cache.
    pub cache_change_verbs: Vec<String>,
    /// Holds the types whose subclasses name entities.
    pub entity_sources: NameSet,
    /// Holds the types whose subclasses name entities that load a virtual relation with no setting.
    pub lazy_entity_sources: NameSet,
    /// Holds the calls that name a relation that a query loads with its rows.
    pub loaded_relation_operations: NameSet,
    /// Holds the types that a migration extends.
    pub migration_types: NameSet,
    /// Lists the words that name a folder of migrations, such as `Migrations` in `ManualMigrations`, or a file of them.
    pub migration_folders: Vec<String>,
    /// Says whether a file of the read turns lazy loading on.
    pub has_lazy_loading: bool,
    /// Says whether a file of the read sets the lazy loading of the older Entity Framework.
    pub has_lazy_setting: bool,
    /// Holds the entities whose virtual relations load on their first read, once every declaration is known.
    pub lazy_entities: HashSet<u32>,
}

/// Holds the check for a database read with no limit.
#[derive(Debug)]
pub struct DatabaseReadLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the operations that return every row that matches.
    pub load_operations: OperationList,
    /// Holds the operations that return every row unless their first argument limits them.
    pub text_operations: OperationList,
    /// Holds the extension methods that return every row of a table.
    pub load_extensions: NamespaceMembers,
    /// Holds the extension methods that return every row unless their first argument limits them.
    pub text_extensions: NamespaceMembers,
}

/// Holds the check for a call that blocks a thread that serves requests.
#[derive(Debug)]
pub struct BlockingRequestLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the members of a task that block the thread until the task is done.
    pub task_operations: NameSet,
    /// Holds the members of a task that say whether it is done.
    pub completion_members: NameSet,
    /// Holds the operations that block the thread.
    pub blocking_operations: OperationList,
    /// Holds the calls whose lambda serves a request.
    pub request_operations: NameSet,
    /// Holds the operations whose lambda runs on another thread.
    pub background_operations: OperationList,
    /// Holds the types whose subclasses serve requests.
    pub handler_types: NameSet,
    /// Holds the attributes of a class that serves requests.
    pub handler_attributes: NamespaceMembers,
    /// Holds the names of a middleware's method.
    pub middleware_names: NameSet,
    /// Holds the types of a middleware's parameter.
    pub middleware_parameter_types: NameSet,
    /// Holds the types whose new value opens connections of its own.
    pub client_types: NameSet,
    /// Holds the parameter types of a method that runs while the program starts.
    pub startup_types: NameSet,
}

/// Holds the check for work that starts with no limit.
#[derive(Debug)]
pub struct FanOutLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the operations that wait for every task of a list.
    pub wait_operations: OperationList,
    /// Holds the calls that make a new list from what their lambda returns for each element.
    pub map_operations: NameSet,
    /// Holds the operations that work on the rows of a list side by side.
    pub parallel_operations: OperationList,
    /// Holds the members that limit the rows in flight.
    pub limit_members: NameSet,
    /// Holds the operations that start work.
    pub start_operations: OperationList,
    /// Holds the operations that wait for a free place before the code goes on.
    pub semaphore_operations: OperationList,
}

/// Holds a check for the calls of packages.
#[derive(Debug)]
pub struct PackageCallLists {
    /// Names the check.
    pub check_name: CheckName,
    /// Holds the operations.
    pub operations: OperationList,
    /// Holds the extension methods.
    pub extensions: NamespaceMembers,
    /// Holds the attributes of a function that the check marks.
    pub attributes: NamespaceMembers,
}

impl CSharpPerformanceLists {
    /// Gives every name of the rule file its index.
    pub fn new(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        performance_rule: &CSharpPerformanceRule,
    ) -> Self {
        Self {
            loop_query: LoopQueryLists::new(listed_names, name_table, &performance_rule.loop_query),
            queries: QueryLists::new(listed_names, name_table, &performance_rule.queries),
            lists: ListCalls::new(listed_names, name_table, &performance_rule.lists),
            database_read: DatabaseReadLists::new(listed_names, name_table, &performance_rule.database_read),
            blocking_request: BlockingRequestLists::new(listed_names, name_table, &performance_rule.blocking_request),
            fan_out: FanOutLists::new(listed_names, name_table, &performance_rule.fan_out),
            model_call: PackageCallLists::new(listed_names, name_table, &performance_rule.model_call),
            worker_queue: PackageCallLists::new(listed_names, name_table, &performance_rule.worker_queue),
        }
    }
}

impl QueryLists {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, query_rule: &QueryRule) -> Self {
        Self {
            query_types: listed_names.add_names(name_table, &query_rule.query_types),
            table_types: listed_names.add_names(name_table, &query_rule.table_types),
            limit_operations: to_name_set(name_table, &query_rule.limit_operations),
            limit_words: query_rule.limit_words.clone(),
            text_operations: OperationList::new(listed_names, name_table, &query_rule.text_operations),
            load_operations: to_name_set(name_table, &query_rule.load_operations),
            run_operations: to_name_set(name_table, &query_rule.run_operations),
        }
    }
}

impl ListCalls {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, list_rule: &ListRule) -> Self {
        Self {
            per_element_operations: to_name_set(name_table, &list_rule.per_element_operations),
            each_row_operations: to_name_set(name_table, &list_rule.each_row_operations),
            chunk_operations: to_name_set(name_table, &list_rule.chunk_operations),
            part_types: to_name_set(name_table, &list_rule.part_types),
            stream_operations: to_name_set(name_table, &list_rule.stream_operations),
            fixed_size_list_operations: OperationList::new(
                listed_names,
                name_table,
                &list_rule.fixed_size_list_operations,
            ),
            counted_list_operations: OperationList::new(listed_names, name_table, &list_rule.counted_list_operations),
            fill_operations: to_name_set(name_table, &list_rule.fill_operations),
            count_members: to_name_set(name_table, &list_rule.count_members),
            count_words: list_rule.count_words.clone(),
        }
    }
}

impl LoopQueryLists {
    /// Gives the names their indexes. The names of the lazy loading settings get none. The table holds such a name only
    /// if a file of the read writes it.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, loop_rule: &LoopQueryRule) -> Self {
        let has_some_name = |setting_names: &[String]| {
            setting_names
                .iter()
                .any(|operation_name| name_table.find(operation_name).is_some())
        };

        // one name is enough for each setting
        let has_lazy_loading = has_some_name(&loop_rule.lazy_loading_operations);
        let has_lazy_setting = has_some_name(&loop_rule.lazy_loading_members);
        Self {
            check_name: CheckName::new(&loop_rule.check_name, &loop_rule.subject),
            query_operations: OperationList::new(listed_names, name_table, &loop_rule.query_operations),
            saving_operations: OperationList::new(listed_names, name_table, &loop_rule.saving_operations),
            key_operations: OperationList::new(listed_names, name_table, &loop_rule.key_operations),
            query_extensions: NamespaceMembers::of_extensions(listed_names, name_table, &loop_rule.query_extensions),
            helper_operations: to_name_set(name_table, &loop_rule.helper_operations),
            query_verbs: loop_rule.query_verbs.clone(),
            repository_endings: loop_rule.repository_endings.clone(),
            repository_verbs: loop_rule.repository_verbs.clone(),
            connection_types: listed_names.add_names(name_table, &loop_rule.connection_types),
            connection_members: to_name_set(name_table, &loop_rule.connection_members),
            immediate_call_words: loop_rule.immediate_call_words.clone(),
            cache_words: loop_rule.cache_words.clone(),
            cache_change_verbs: loop_rule.cache_change_verbs.clone(),
            entity_sources: listed_names.add_names(name_table, &loop_rule.entity_sources),
            lazy_entity_sources: listed_names.add_names(name_table, &loop_rule.lazy_entity_sources),
            loaded_relation_operations: to_name_set(name_table, &loop_rule.loaded_relation_operations),
            migration_types: listed_names.add_names(name_table, &loop_rule.migration_types),
            migration_folders: loop_rule.migration_folders.clone(),
            has_lazy_loading,
            has_lazy_setting,
            lazy_entities: HashSet::new(),
        }
    }
}

impl DatabaseReadLists {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, read_rule: &DatabaseReadRule) -> Self {
        Self {
            check_name: CheckName::new(&read_rule.check_name, &read_rule.subject),
            load_operations: OperationList::new(listed_names, name_table, &read_rule.load_operations),
            text_operations: OperationList::new(listed_names, name_table, &read_rule.text_operations),
            load_extensions: NamespaceMembers::of_extensions(listed_names, name_table, &read_rule.load_extensions),
            text_extensions: NamespaceMembers::of_extensions(listed_names, name_table, &read_rule.text_extensions),
        }
    }
}

impl BlockingRequestLists {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, blocking_rule: &BlockingRequestRule) -> Self {
        let handler_attributes = &blocking_rule.handler_attributes;
        Self {
            check_name: CheckName::new(&blocking_rule.check_name, &blocking_rule.subject),
            task_operations: to_name_set(name_table, &blocking_rule.task_operations),
            completion_members: to_name_set(name_table, &blocking_rule.completion_members),
            blocking_operations: OperationList::new(listed_names, name_table, &blocking_rule.blocking_operations),
            request_operations: to_name_set(name_table, &blocking_rule.request_operations),
            background_operations: OperationList::new(listed_names, name_table, &blocking_rule.background_operations),
            handler_types: listed_names.add_names(name_table, &blocking_rule.handler_types),
            handler_attributes: NamespaceMembers::of_attributes(listed_names, name_table, handler_attributes),
            middleware_names: to_name_set(name_table, &blocking_rule.middleware_names),
            middleware_parameter_types: listed_names.add_names(name_table, &blocking_rule.middleware_parameter_types),
            client_types: listed_names.add_names(name_table, &blocking_rule.client_types),
            startup_types: listed_names.add_names(name_table, &blocking_rule.startup_types),
        }
    }
}

impl FanOutLists {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, fan_out_rule: &FanOutRule) -> Self {
        Self {
            check_name: CheckName::new(&fan_out_rule.check_name, &fan_out_rule.subject),
            wait_operations: OperationList::new(listed_names, name_table, &fan_out_rule.wait_operations),
            map_operations: to_name_set(name_table, &fan_out_rule.map_operations),
            parallel_operations: OperationList::new(listed_names, name_table, &fan_out_rule.parallel_operations),
            limit_members: to_name_set(name_table, &fan_out_rule.limit_members),
            start_operations: OperationList::new(listed_names, name_table, &fan_out_rule.start_operations),
            semaphore_operations: OperationList::new(listed_names, name_table, &fan_out_rule.semaphore_operations),
        }
    }
}

impl PackageCallLists {
    /// Gives the names their indexes.
    fn new(listed_names: &mut ListedNames, name_table: &mut NameTable, call_rule: &PackageCallRule) -> Self {
        Self {
            check_name: CheckName::new(&call_rule.check_name, &call_rule.subject),
            operations: OperationList::new(listed_names, name_table, &call_rule.operations),
            extensions: NamespaceMembers::of_extensions(listed_names, name_table, &call_rule.extensions),
            attributes: NamespaceMembers::of_attributes(listed_names, name_table, &call_rule.attributes),
        }
    }
}
