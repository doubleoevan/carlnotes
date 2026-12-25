//! Finds the operations that run a query for each element of a loop or a lambda and the operations that read every row.

use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{Expression, FactId, OperationFact, to_operation_index};
use crate::typed_languages::linked_rules::NameSet;
use crate::typed_languages::performance_checks::PerformanceReader;
use crate::typed_languages::project_types::{MEMBER_BOUNDED, MEMBER_FETCHES_RELATIONS, MEMBER_LAZY_RELATION};

/// Names the word of a derived query that drops equal rows. A limiting word can follow it.
const DISTINCT_WORD: &str = "Distinct";

/// Names the word that the property names of a derived query follow.
const PROPERTIES_WORD: &str = "By";

/// Says what a repository read returns.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum ReadResult {
    /// Limits its rows or reads nothing that a check counts.
    Limited,
    /// Holds every row in memory.
    Collection,
    /// Reads row by row until the code collects the rows.
    Stream,
}

impl PerformanceReader<'_, '_, '_> {
    /// Says whether an operation inside a loop runs a query. A call on a repository does unless the operation takes
    /// every element in one call. Any other operation does if the operation is a listed query operation or a read of a
    /// lazy relation.
    pub(super) fn is_loop_query(&mut self, used_operation: &UsedOperation) -> bool {
        let performance_lists = self.performance_lists;
        let operation_name = &used_operation.operation_fact.name;
        if used_operation.is_call && self.is_repository(used_operation.operation_resolution.receiver_type) {
            return !performance_lists.batch_operations.contains(operation_name);
        }
        used_operation.is_listed(&performance_lists.query_operations) || self.is_lazy_read(used_operation)
    }

    /// Says whether an operation reads a lazy relation of an element. A read that only takes the related entity's id
    /// runs no query. Neither does a read of a relation that the element's query already fetched.
    fn is_lazy_read(&mut self, used_operation: &UsedOperation) -> bool {
        let file_facts = self.file_typing.file_facts();

        // only a read of a lazy relation counts. a read that only takes the related entity's id runs no query
        let found_member = used_operation.operation_resolution.found_member;
        let is_relation_read =
            found_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_LAZY_RELATION != 0);
        if !is_relation_read || used_operation.operation_fact.is_id_read {
            return false;
        }

        // ponytail: an element counts only through a loop variable or a lambda's parameter. an element that an
        // iterator returns inside a `while` loop is missed. follow `next()` if a real repository loops that way
        let receiver_id = used_operation.operation_fact.receiver;
        let is_element = self.file_typing.has_origin(receiver_id, |_, origin_id| {
            matches!(file_facts.expression(origin_id), Expression::Element(_))
        });

        // count the read of an element unless a query method fetched the element with its relations
        let is_fetched = self.file_typing.has_origin(receiver_id, |file_typing, origin_id| {
            let origin_member = to_operation_index(origin_id)
                .and_then(|operation_index| file_typing.resolve_operation(operation_index).found_member);
            origin_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_FETCHES_RELATIONS != 0)
        });
        is_element && !is_fetched
    }

    /// Says whether an operation reads every row of a repository as a collection or as a stream. Any other operation
    /// limits its rows or reads nothing that a check counts.
    pub(super) fn find_read_result(&mut self, used_operation: &UsedOperation) -> ReadResult {
        // only a call on a repository reads rows
        let performance_lists = self.performance_lists;
        let link_index = self.file_typing.link_index();
        let receiver_type = used_operation.operation_resolution.receiver_type;
        if !used_operation.is_call || !self.is_repository(receiver_type) {
            return ReadResult::Limited;
        }

        // a read of every row is a listed operation or a derived query that a declared type of the read declares
        let method_name = used_operation.operation_fact.name;
        let declared_method = used_operation
            .operation_resolution
            .found_member
            .filter(|found_member| found_member.type_member.is_method());
        let is_listed_read = performance_lists.finder_operations.contains(&method_name);
        let is_derived_read =
            declared_method.is_some() && self.is_unlimited_derived_query(link_index.name_table.text(method_name));

        // a parameter of the declared method or an argument of the call can limit the rows. a listed read can also be
        // limited by an argument with no known type
        let is_bounded = declared_method
            .is_some_and(|found_member| found_member.type_member.flags & MEMBER_BOUNDED != 0)
            || self.has_bounding_argument(&used_operation.operation_fact)
            || (is_listed_read && self.has_untyped_argument(&used_operation.operation_fact));
        if is_bounded || !(is_listed_read || is_derived_read) {
            return ReadResult::Limited;
        }

        // an inherited read returns what the repository's kind returns
        let Some(declared_method) = declared_method else {
            let stream_repository_types = &link_index.linked_rules.stream_repository_types;
            let is_stream =
                self.has_listed_type(receiver_type, |type_name| stream_repository_types.contains(type_name));

            // a repository of streams returns its rows as a stream
            return if is_stream {
                ReadResult::Stream
            } else {
                ReadResult::Collection
            };
        };

        // a declared read returns the declared type of its method
        let declared_result = declared_method.type_member.value_type;
        let returns_type = |listed_types: &NameSet| {
            self.has_listed_type(declared_result, |type_name| listed_types.contains(type_name))
        };

        // a method with any other declared type reads nothing that a check counts
        if returns_type(&performance_lists.stream_types) {
            ReadResult::Stream
        } else if returns_type(&performance_lists.collection_types) {
            ReadResult::Collection
        } else {
            ReadResult::Limited
        }
    }

    /// Says whether a method's name is a derived query that names no limit. `findByStatus` is one and
    /// `findTop10ByStatus` is not.
    fn is_unlimited_derived_query(&self, method_name: &str) -> bool {
        // take the name after a listed prefix. only a name with `By` after the prefix is a derived query
        let performance_lists = self.performance_lists;
        let derived_prefixes = performance_lists.derived_prefixes.iter();
        let Some(after_prefix) = derived_prefixes
            .filter_map(|query_prefix| method_name.strip_prefix(query_prefix.as_str()))
            .find(|after_prefix| after_prefix.contains(PROPERTIES_WORD))
        else {
            return false;
        };

        // the subject sits before `By` and the properties follow `By`.
        // a derived query has a subject and properties that are empty or start with a capital letter
        let (query_subject, query_properties) = after_prefix.split_once(PROPERTIES_WORD).unwrap_or((after_prefix, ""));
        let is_derived = (query_subject.is_empty() || starts_with_uppercase(query_subject))
            && (query_properties.is_empty() || starts_with_uppercase(query_properties));

        // a limiting word starts the subject and ends before a number, a capitalized name or `By`
        let limited_subject = query_subject.strip_prefix(DISTINCT_WORD).unwrap_or(query_subject);
        let is_limited = performance_lists.limiting_words.iter().any(|limiting_word| {
            limited_subject
                .strip_prefix(limiting_word.as_str())
                .is_some_and(|after_word| !after_word.starts_with(|character: char| character.is_lowercase()))
        });
        is_derived && !is_limited
    }

    /// Says whether an argument of a read is a value of a type that limits the rows.
    fn has_bounding_argument(&mut self, operation_fact: &OperationFact) -> bool {
        let performance_lists = self.performance_lists;
        self.file_typing
            .file_facts()
            .list_arguments(operation_fact)
            .iter()
            .any(|argument_id| {
                // check the value that the argument's chain of calls starts at
                let (argument_root, _) = self.file_typing.find_root(*argument_id);
                self.has_listed_type(argument_root, |type_name| {
                    performance_lists.bound_types.contains(type_name)
                })
            })
    }

    /// Says whether an argument of a read is a value with no known type.
    fn has_untyped_argument(&mut self, operation_fact: &OperationFact) -> bool {
        let mut argument_ids = self.file_typing.file_facts().list_arguments(operation_fact).iter();
        argument_ids.any(|argument_id| self.file_typing.find_root(*argument_id).0.base_type.is_none())
    }

    /// Adds the candidate of a stream of every row that this operation collects into memory. The candidate sits at the
    /// line of the read.
    pub(super) fn read_collected_stream(&mut self, used_operation: &UsedOperation) {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);

        // read the operations that collect a stream in the file's language
        let collect_operations = if file_facts.is_kotlin() {
            &performance_lists.kotlin_collect_operations
        } else {
            &performance_lists.collect_operations
        };

        // only a call of one of them can collect a stream that an earlier operation read
        if !used_operation.is_call
            || !collect_operations.contains(&used_operation.operation_fact.name)
            || self.stream_reads.is_empty()
        {
            return;
        }

        // find the read that the collected value comes from
        let stream_reads = &self.stream_reads;
        let mut collected_read = None;
        self.file_typing
            .has_origin(used_operation.operation_fact.receiver, |_, origin_id| {
                collected_read =
                    to_operation_index(origin_id).filter(|operation_index| stream_reads.contains(operation_index));
                collected_read.is_some()
            });

        // drop the read from the stream reads and add its candidate
        let Some(read_operation) =
            collected_read.and_then(|operation_index| UsedOperation::read(self.file_typing, operation_index))
        else {
            return;
        };

        // drop the read from the stream reads and add its candidate
        self.stream_reads
            .retain(|operation_index| Some(*operation_index) != collected_read);
        self.add_candidate(&performance_lists.database_read, &read_operation);
    }

    /// Says whether an operation reads every row of a query that nothing limits.
    pub(super) fn is_unlimited_query_read(&self, used_operation: &UsedOperation) -> bool {
        // only a call of a query operation that reads every row counts
        let performance_lists = self.performance_lists;
        let operation_name = &used_operation.operation_fact.name;
        if !used_operation.is_call || !performance_lists.query_read_operations.contains(operation_name) {
            return false;
        }

        // the chain's first call can make a query
        let is_root = |type_name: FactId| used_operation.root_names.contains(&type_name);
        let create_operations = &performance_lists.query_create_operations;
        let first_call = used_operation.call_chain.first();
        let makes_query = first_call.is_some_and(|call_name| create_operations.has_operation(is_root, &[], *call_name));

        // the read is on a query if the chain's first value is a query or the first call makes one
        let query_types = &performance_lists.query_types;
        let is_query = makes_query || query_types.iter().any(|type_name| is_root(*type_name));

        // a call of the chain or a call anywhere in the function around the read can limit the rows
        let mut chain_calls = used_operation.call_chain.iter();
        let is_limited = chain_calls.any(|call_name| performance_lists.query_limit_operations.contains(call_name))
            || self.limited_functions.contains(&used_operation.operation_fact.function);
        is_query && !is_limited
    }
}
