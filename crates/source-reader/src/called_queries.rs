//! Finds the calls in loops whose method runs a query itself. The link of a language writes down the queries of its
//! methods and the calls of its loops while it links the files. Once every file is linked, the link says which methods
//! can run for each called one.
//!
//! A query behind a second call does not count.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::linked_checks::{CheckName, FoundCandidate};

/// Holds a call in a loop that reaches a method of the read.
#[derive(Clone, Copy, Debug)]
pub struct LoopCall {
    /// Marks the file of the call.
    pub file_id: u32,
    /// Holds the line of the called name.
    pub line: u32,
    /// Marks the called method.
    pub method_id: u32,
}

/// Holds the queries of a read's methods and the calls of its loops. The id of a method is its index among the methods
/// of every file.
#[derive(Debug, Default)]
pub struct CalledQueries {
    /// Holds the line of the first query of each method that runs one itself.
    query_lines: HashMap<u32, u32>,
    /// Lists the calls in loops.
    loop_calls: Vec<LoopCall>,
}

impl CalledQueries {
    /// Keeps a query that a method runs itself. The first line counts.
    pub fn add_query(&mut self, method_id: u32, query_line: u32) {
        let first_line = self.query_lines.entry(method_id).or_insert(query_line);
        *first_line = query_line.min(*first_line);
    }

    /// Keeps a call in a loop.
    pub fn add_loop_call(&mut self, loop_call: LoopCall) {
        self.loop_calls.push(loop_call);
    }

    /// Lists the methods that the loops call.
    pub fn list_called_methods(&self) -> HashSet<u32> {
        self.loop_calls.iter().map(|loop_call| loop_call.method_id).collect()
    }

    /// Finds the first query among the methods with a body that can run for a called one, as the method and the line.
    /// At least half of them have to run a query, as the methods of a repository for two databases do.
    pub fn find_first_query(&self, running_methods: &[u32]) -> Option<(u32, u32)> {
        let query_lines = running_methods
            .iter()
            .filter_map(|method_id| Some((*method_id, *self.query_lines.get(method_id)?)));
        let is_enough = query_lines.clone().count() * 2 >= running_methods.len();
        query_lines.min().filter(|_| is_enough)
    }

    /// Lists the candidates of each file. `running_methods` holds the methods with a body that can run for each called
    /// one.
    pub fn list_candidates<'link>(
        &self,
        running_methods: &HashMap<u32, Vec<u32>>,
        check_name: &'link CheckName,
        describe_method: impl Fn(u32) -> String,
        find_path: impl Fn(u32) -> Option<&'link str>,
    ) -> BTreeMap<u32, Vec<FoundCandidate<'link>>> {
        // find the first method with a query for each called one
        let mut first_queries: HashMap<u32, (u32, u32)> = HashMap::new();
        for (called_method, method_ids) in running_methods {
            if let Some(first_query) = self.find_first_query(method_ids) {
                first_queries.insert(*called_method, first_query);
            }
        }

        // add a candidate at each call, with the location of the query
        let mut file_candidates: BTreeMap<u32, Vec<FoundCandidate<'link>>> = BTreeMap::new();
        for loop_call in &self.loop_calls {
            let Some((query_method, query_line)) = first_queries.get(&loop_call.method_id) else {
                continue;
            };
            let found_candidates = file_candidates.entry(loop_call.file_id).or_default();
            found_candidates.push(FoundCandidate {
                query_location: find_path(*query_method).map(|query_path| (query_path, *query_line)),
                ..FoundCandidate::new(loop_call.line, check_name, describe_method(loop_call.method_id))
            });
        }
        file_candidates
    }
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
}
