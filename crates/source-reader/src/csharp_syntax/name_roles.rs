//! Holds the names that the walk of a C# file acts on, each with what it means to the walk.

use serde::Deserialize;

use crate::csharp_syntax::name_marks::NameMarks;
use crate::name_table::{FactId, SharedNames};
use crate::rules::{RuleError, parse_rule_file};

/// Holds the path of the rule file.
const REPOSITORY_MAP_PATH: &str = "csharp/repositoryMap.yml";

/// Starts a name that the code writes from the outermost namespace.
const GLOBAL_PREFIX: &str = "global::";

/// Marks a call that registers a route.
pub(super) const ROUTE_CALL: u16 = 1;

/// Marks an attribute that registers a route.
pub(super) const ROUTE_ATTRIBUTE: u16 = 1 << 1;

/// Marks a call that starts or schedules a job.
pub(super) const JOB_CALL: u16 = 1 << 2;

/// Marks an attribute that starts or schedules a job.
pub(super) const JOB_ATTRIBUTE: u16 = 1 << 3;

/// Marks a call that runs a query.
pub(super) const QUERY_CALL: u16 = 1 << 4;

/// Marks a member whose new value a check reads.
pub(super) const WRITTEN_MEMBER: u16 = 1 << 5;

/// Marks a member whose read a check reads.
pub(super) const READ_MEMBER: u16 = 1 << 6;

/// Marks a type whose cast creates a value that a check reads.
pub(super) const CREATING_CAST: u16 = 1 << 7;

/// Marks a call that shows, in the condition of a loop, that the loop walks no rows.
pub(super) const NO_ROWS_CALL: u16 = 1 << 8;

/// Marks a call that loads a relation of an entity.
pub(super) const RELATION_LOADER: u16 = 1 << 9;

/// Marks a call that returns a relation of an entity.
pub(super) const RELATION_READER: u16 = 1 << 15;

/// Marks a member that shows, in the condition of a loop, that the loop walks no rows.
pub(super) const NO_ROWS_MEMBER: u16 = 1 << 10;

/// Marks a call that waits for several tasks.
pub(super) const JOINING_CALL: u16 = 1 << 11;

/// Marks a call that returns the task that it is called on.
pub(super) const SAME_TASK_CALL: u16 = 1 << 12;

/// Marks a type such as `HttpClient`. A check asks whether a member keeps a new object of the type.
pub(super) const STORED_TYPE: u16 = 1 << 13;

/// Marks a member whose new value only a Security check reads.
pub(super) const SECURITY_MEMBER: u16 = 1 << 14;

/// Lists the names of the rule file.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RepositoryMapRule {
    /// Lists the calls that register a route.
    route_calls: Vec<String>,
    /// Lists the attributes that register a route.
    route_attributes: Vec<String>,
    /// Lists the calls that start or schedule a job.
    job_calls: Vec<String>,
    /// Lists the attributes that start or schedule a job.
    job_attributes: Vec<String>,
    /// Lists the calls that run a query.
    query_calls: Vec<String>,
    /// Lists the members whose new values a check reads.
    written_members: Vec<String>,
    /// Lists the members whose new values only a Security check reads.
    security_members: Vec<String>,
    /// Lists the types whose new values count as kept if a member holds them.
    stored_types: Vec<String>,
    /// Lists the members whose reads a check reads.
    read_members: Vec<String>,
    /// Lists the types whose casts create a value that a check reads.
    creating_casts: Vec<String>,
    /// Lists the calls in the condition of a loop that walks no rows.
    no_rows_calls: Vec<String>,
    /// Lists the members in the condition of a loop that walks no rows.
    no_rows_members: Vec<String>,
    /// Lists the words in the condition of a loop that tries again.
    retry_words: Vec<String>,
    /// Lists the calls that wait for several tasks.
    joining_calls: Vec<String>,
    /// Lists the calls that return the task that they are called on.
    same_task_calls: Vec<String>,
    /// Lists the calls that load a relation of an entity.
    relation_loaders: Vec<String>,
    /// Lists the calls that return a relation of an entity.
    relation_readers: Vec<String>,
    /// Lists the full names of the attributes that mark a relation of an entity.
    relation_attributes: Vec<String>,
}

/// Holds what each listed name means to the walk, by the name's index among the names of the C# files.
#[derive(Debug, Default)]
pub struct NameRoles {
    /// Holds the marks of the listed names.
    name_marks: NameMarks,
    /// Lists the words in the condition of a loop that tries again, in lower case.
    retry_words: Vec<String>,
    /// Lists the full names of the attributes that mark a relation of an entity.
    relation_attributes: Vec<String>,
}

impl NameRoles {
    /// Loads the rule file and gives its names the first indexes among the names of the C# files.
    pub fn load(csharp_names: &SharedNames) -> Result<Self, RuleError> {
        let repository_map_rule: RepositoryMapRule =
            parse_rule_file(REPOSITORY_MAP_PATH)?.ok_or_else(|| RuleError {
                path: REPOSITORY_MAP_PATH.to_owned(),
                reason: "no rule file has this path".to_owned(),
            })?;
        let marked_lists = [
            (repository_map_rule.route_calls, ROUTE_CALL),
            (repository_map_rule.route_attributes, ROUTE_ATTRIBUTE),
            (repository_map_rule.job_calls, JOB_CALL),
            (repository_map_rule.job_attributes, JOB_ATTRIBUTE),
            (repository_map_rule.query_calls, QUERY_CALL),
            (repository_map_rule.written_members, WRITTEN_MEMBER),
            (repository_map_rule.security_members, SECURITY_MEMBER),
            (repository_map_rule.stored_types, STORED_TYPE),
            (repository_map_rule.read_members, READ_MEMBER),
            (repository_map_rule.creating_casts, CREATING_CAST),
            (repository_map_rule.no_rows_calls, NO_ROWS_CALL),
            (repository_map_rule.no_rows_members, NO_ROWS_MEMBER),
            (repository_map_rule.joining_calls, JOINING_CALL),
            (repository_map_rule.same_task_calls, SAME_TASK_CALL),
            (repository_map_rule.relation_loaders, RELATION_LOADER),
            (repository_map_rule.relation_readers, RELATION_READER),
        ];

        // add the mark of each list to its names. a name can stand on several lists
        let mut name_roles = Self {
            name_marks: NameMarks::default(),
            retry_words: repository_map_rule.retry_words,
            relation_attributes: repository_map_rule.relation_attributes,
        };
        for (listed_names, name_mark) in marked_lists {
            for listed_name in listed_names {
                name_roles.name_marks.add(csharp_names.intern(&listed_name), name_mark);
            }
        }
        Ok(name_roles)
    }

    /// Says whether an attribute marks a relation that loads on its first read. The code writes its full name.
    pub(super) fn is_relation_attribute(&self, attribute_name: &str) -> bool {
        let full_name = attribute_name.strip_prefix(GLOBAL_PREFIX).unwrap_or(attribute_name);
        self.relation_attributes
            .iter()
            .any(|listed_name| listed_name == full_name)
    }

    /// Says whether the condition of a loop counts how often the code tried, as `attempt < MaxAttempts` does.
    pub(super) fn is_attempt_count(&self, condition_text: &str) -> bool {
        let lower_text = condition_text.to_ascii_lowercase();
        self.retry_words
            .iter()
            .any(|retry_word| lower_text.contains(retry_word))
    }

    /// Says whether a name has a mark.
    pub(super) fn has_mark(&self, name_id: FactId, name_mark: u16) -> bool {
        self.name_marks.has_any_mark(name_id, name_mark)
    }
}
