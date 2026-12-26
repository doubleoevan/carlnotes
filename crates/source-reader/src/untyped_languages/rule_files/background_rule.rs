//! Holds the rule file of the code that runs outside a request as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Names the commands, the workers of a queue and the schedules.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct BackgroundRule {
    /// Lists the classes whose code runs outside a request.
    pub background_types: Vec<String>,
    /// Lists the attributes of a class whose code runs outside a request.
    pub background_attributes: Vec<String>,
    /// Lists the classes whose code runs on a queue.
    pub worker_types: Vec<String>,
    /// Lists the attributes of a class or a method whose code runs on a queue or on a schedule.
    pub worker_attributes: Vec<String>,
    /// Lists the calls that register a schedule or a consumer.
    pub worker_operations: Vec<TypeOperations>,
    /// Lists the functions that register a schedule.
    pub worker_functions: Vec<String>,
}
