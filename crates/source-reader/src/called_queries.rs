//! Finds the calls in loops whose method runs a query itself. The link of a language writes down the queries of its
//! methods and the calls of its loops while it links the files. Once every file is linked, the link says which methods
//! can run for each called one.
//!
//! A query behind a second call does not count.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::linked_checks::{CheckName, FoundCandidate};
use crate::untyped_languages::facts::ParameterKey;
use crate::untyped_languages::loaded_relations::RelationSetId;

/// Limits the queries of one method that the reader keeps for the objects of their calls.
pub const MAXIMUM_OBJECT_QUERIES: usize = 16;

/// Holds a call in a loop that reaches a method of the read.
#[derive(Clone, Debug, Default)]
pub struct LoopCall {
    /// Marks the file of the call.
    pub file_id: u32,
    /// Holds the line of the called name.
    pub line: u32,
    /// Marks the called method.
    pub method_id: u32,
    /// Holds what the call says about its object.
    pub called_object: CalledObject,
    /// Lists the rows that the call passes, each with the parameter that gets it.
    pub passed_rows: Box<[(ParameterKey, CalledObject)]>,
}

/// Holds what a call says about the object that its method runs on, or about a row that it passes.
#[derive(Clone, Copy, Debug, Default, Eq, Hash, PartialEq)]
pub struct CalledObject {
    /// Says whether each round of the loop has another object.
    pub is_new_object: bool,
    /// Marks the relations that the object brings.
    pub relation_set_id: RelationSetId,
}

/// Holds a query that a method runs only for some objects.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObjectQuery {
    /// Holds the query's line.
    pub line: u32,
    /// Names the parameter that holds the object, or none for the object of the method.
    pub parameter_key: Option<ParameterKey>,
    /// Names the relation that the query reads. An object that brings it runs no query.
    pub relation_path: Option<Box<str>>,
    /// Says whether the object keeps the result for the next call.
    pub is_query_result_kept: bool,
}

/// Holds the queries of a read's methods and the calls of its loops. The id of a method is its index among the methods
/// of every file.
#[derive(Debug, Default)]
pub struct CalledQueries {
    /// Holds the line of the first query of each method that runs one at every call. A tree takes less room than a hash
    /// table while the methods of another thread join it, and a full-size read holds half a million of them.
    query_lines: BTreeMap<u32, u32>,
    /// Lists the queries that each method runs only for some objects.
    object_queries: BTreeMap<u32, Vec<ObjectQuery>>,
    /// Lists the calls in loops.
    loop_calls: Vec<LoopCall>,
}

impl CalledQueries {
    /// Keeps a query that a method runs itself. The first line counts.
    pub fn add_query(&mut self, method_id: u32, query_line: u32) {
        let first_line = self.query_lines.entry(method_id).or_insert(query_line);
        *first_line = query_line.min(*first_line);
    }

    /// Keeps a query that a method runs only for some objects. Each check of the method's file finds it again.
    pub fn add_object_query(&mut self, method_id: u32, object_query: ObjectQuery) {
        // allocate one query first, because most methods have no other one
        let object_queries = self.object_queries.entry(method_id);
        let object_queries = object_queries.or_insert_with(|| Vec::with_capacity(1));
        if object_queries.len() < MAXIMUM_OBJECT_QUERIES && !object_queries.contains(&object_query) {
            object_queries.push(object_query);
        }
    }

    /// Keeps a call in a loop.
    pub fn add_loop_call(&mut self, loop_call: LoopCall) {
        self.loop_calls.push(loop_call);
    }

    /// Adds what another thread found in later files. `to_own_relation_set` turns a set of loaded relations of
    /// the other thread into the same set of this thread.
    pub fn add_later_queries(
        &mut self,
        later_queries: Self,
        to_own_relation_set: impl Fn(RelationSetId) -> RelationSetId,
    ) {
        for (method_id, query_line) in later_queries.query_lines {
            self.add_query(method_id, query_line);
        }

        // add the queries that a method runs only for some objects
        for (method_id, object_queries) in later_queries.object_queries {
            for object_query in object_queries {
                self.add_object_query(method_id, object_query);
            }
        }

        // add the calls with the relations of their objects and rows
        for mut loop_call in later_queries.loop_calls {
            let passed_objects = loop_call.passed_rows.iter_mut().map(|(_, passed_object)| passed_object);
            for called_object in passed_objects.chain([&mut loop_call.called_object]) {
                called_object.relation_set_id = to_own_relation_set(called_object.relation_set_id);
            }
            self.add_loop_call(loop_call);
        }
    }

    /// Lists the methods that the loops call.
    pub fn list_called_methods(&self) -> HashSet<u32> {
        self.loop_calls.iter().map(|loop_call| loop_call.method_id).collect()
    }

    /// Finds the first query among the methods with a body that can run for a called one, as the method and the line.
    /// At least half of them have to run a query, as the methods of a repository for two databases do.
    pub fn find_first_query(&self, running_methods: &[u32]) -> Option<(u32, u32)> {
        find_running_query(running_methods, |method_id| self.query_lines.get(&method_id).copied())
    }

    /// Lists the candidates of each file. `running_methods` holds the methods with a body that can run for each called
    /// one.
    pub fn list_candidates<'link>(
        &self,
        running_methods: &HashMap<u32, Vec<u32>>,
        check_name: &'link CheckName,
        describe_method: impl Fn(u32) -> String,
        find_path: impl Fn(u32) -> Option<&'link str>,
        brings_relation: impl Fn(RelationSetId, &str) -> bool,
    ) -> BTreeMap<u32, Vec<FoundCandidate<'link>>> {
        let mut first_queries = HashMap::new();
        let mut file_candidates: BTreeMap<u32, Vec<FoundCandidate<'link>>> = BTreeMap::new();

        // go through the calls in the order of the files
        for loop_call in &self.loop_calls {
            // look for the query once for each method and each kind of objects
            let query_key = (loop_call.method_id, loop_call.called_object, &loop_call.passed_rows);
            let first_query = first_queries.entry(query_key).or_insert_with(|| {
                let method_ids = running_methods.get(&loop_call.method_id)?;
                find_running_query(method_ids, |method_id| {
                    self.find_query_line(method_id, loop_call, &brings_relation)
                })
            });

            // leave out a method that runs none
            let Some((query_method, query_line)) = first_query else {
                continue;
            };

            // add a candidate at the call, with the location of the query
            let found_candidates = file_candidates.entry(loop_call.file_id).or_default();
            found_candidates.push(FoundCandidate {
                query_location: find_path(*query_method).map(|query_path| (query_path, *query_line)),
                ..FoundCandidate::new(loop_call.line, check_name, describe_method(loop_call.method_id))
            });
        }
        file_candidates
    }

    /// Finds the line of the first query that a method runs for the objects of a call.
    fn find_query_line(
        &self,
        method_id: u32,
        loop_call: &LoopCall,
        brings_relation: &impl Fn(RelationSetId, &str) -> bool,
    ) -> Option<u32> {
        let object_queries = self.object_queries.get(&method_id).into_iter().flatten();
        let object_query_lines = object_queries.filter_map(|object_query| {
            // find the object that the query depends on. a call can pass a row that nothing describes
            let mut passed_rows = loop_call.passed_rows.iter();
            let called_object = match object_query.parameter_key {
                Some(parameter_key) => passed_rows.find(|(passed_key, _)| *passed_key == parameter_key)?.1,
                None => loop_call.called_object,
            };

            // leave out a query whose result the object has already
            let relation_path = object_query.relation_path.as_deref();
            let has_loaded_relation = relation_path
                .is_some_and(|relation_path| brings_relation(called_object.relation_set_id, relation_path));
            let runs_query =
                !has_loaded_relation && (called_object.is_new_object || !object_query.is_query_result_kept);
            runs_query.then_some(object_query.line)
        });

        // take the first line of both kinds of queries
        object_query_lines
            .chain(self.query_lines.get(&method_id).copied())
            .min()
    }
}

/// Finds the first of several methods that runs a query, and the query's line. At least half of the methods have to run
/// one.
fn find_running_query(running_methods: &[u32], find_query_line: impl Fn(u32) -> Option<u32>) -> Option<(u32, u32)> {
    let method_queries = running_methods
        .iter()
        .filter_map(|method_id| Some((*method_id, find_query_line(*method_id)?)));
    let found_queries: Vec<(u32, u32)> = method_queries.collect();

    // check that at least half of the methods run a query
    let has_enough_queries = found_queries.len() * 2 >= running_methods.len();
    found_queries.into_iter().min().filter(|_| has_enough_queries)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists each candidate as its file, its line, its operation and the location of its query.
    fn list_candidate_lines(called_queries: &CalledQueries, running_methods: &[(u32, &[u32])]) -> Vec<String> {
        let running_methods = running_methods.iter();
        let running_methods: HashMap<u32, Vec<u32>> = running_methods
            .map(|(called_method, method_ids)| (*called_method, method_ids.to_vec()))
            .collect();
        let check_name = CheckName::new("loopQuery", "databaseQueries");
        let file_candidates = called_queries.list_candidates(
            &running_methods,
            &check_name,
            |method_id| format!("method {method_id}"),
            |method_id| (method_id < 90).then_some("orders"),
            |relation_set_id, relation_path| relation_set_id == 7 && relation_path == "customer",
        );

        // write one line for each candidate
        let mut candidate_lines = Vec::new();
        for (file_id, found_candidates) in file_candidates {
            for FoundCandidate {
                line: call_line,
                operation_text,
                query_location,
                ..
            } in found_candidates
            {
                candidate_lines.push(format!("{file_id}:{call_line} {operation_text} {query_location:?}"));
            }
        }
        candidate_lines
    }

    #[test]
    fn counts_a_call_if_half_of_its_methods_run_a_query() {
        let mut called_queries = CalledQueries::default();
        for (file_id, call_line, method_id) in [(2, 9, 10), (1, 5, 10), (1, 4, 20), (1, 6, 30), (1, 7, 40)] {
            called_queries.add_loop_call(LoopCall {
                file_id,
                line: call_line,
                method_id,
                called_object: CalledObject::default(),
                passed_rows: Box::default(),
            });
        }

        // add a later line of a method too, which is no first query
        for (method_id, query_line) in [(12, 30), (12, 20), (13, 8), (21, 3), (40, 2)] {
            called_queries.add_query(method_id, query_line);
        }
        assert_eq!(called_queries.list_called_methods(), HashSet::from([10, 20, 30, 40]));

        // count two of four methods and not one of three. a call with no method behind it says nothing
        let running_methods: [(u32, &[u32]); 3] = [(10, &[11, 12, 13, 14]), (20, &[21, 22, 23]), (40, &[40])];
        assert_eq!(
            list_candidate_lines(&called_queries, &running_methods),
            [
                "1:5 method 10 Some((\"orders\", 20))",
                "1:7 method 40 Some((\"orders\", 2))",
                "2:9 method 10 Some((\"orders\", 20))",
            ]
        );
    }

    #[test]
    fn leaves_out_a_query_whose_result_the_object_has() {
        let mut called_queries = CalledQueries::default();
        let called_objects = [(true, 1), (true, 7), (false, 1)];
        for (call_line, (is_new_object, relation_set_id)) in (1..).zip(called_objects) {
            for method_id in [10, 20, 30] {
                called_queries.add_loop_call(LoopCall {
                    file_id: 1,
                    line: call_line,
                    method_id,
                    called_object: CalledObject {
                        is_new_object,
                        relation_set_id,
                    },
                    passed_rows: Box::default(),
                });
            }
        }

        // read a relation, count the rows of one, and keep the result of a query
        let object_queries = [
            (10, Some("customer"), true),
            (20, Some("customer"), false),
            (30, None, true),
        ];
        for (method_id, relation_path, is_query_result_kept) in object_queries {
            let object_query = ObjectQuery {
                line: 5,
                parameter_key: None,
                relation_path: relation_path.map(Box::from),
                is_query_result_kept,
            };
            called_queries.add_object_query(method_id, object_query);
        }
        let running_methods: [(u32, &[u32]); 3] = [(10, &[10]), (20, &[20]), (30, &[30])];
        assert_eq!(
            list_candidate_lines(&called_queries, &running_methods),
            [
                "1:1 method 10 Some((\"orders\", 5))",
                "1:1 method 20 Some((\"orders\", 5))",
                "1:1 method 30 Some((\"orders\", 5))",
                "1:2 method 30 Some((\"orders\", 5))",
                "1:3 method 20 Some((\"orders\", 5))",
            ]
        );
    }

    #[test]
    fn adds_the_queries_that_another_thread_found() {
        let new_loop_call = |file_id, method_id, relation_set_id| LoopCall {
            file_id,
            line: 1,
            method_id,
            called_object: CalledObject {
                is_new_object: true,
                relation_set_id,
            },
            passed_rows: Box::default(),
        };
        let new_query = |query_line| ObjectQuery {
            line: query_line,
            parameter_key: None,
            relation_path: Some("customer".into()),
            is_query_result_kept: true,
        };

        // call a method of the other thread in both of them. the other thread has the customer in its set 3
        let mut called_queries = CalledQueries::default();
        called_queries.add_loop_call(new_loop_call(1, 20, 1));
        called_queries.add_query(10, 8);
        let mut later_queries = CalledQueries::default();
        later_queries.add_loop_call(new_loop_call(2, 20, 3));
        later_queries.add_loop_call(new_loop_call(3, 10, 1));
        later_queries.add_object_query(20, new_query(5));

        // expect no candidate for the object that brings the customer
        called_queries.add_later_queries(later_queries, |relation_set_id| match relation_set_id {
            3 => 7,
            _ => relation_set_id,
        });
        assert_eq!(
            list_candidate_lines(&called_queries, &[(10, &[10]), (20, &[20])]),
            [
                "1:1 method 20 Some((\"orders\", 5))",
                "3:1 method 10 Some((\"orders\", 8))",
            ]
        );
    }

    #[test]
    fn reads_a_relation_of_the_row_that_the_call_passes() {
        let mut called_queries = CalledQueries::default();
        let row_parameter_key = ParameterKey::Index(1);
        let new_passed_object = |relation_set_id| CalledObject {
            is_new_object: true,
            relation_set_id,
        };

        // pass a row with no relation, one that brings the customer, one to another parameter and none at all
        let passed_rows = [
            vec![(row_parameter_key, new_passed_object(1))],
            vec![(row_parameter_key, new_passed_object(7))],
            vec![(ParameterKey::Index(0), new_passed_object(1))],
            Vec::new(),
        ];
        for (call_line, passed_rows) in (1..).zip(passed_rows) {
            called_queries.add_loop_call(LoopCall {
                file_id: 1,
                line: call_line,
                method_id: 10,
                called_object: new_passed_object(1),
                passed_rows: passed_rows.into(),
            });
        }

        // find the query in two checks of the method
        for _ in 0..2 {
            let object_query = ObjectQuery {
                line: 5,
                parameter_key: Some(row_parameter_key),
                relation_path: Some("customer".into()),
                is_query_result_kept: true,
            };
            called_queries.add_object_query(10, object_query);
        }
        assert_eq!(called_queries.object_queries[&10].len(), 1);
        assert_eq!(
            list_candidate_lines(&called_queries, &[(10, &[10])]),
            ["1:1 method 10 Some((\"orders\", 5))"]
        );
    }
}
