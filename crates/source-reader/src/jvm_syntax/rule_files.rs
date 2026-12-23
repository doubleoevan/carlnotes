//! Reads the Java and Kotlin rule files as their lists of names. `linked_rules` gives each name its place.

use serde::Deserialize;

use crate::read_request::InspectionKind;
use crate::rules::{RuleError, parse_rule_file};

/// Holds the rule files that one inspection kind reads for Java and Kotlin files.
pub struct JvmRuleFiles {
    /// Holds what every kind's repository map reads.
    pub repository_map: RepositoryMapRule,
    /// Holds the Performance checks.
    pub performance_rule: Option<PerformanceRule>,
    /// Holds the coroutine functions of the Performance checks.
    pub coroutine_rule: Option<CoroutineRule>,
    /// Lists the Security checks.
    pub security_rules: Vec<OperandRule>,
}

impl JvmRuleFiles {
    /// Loads the rule files of an inspection kind.
    pub fn load(inspection_kind: InspectionKind) -> Result<Self, RuleError> {
        // parse every file, so an invalid file fails for every kind
        let performance_rule = parse_rule_file("performance/jvm/operations.yml")?;
        let coroutine_rule = parse_rule_file("performance/kotlin/operations.yml")?;
        let security_rules = parse_rule_file("security/jvm/operations.yml")?;
        let repository_map_path = "jvm/repositoryMap.yml";

        // keep the files that the kind reads
        let is_performance = inspection_kind == InspectionKind::Performance;
        let is_security = inspection_kind == InspectionKind::Security;
        Ok(Self {
            repository_map: parse_rule_file(repository_map_path)?.ok_or_else(|| RuleError {
                path: repository_map_path.to_owned(),
                reason: "no rule file has this path".to_owned(),
            })?,
            performance_rule: performance_rule.filter(|_| is_performance),
            coroutine_rule: coroutine_rule.filter(|_| is_performance),
            security_rules: security_rules.filter(|_| is_security).unwrap_or_default(),
        })
    }
}

/// Names a type, its operations and the chains of calls between a value of the type and an operation.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TypeOperations {
    /// Holds the type's full name.
    #[serde(rename = "type")]
    pub type_name: String,
    /// Lists the operations.
    #[serde(default)]
    pub operations: Vec<String>,
    /// Lists the chains as dotted call names. No chain stands for a call on the value itself, `*` for any number
    /// of calls.
    #[serde(default)]
    pub chains: Vec<String>,
    /// Counts a construction of the type as an operation.
    #[serde(default)]
    pub is_constructed: bool,
}

/// Holds what every inspection kind's repository map reads from Java and Kotlin files.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RepositoryMapRule {
    /// Lists the packages whose names a Java file uses with no import.
    pub java_default_packages: Vec<String>,
    /// Lists the packages whose names a Kotlin file uses with no import.
    pub kotlin_default_packages: Vec<String>,
    /// Lists the starts of the platform's own package names.
    pub platform_prefixes: Vec<String>,
    /// Lists the calls that keep a collection's element type.
    pub kept_element_operations: Vec<String>,
    /// Lists the repository types whose calls wait for their rows. A repository's first type argument names its
    /// entity.
    pub repository_types: Vec<String>,
    /// Lists the repository types that return their rows as a stream.
    pub stream_repository_types: Vec<String>,
    /// Lists the repository operations that return the entity.
    pub entity_results: Vec<String>,
    /// Lists the repository operations that return a collection of the entity.
    pub entity_list_results: Vec<String>,
    /// Names the collection type that those operations return.
    pub entity_list_type: String,
    /// Lists the annotations that register a route.
    pub route_annotation_types: Vec<String>,
    /// Lists the Kotlin functions whose call registers a route.
    pub route_functions: Vec<String>,
}

/// Holds the Performance checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PerformanceRule {
    /// Holds the check for a query that runs once for each element.
    pub loop_query: LoopQueryRule,
    /// Holds the check for a database read with no bound.
    pub database_read: DatabaseReadRule,
    /// Holds the check for a blocking call in a function that must not block.
    pub blocking_request: BlockingRequestRule,
    /// Holds the check for tasks started with no limit.
    pub fan_out: FanOutRule,
    /// Holds the check for a call to a model.
    pub model_call: OperationRule,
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
    /// Lists the calls whose lambda runs once for each element.
    pub per_element_operations: Vec<String>,
    /// Lists the calls whose lambda runs once for each element only on a value that holds many elements.
    pub many_value_operations: Vec<String>,
    /// Lists the types of a value that holds one result.
    pub single_value_types: Vec<String>,
    /// Lists the repository operations that take every element in one call.
    pub batch_operations: Vec<String>,
    /// Lists the operations that run a query.
    pub query_operations: Vec<TypeOperations>,
    /// Lists the annotations of a type that maps to database rows.
    pub entity_types: Vec<String>,
    /// Lists the annotations of a relation that loads on its first read.
    pub lazy_relation_types: Vec<String>,
    /// Lists the annotations of a relation that loads with its owner.
    pub eager_relation_types: Vec<String>,
    /// Lists the annotations of a relation that loads for many owners in one query.
    pub batched_relation_types: Vec<String>,
    /// Lists the annotations of a repository method that fetches relations with its rows.
    pub fetching_types: Vec<String>,
    /// Lists the annotations whose query text can fetch relations.
    pub query_text_types: Vec<String>,
}

/// Holds the check for a database read with no bound.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DatabaseReadRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the repository operations that read every row.
    pub finder_operations: Vec<String>,
    /// Lists the words that a derived query's name starts with.
    pub derived_prefixes: Vec<String>,
    /// Lists the words that limit a derived query's rows.
    pub limiting_words: Vec<String>,
    /// Lists the types of an argument that limits the rows.
    pub bound_types: Vec<String>,
    /// Lists the result types that hold every row in memory.
    pub collection_types: Vec<String>,
    /// Lists the result types that read row by row.
    pub stream_types: Vec<String>,
    /// Lists the operations that hold every row of a stream in memory.
    pub collect_operations: Vec<String>,
    /// Lists the operations that make a query.
    pub query_create_operations: Vec<TypeOperations>,
    /// Lists the types of a query.
    pub query_types: Vec<String>,
    /// Lists the query operations that read every row.
    pub query_read_operations: Vec<String>,
    /// Lists the query operations that limit the rows.
    pub query_limit_operations: Vec<String>,
}

/// Holds the check for a blocking call in a function that must not block.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlockingRequestRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the return types of a function that must not block its thread.
    pub reactive_types: Vec<String>,
    /// Lists the operations that block their thread.
    pub blocking_operations: Vec<TypeOperations>,
}

/// Holds the check for tasks started with no limit.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FanOutRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations that start a task.
    pub start_operations: Vec<TypeOperations>,
    /// Lists the operations that give a task to an executor.
    pub submit_operations: Vec<String>,
    /// Lists the operations that make an executor with no thread limit.
    pub unlimited_executor_operations: Vec<TypeOperations>,
    /// Lists the operations that start a thread with no limit.
    pub thread_operations: Vec<TypeOperations>,
    /// Lists the types whose use limits the tasks in flight.
    pub semaphore_types: Vec<String>,
    /// Lists the operations that split a collection into chunks.
    pub chunk_operations: Vec<String>,
    /// Lists the operations that make a collection from the elements that the call writes.
    pub literal_collection_operations: Vec<String>,
}

/// Holds a check whose every listed operation is a candidate.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the operations.
    pub operations: Vec<TypeOperations>,
}

/// Holds the check for a registered worker.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkerQueueRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Lists the annotations of a registered worker.
    pub annotation_types: Vec<String>,
    /// Lists the operations that register a worker.
    pub operations: Vec<TypeOperations>,
}

/// Holds the coroutine functions of the Kotlin Performance checks.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CoroutineRule {
    /// Lists the functions whose lambda runs as a coroutine.
    pub coroutine_builders: Vec<String>,
    /// Lists the functions whose lambda runs on the dispatcher that the call names.
    pub dispatched_functions: Vec<String>,
    /// Lists the functions whose lambda can block its thread.
    pub interruptible_functions: Vec<String>,
    /// Lists the functions whose call blocks its thread.
    pub blocking_functions: Vec<String>,
    /// Lists the functions whose call starts a coroutine.
    pub start_functions: Vec<String>,
    /// Lists the operations that hold every row of a stream in memory in a Kotlin file.
    pub collect_operations: Vec<String>,
}

/// Holds a Security check. An operation is a candidate only if an operand can change.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperandRule {
    /// Names the check.
    pub check_name: String,
    /// Names the subject that the check belongs to.
    pub subject: String,
    /// Reads the first operand alone. The operands after it are bound values.
    #[serde(default)]
    pub is_first_operand_only: bool,
    /// Lists the operations.
    pub operations: Vec<TypeOperations>,
    /// Lists the Kotlin functions whose call is a candidate.
    #[serde(default)]
    pub functions: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_the_lists_of_each_kind() {
        let performance_files = JvmRuleFiles::load(InspectionKind::Performance).unwrap();
        let performance_rule = performance_files.performance_rule.unwrap();
        assert_eq!(performance_rule.loop_query.check_name, "loopQuery");
        assert_eq!(performance_rule.database_read.check_name, "unboundedRead");
        assert_eq!(performance_rule.fan_out.subject, "concurrencyAndJobs");
        assert!(performance_files.coroutine_rule.is_some());
        assert!(performance_files.security_rules.is_empty());

        // read the Security checks for Security alone
        let security_files = JvmRuleFiles::load(InspectionKind::Security).unwrap();
        let check_names: Vec<_> = security_files
            .security_rules
            .iter()
            .map(|operand_rule| operand_rule.check_name.as_str())
            .collect();
        assert_eq!(
            check_names,
            [
                "shellCommand",
                "dynamicCode",
                "rawQuery",
                "rawHtml",
                "fileSystemPath",
                "requestUrl"
            ],
        );
        assert!(security_files.performance_rule.is_none());

        // read the repository map's lists for every kind
        let quality_files = JvmRuleFiles::load(InspectionKind::Quality).unwrap();
        let repository_types = &quality_files.repository_map.repository_types;
        assert!(repository_types.iter().any(|name| name.ends_with(".JpaRepository")));
        assert!(quality_files.performance_rule.is_none() && quality_files.security_rules.is_empty());
    }
}
