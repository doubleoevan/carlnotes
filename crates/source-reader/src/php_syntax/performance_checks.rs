//! Lists the Performance candidates of one PHP file from its operations, its classes and its attributes.
//!
//! A type or a function counts only through a declaration, an import or its full name. An operation of a value with no
//! known type is a candidate only if it gets the text of a query.

// how often a loop or a closure runs its code, then the checks for queries, work that starts at once and requests, and
// what the loops of a file call
mod called_methods;
mod concurrent_starts;
mod database_checks;
mod repeating_contexts;
mod request_checks;

use std::collections::{HashMap, HashSet};

use crate::called_queries::CalledQueries;
use crate::linked_checks::{CheckName, FoundCandidate};
use crate::name_table::FactId;
use crate::php_syntax::facts::AttributeTarget;
use crate::php_syntax::known_values::KnownValueReader;
use crate::php_syntax::linked_rules::PerformanceLists;
use crate::php_syntax::name_roles::{AttributeRole, ClassRoles};
use crate::php_syntax::performance_checks::called_methods::QueryLines;
use crate::php_syntax::performance_checks::repeating_contexts::RunFrequency;
use crate::php_syntax::used_operations::UsedOperation;
use crate::php_syntax::value_typing::FileTyping;
use crate::type_ref::TypeRef;

/// Reads the Performance candidates of one file.
struct PerformanceReader<'typing, 'link, 'read> {
    /// Types the file's values.
    file_typing: &'typing FileTyping<'link, 'read>,
    /// Holds the Performance lists.
    performance_lists: &'link PerformanceLists,
    /// Reads the values that the code fixes.
    known_value_reader: KnownValueReader<'link, 'read>,
    /// Says how often each loop and each closure runs its code.
    run_frequencies: Vec<RunFrequency>,
    /// Lists the classes and the methods that an attribute moves out of a request.
    background_targets: Vec<AttributeTarget>,
    /// Counts the calls of the file that load each relation.
    loading_call_counts: HashMap<&'link str, usize>,
    /// Holds each function that limits the rows of a query somewhere.
    limiting_functions: HashSet<FactId>,
    /// Holds each relation that a function checks a row for, by the function and the relation.
    checked_relations: HashSet<(FactId, FactId)>,
    /// Holds each lazy relation that a loop already has a candidate for, by the loop, the class and the relation.
    found_relations: HashSet<(FactId, TypeRef, FactId)>,
    /// Counts the closures of pools whose loops the reader has looked for.
    searched_closure_count: usize,
    /// Holds the line of the first query of each function.
    query_lines: QueryLines,
    /// Holds the queries and the calls in loops of every file so far.
    called_queries: &'typing mut CalledQueries,
    /// Lists the candidates in the order of the operations.
    found_candidates: Vec<FoundCandidate<'link>>,
}

/// Lists the Performance candidates of one file, and writes down its queries and its calls in loops.
pub fn list_performance_candidates<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operations: &[UsedOperation],
    performance_lists: &'link PerformanceLists,
    called_queries: &mut CalledQueries,
) -> Vec<FoundCandidate<'link>> {
    let mut performance_reader = PerformanceReader {
        file_typing,
        performance_lists,
        known_value_reader: KnownValueReader::new(
            file_typing.link_index,
            file_typing.linked_file,
            file_typing.file_facts,
        ),
        run_frequencies: Vec::new(),
        background_targets: Vec::new(),
        loading_call_counts: HashMap::new(),
        limiting_functions: HashSet::new(),
        checked_relations: HashSet::new(),
        found_relations: HashSet::new(),
        searched_closure_count: 0,
        query_lines: QueryLines::new(),
        called_queries,
        found_candidates: Vec::new(),
    };

    // read the attributes, the loops, the loaded relations and the limits before the operations
    performance_reader.read_attributes();
    performance_reader.read_run_frequencies();
    performance_reader.read_loaded_relation_names(used_operations);
    performance_reader.read_row_limits(used_operations);

    // read the operations and then the functions that run a query
    for used_operation in used_operations {
        performance_reader.read_operation(used_operation);
    }
    performance_reader.add_querying_functions(used_operations);
    performance_reader.found_candidates
}

impl<'link> PerformanceReader<'_, 'link, '_> {
    /// Reads the candidates of one operation.
    fn read_operation(&mut self, used_operation: &UsedOperation) {
        // leave out code that sets up a database. a migration runs once, and a seeder and a factory fill a database for
        // development or for tests
        let outer_roles = self.file_typing.find_outer_roles(used_operation.php_operation.function);
        if outer_roles.has(ClassRoles::SETS_UP_DATABASE) {
            return;
        }

        // add a call to an AI model
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        if used_operation.is_listed(file_typing, &performance_lists.model_operations) {
            self.add_candidate(&performance_lists.model_call, used_operation);
        }

        // add a query for each element and a read of every row
        let has_query = used_operation.runs_query(file_typing);
        self.read_called_query(used_operation, has_query);
        if self.is_loop_query(used_operation, has_query) {
            self.add_candidate(&performance_lists.loop_query, used_operation);
        }
        if self.reads_every_row(used_operation) {
            self.add_candidate(&performance_lists.database_read, used_operation);
        }

        // add work that starts at once and a call that a request waits for
        if self.starts_unlimited_work(used_operation) {
            self.add_candidate(&performance_lists.fan_out, used_operation);
        }
        if self.is_blocking_call(used_operation) && self.is_request_code(used_operation, outer_roles) {
            self.add_candidate(&performance_lists.blocking_request, used_operation);
        }
    }

    /// Adds a candidate of a check at an operation's line.
    fn add_candidate(&mut self, check_name: &'link CheckName, used_operation: &UsedOperation) {
        self.found_candidates.push(FoundCandidate::new(
            used_operation.php_operation.line,
            check_name,
            used_operation.describe_operation(self.file_typing),
        ));
    }

    /// Keeps the classes and the methods that an attribute moves out of a request.
    fn read_attributes(&mut self) {
        let link_index = self.file_typing.link_index;
        for php_attribute in &self.file_typing.file_facts.attributes {
            let attribute_name = link_index.lower_name(php_attribute.class_name);
            let attribute_role = link_index.linked_rules.attribute_role(attribute_name);

            // keep the target of a worker or a command, which runs with no request
            if matches!(attribute_role, Some(AttributeRole::Worker | AttributeRole::Background)) {
                self.background_targets.push(php_attribute.target);
            }
        }
    }
}
