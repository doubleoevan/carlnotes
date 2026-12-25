//! Holds the lists of the Java and Kotlin Performance checks with the index of each name.

use crate::jvm_syntax::rule_files::{CoroutineRule, PerformanceRule};
use crate::name_table::NameTable;
use crate::typed_languages::linked_rules::{CheckName, ListedNames, NameSet, OperationList, to_name_set};

/// Holds the Performance checks with the index of each name.
#[derive(Debug)]
pub struct PerformanceLists {
    /// Names the check for a query that runs once for each element.
    pub loop_query: CheckName,
    /// Lists the calls whose lambda runs once for each element.
    pub per_element_operations: NameSet,
    /// Lists the calls whose lambda runs once for each element only on a value that holds many elements.
    pub many_value_operations: NameSet,
    /// Lists the types of a value that holds one result.
    pub single_value_types: NameSet,
    /// Lists the repository operations that take every element in one call.
    pub batch_operations: NameSet,
    /// Lists the operations that run a query.
    pub query_operations: OperationList,
    /// Lists the annotations of a type that maps to database rows.
    pub entity_types: NameSet,
    /// Lists the annotations of a relation that loads on its first read.
    pub lazy_relation_types: NameSet,
    /// Lists the annotations of a relation that loads with its owner.
    pub eager_relation_types: NameSet,
    /// Lists the annotations of a relation that loads for many owners in one query.
    pub batched_relation_types: NameSet,
    /// Lists the annotations of a repository method that fetches relations with its rows.
    pub fetching_types: NameSet,
    /// Lists the annotations whose query text can fetch relations.
    pub query_text_types: NameSet,

    /// Names the check for a database read with no bound.
    pub database_read: CheckName,
    /// Lists the repository operations that read every row.
    pub finder_operations: NameSet,
    /// Lists the words that a derived query's name starts with.
    pub derived_prefixes: Vec<String>,
    /// Lists the words that limit a derived query's rows.
    pub limiting_words: Vec<String>,
    /// Lists the types of an argument that limits the rows.
    pub bound_types: NameSet,
    /// Lists the result types that hold every row in memory.
    pub collection_types: NameSet,
    /// Lists the result types that read row by row.
    pub stream_types: NameSet,
    /// Lists the operations that hold every row of a stream in memory in a Java file.
    pub collect_operations: NameSet,
    /// Lists the operations that hold every row of a stream in memory in a Kotlin file.
    pub kotlin_collect_operations: NameSet,
    /// Lists the operations that make a query.
    pub query_create_operations: OperationList,
    /// Lists the types of a query.
    pub query_types: NameSet,
    /// Lists the query operations that read every row.
    pub query_read_operations: NameSet,
    /// Lists the query operations that limit the rows.
    pub query_limit_operations: NameSet,

    /// Names the check for a blocking call in a function that must not block.
    pub blocking_request: CheckName,
    /// Lists the return types of a function that must not block its thread.
    pub reactive_types: NameSet,
    /// Lists the operations that block their thread.
    pub blocking_operations: OperationList,

    /// Names the check for tasks started with no limit.
    pub fan_out: CheckName,
    /// Lists the operations that start a task.
    pub start_operations: OperationList,
    /// Lists the operations that give a task to an executor.
    pub submit_operations: NameSet,
    /// Lists the operations that make an executor with no thread limit.
    pub unlimited_executor_operations: OperationList,
    /// Lists the operations that start a thread with no limit.
    pub thread_operations: OperationList,
    /// Lists the types whose use limits the tasks in flight.
    pub semaphore_types: NameSet,
    /// Lists the operations that split a collection into chunks.
    pub chunk_operations: NameSet,
    /// Lists the operations that make a collection from the elements that the call writes.
    pub literal_collection_operations: NameSet,

    /// Names the check for a call to a model.
    pub model_call: CheckName,
    /// Lists the operations that ask a model.
    pub model_operations: OperationList,

    /// Names the check for a registered worker.
    pub worker_queue: CheckName,
    /// Lists the annotations of a registered worker.
    pub worker_annotation_types: NameSet,
    /// Lists the operations that register a worker.
    pub worker_operations: OperationList,

    /// Lists the Kotlin functions whose lambda runs as a coroutine.
    pub coroutine_builders: NameSet,
    /// Lists the Kotlin functions whose lambda runs on the dispatcher that the call names.
    pub dispatched_functions: NameSet,
    /// Lists the Kotlin functions whose lambda can block its thread.
    pub interruptible_functions: NameSet,
    /// Lists the Kotlin functions whose call blocks its thread.
    pub blocking_functions: NameSet,
    /// Lists the Kotlin functions whose call starts a coroutine.
    pub start_functions: NameSet,
}

impl PerformanceLists {
    /// Gives every name of the Performance rule files its index.
    pub(super) fn new(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        performance_rule: &PerformanceRule,
        coroutine_rule: Option<&CoroutineRule>,
    ) -> Self {
        let PerformanceRule {
            loop_query,
            database_read,
            blocking_request,
            fan_out,
            model_call,
            worker_queue,
        } = performance_rule;
        let mut add_functions = |function_names: fn(&CoroutineRule) -> &Vec<String>| {
            coroutine_rule.map_or_else(NameSet::default, |coroutine_rule| {
                listed_names.add_names(name_table, function_names(coroutine_rule))
            })
        };

        // read the coroutine functions before the lists that borrow the listed names again
        let coroutine_builders = add_functions(|coroutine_rule| &coroutine_rule.coroutine_builders);
        let dispatched_functions = add_functions(|coroutine_rule| &coroutine_rule.dispatched_functions);
        let interruptible_functions = add_functions(|coroutine_rule| &coroutine_rule.interruptible_functions);
        let blocking_functions = add_functions(|coroutine_rule| &coroutine_rule.blocking_functions);
        let start_functions = add_functions(|coroutine_rule| &coroutine_rule.start_functions);

        // read the operations that collect a flow by their names alone
        let kotlin_collect_operations = coroutine_rule.map_or_else(NameSet::default, |coroutine_rule| {
            to_name_set(name_table, &coroutine_rule.collect_operations)
        });
        Self {
            loop_query: CheckName::new(&loop_query.check_name, &loop_query.subject),
            per_element_operations: to_name_set(name_table, &loop_query.per_element_operations),
            many_value_operations: to_name_set(name_table, &loop_query.many_value_operations),
            single_value_types: listed_names.add_names(name_table, &loop_query.single_value_types),
            batch_operations: to_name_set(name_table, &loop_query.batch_operations),
            query_operations: OperationList::new(listed_names, name_table, &loop_query.query_operations),
            entity_types: listed_names.add_names(name_table, &loop_query.entity_types),
            lazy_relation_types: listed_names.add_names(name_table, &loop_query.lazy_relation_types),
            eager_relation_types: listed_names.add_names(name_table, &loop_query.eager_relation_types),
            batched_relation_types: listed_names.add_names(name_table, &loop_query.batched_relation_types),
            fetching_types: listed_names.add_names(name_table, &loop_query.fetching_types),
            query_text_types: listed_names.add_names(name_table, &loop_query.query_text_types),

            database_read: CheckName::new(&database_read.check_name, &database_read.subject),
            finder_operations: to_name_set(name_table, &database_read.finder_operations),
            derived_prefixes: database_read.derived_prefixes.clone(),
            limiting_words: database_read.limiting_words.clone(),
            bound_types: listed_names.add_names(name_table, &database_read.bound_types),
            collection_types: listed_names.add_names(name_table, &database_read.collection_types),
            stream_types: listed_names.add_names(name_table, &database_read.stream_types),
            collect_operations: to_name_set(name_table, &database_read.collect_operations),
            kotlin_collect_operations,
            query_create_operations: OperationList::new(
                listed_names,
                name_table,
                &database_read.query_create_operations,
            ),
            query_types: listed_names.add_names(name_table, &database_read.query_types),
            query_read_operations: to_name_set(name_table, &database_read.query_read_operations),
            query_limit_operations: to_name_set(name_table, &database_read.query_limit_operations),

            blocking_request: CheckName::new(&blocking_request.check_name, &blocking_request.subject),
            reactive_types: listed_names.add_names(name_table, &blocking_request.reactive_types),
            blocking_operations: OperationList::new(listed_names, name_table, &blocking_request.blocking_operations),

            fan_out: CheckName::new(&fan_out.check_name, &fan_out.subject),
            start_operations: OperationList::new(listed_names, name_table, &fan_out.start_operations),
            submit_operations: to_name_set(name_table, &fan_out.submit_operations),
            unlimited_executor_operations: OperationList::new(
                listed_names,
                name_table,
                &fan_out.unlimited_executor_operations,
            ),
            thread_operations: OperationList::new(listed_names, name_table, &fan_out.thread_operations),
            semaphore_types: listed_names.add_names(name_table, &fan_out.semaphore_types),
            chunk_operations: to_name_set(name_table, &fan_out.chunk_operations),
            literal_collection_operations: to_name_set(name_table, &fan_out.literal_collection_operations),

            model_call: CheckName::new(&model_call.check_name, &model_call.subject),
            model_operations: OperationList::new(listed_names, name_table, &model_call.operations),

            worker_queue: CheckName::new(&worker_queue.check_name, &worker_queue.subject),
            worker_annotation_types: listed_names.add_names(name_table, &worker_queue.annotation_types),
            worker_operations: OperationList::new(listed_names, name_table, &worker_queue.operations),

            coroutine_builders,
            dispatched_functions,
            interruptible_functions,
            blocking_functions,
            start_functions,
        }
    }
}
