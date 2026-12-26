//! Numbers the methods that run a query and those that a loop calls, and finds the methods that can run for a called
//! one. A call on an interface or on a base type runs the method that the type of the object has.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::mem;

use crate::called_queries::{CalledQueries, LoopCall};
use crate::csharp_syntax::performance_checks::CSharpFindings;
use crate::linked_checks::{CheckName, FoundCandidate};
use crate::typed_languages::check_candidates::describe_operation;
use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::{MEMBER_NO_CODE, ProjectTypes};
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Limits the methods that can run for a called one.
const MAXIMUM_RUNNING_METHODS: usize = 256;

/// Stands for a method that a type outside a part of a split read can hold. No query is known in it.
const UNREAD_METHOD: u32 = u32::MAX;

/// Limits how many types the search for running methods looks at. An interface with thousands of methods would make the
/// search look at each class below the interface once for each method. A large repository needs about a hundred
/// thousand looks.
const MAXIMUM_SEARCHED_TYPES: usize = 1_000_000;

/// Limits the helpers that call one another.
const MAXIMUM_HELPER_STEPS: usize = 8;

/// Names a method of the read. Overloads with the same number of parameters share one key.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(crate) enum MethodKey {
    /// Names a method of a type.
    Member {
        /// Marks the declaring type. A called method has the type of the value that the call is on, which can inherit
        /// the method.
        owner_id: u32,
        /// Holds the method's name.
        method_name: FactId,
        /// Counts the parameters. An extension method leaves out the value that it extends.
        parameter_count: u8,
    },
    /// Names a function inside a function.
    Local {
        /// Marks the declaring file.
        file_id: FileId,
        /// Holds the function's name. A file has one local function of a name.
        method_name: FactId,
    },
}

/// Holds a method of a type that a loop calls.
struct CalledMethod {
    /// Holds the method's number.
    method_id: u32,
    /// Holds the method's name.
    name: FactId,
    /// Counts the parameters.
    parameter_count: u8,
}

/// Holds a call that runs a query if the method that it names runs one.
#[derive(Clone, Copy, Debug)]
struct HelperCall {
    /// Marks the method around the call. Code that can run later or never belongs to none.
    caller_id: Option<u32>,
    /// Marks the called method.
    method_id: u32,
    /// Marks the file of the call.
    file_id: FileId,
    /// Holds the line of the called name.
    line: u32,
}

/// Holds the first read of a relation in a loop over the rows that a method returns. It runs a query for each row if
/// the method does not load the relation.
#[derive(Debug)]
pub(crate) struct RelationRead {
    /// Names the relation.
    pub relation_name: FactId,
    /// Marks the file of the read.
    pub file_id: FileId,
    /// Holds the line of the read.
    pub line: u32,
    /// Names the relation with its type, for the candidate.
    pub operation_text: String,
}

/// Holds the queries of a read's methods and the calls of its loops, with the methods that both name.
#[derive(Debug, Default)]
pub(crate) struct CalledMethods {
    /// Holds the number of each method.
    method_ids: HashMap<MethodKey, u32>,
    /// Lists the methods in the order of their numbers.
    method_keys: Vec<MethodKey>,
    /// Holds the queries and the calls by the numbers of their methods.
    called_queries: CalledQueries,
    /// Lists the calls of the methods that can be helpers around a database.
    helper_calls: Vec<HelperCall>,
    /// Holds each method with a relation that it loads. A relation that a text names has no name.
    loaded_relations: HashSet<(u32, FactId)>,
    /// Lists the reads of relations in loops, each with the method that returns the rows.
    relation_reads: Vec<(u32, RelationRead)>,
}

impl CalledMethods {
    /// Keeps a query that a method runs itself.
    pub(crate) fn add_query(&mut self, method_key: MethodKey, query_line: u32) {
        let method_id = self.get_or_insert_method_id(method_key);
        self.called_queries.add_query(method_id, query_line);
    }

    /// Keeps a call of a method that can be a helper around a database, with the method around the call.
    pub(crate) fn add_helper_call(
        &mut self,
        caller_key: Option<MethodKey>,
        method_key: MethodKey,
        (file_id, call_line): (FileId, u32),
    ) {
        let caller_id = caller_key.map(|caller_key| self.get_or_insert_method_id(caller_key));
        let method_id = self.get_or_insert_method_id(method_key);
        self.helper_calls.push(HelperCall {
            caller_id,
            method_id,
            file_id,
            line: call_line,
        });
    }

    /// Keeps a call of a method in a loop.
    pub(crate) fn add_loop_call(&mut self, method_key: MethodKey, file_id: FileId, call_line: u32) {
        let method_id = self.get_or_insert_method_id(method_key);
        self.called_queries.add_loop_call(LoopCall {
            file_id,
            line: call_line,
            method_id,
            ..LoopCall::default()
        });
    }

    /// Keeps a relation that a query of a method loads with its rows.
    pub(crate) fn add_loaded_relation(&mut self, method_key: MethodKey, relation_name: FactId) {
        let method_id = self.get_or_insert_method_id(method_key);
        self.loaded_relations.insert((method_id, relation_name));
    }

    /// Keeps the read of a relation in a loop over the rows that a method returns.
    pub(crate) fn add_relation_read(&mut self, method_key: MethodKey, relation_read: RelationRead) {
        let method_id = self.get_or_insert_method_id(method_key);
        self.relation_reads.push((method_id, relation_read));
    }

    /// Lists the candidates and the query lines of each file that only the link can find. A candidate is a loop that
    /// calls a method with a query, or one that reads a relation that the method of its rows does not load. A query
    /// line calls a helper with a query. Every file has to be linked.
    pub(crate) fn list_findings<'link>(
        &mut self,
        link_index: &'link LinkIndex<'_>,
        check_name: &'link CheckName,
    ) -> BTreeMap<FileId, CSharpFindings<'link>> {
        let running_methods = self.find_running_methods(&link_index.project_types);
        let mut file_findings: BTreeMap<FileId, CSharpFindings<'link>> = BTreeMap::new();
        for (file_id, call_line) in self.resolve_helper_calls(&running_methods) {
            file_findings.entry(file_id).or_default().query_lines.push(call_line);
        }

        // the queries of the helpers are known now
        let find_method_key = |method_id: u32| self.method_keys.get(method_id as usize);
        let found_candidates = self.called_queries.list_candidates(
            &running_methods,
            check_name,
            |method_id| {
                let method_key = find_method_key(method_id);
                method_key.map_or_else(String::new, |method_key| describe_method(link_index, method_key))
            },
            |method_id| match find_method_key(method_id)? {
                MethodKey::Member { owner_id, .. } => Some(link_index.type_path(*owner_id)),
                MethodKey::Local { file_id, .. } => Some(link_index.path(*file_id)),
            },
            // no query of a C# method depends on the relations of its object
            |_, _| false,
        );
        for (file_id, found_candidates) in found_candidates {
            file_findings.entry(file_id).or_default().found_candidates = found_candidates;
        }

        // a relation loads late if no method that can run for the called one loads it
        for (method_id, relation_read) in mem::take(&mut self.relation_reads) {
            if !self.has_loaded_relation(&running_methods, method_id, relation_read.relation_name) {
                // add the read to the findings of its file
                let found_candidate = FoundCandidate::new(relation_read.line, check_name, relation_read.operation_text);
                let csharp_findings = file_findings.entry(relation_read.file_id).or_default();
                csharp_findings.found_candidates.push(found_candidate);
            }
        }
        file_findings
    }

    /// Says whether a method that can run for a called one loads a relation with its rows.
    fn has_loaded_relation(
        &self,
        running_methods: &HashMap<u32, Vec<u32>>,
        method_id: u32,
        relation_name: FactId,
    ) -> bool {
        let method_ids = running_methods.get(&method_id).into_iter().flatten();
        method_ids.copied().any(|method_id| {
            [relation_name, NO_FACT]
                .into_iter()
                .any(|loaded_relation_name| self.loaded_relations.contains(&(method_id, loaded_relation_name)))
        })
    }

    /// Adds a query to each method that calls a helper with a query, and lists the file and the line of each such call.
    /// A helper can call another one, so the search goes over the other calls again.
    fn resolve_helper_calls(&mut self, running_methods: &HashMap<u32, Vec<u32>>) -> Vec<(FileId, u32)> {
        let mut query_lines = Vec::new();
        let mut waiting_calls = mem::take(&mut self.helper_calls);
        for _ in 0..MAXIMUM_HELPER_STEPS {
            // many calls name one method, so ask each method once
            let mut has_query_by_method: HashMap<u32, bool> = HashMap::new();
            let mut has_query = |method_id: u32| {
                *has_query_by_method.entry(method_id).or_insert_with(|| {
                    let method_ids = running_methods.get(&method_id);
                    method_ids.is_some_and(|method_ids| self.called_queries.find_first_query(method_ids).is_some())
                })
            };

            // go on with the calls that lead to no query yet
            let (query_calls, other_calls): (Vec<HelperCall>, Vec<HelperCall>) =
                (waiting_calls.into_iter()).partition(|helper_call| has_query(helper_call.method_id));
            waiting_calls = other_calls;
            if query_calls.is_empty() {
                break;
            }

            // give each caller a query of its own
            for helper_call in query_calls {
                query_lines.push((helper_call.file_id, helper_call.line));
                // a call outside of every method has no caller
                if let Some(caller_id) = helper_call.caller_id {
                    self.called_queries.add_query(caller_id, helper_call.line);
                }
            }
        }
        query_lines
    }

    /// Finds the methods with code that can run for each method that a loop calls, for each one that can be a helper
    /// and for each one whose rows a loop reads.
    fn find_running_methods(&mut self, project_types: &ProjectTypes) -> HashMap<u32, Vec<u32>> {
        // a function inside a function runs itself. any other method waits for the types that can run it
        let mut running_methods: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut type_methods: HashMap<u32, Vec<CalledMethod>> = HashMap::new();
        let mut called_method_ids = self.called_queries.list_called_methods();
        called_method_ids.extend(self.helper_calls.iter().map(|helper_call| helper_call.method_id));
        called_method_ids.extend(self.relation_reads.iter().map(|(method_id, _)| *method_id));
        for method_id in called_method_ids {
            if let Some(MethodKey::Member {
                owner_id,
                method_name,
                parameter_count,
            }) = self.method_keys.get(method_id as usize)
            {
                type_methods.entry(*owner_id).or_default().push(CalledMethod {
                    method_id,
                    name: *method_name,
                    parameter_count: *parameter_count,
                });
            } else {
                running_methods.insert(method_id, vec![method_id]);
            }
        }

        // ask each type what it runs for every called method of its own and of the types above it. a type of another
        // part of a split read can have one more method that runs. with too many of those types no method is sure to
        // run a query, so ask none
        let unread_type_count = project_types.unread_type_count;
        let type_count = if unread_type_count < MAXIMUM_RUNNING_METHODS {
            project_types.len()
        } else {
            0
        };

        // give up once the search has looked at too many types
        let mut searched_type_count = 0;
        for type_id in (0..).take(type_count) {
            let type_lineage = project_types.list_lineage(type_id);
            let called_methods = type_lineage
                .iter()
                .filter_map(|upper_type| type_methods.get(upper_type));

            // find the method that the type runs for each called one
            for called_method in called_methods.flatten() {
                searched_type_count += type_lineage.len();
                if searched_type_count > MAXIMUM_SEARCHED_TYPES {
                    return running_methods;
                }
                let Some(owner_id) = find_code_owner(project_types, &type_lineage, called_method) else {
                    continue;
                };

                // several types can inherit one method
                let running_method = self.get_or_insert_method_id(MethodKey::Member {
                    owner_id,
                    method_name: called_method.name,
                    parameter_count: called_method.parameter_count,
                });

                // keep the method for the called one
                let method_ids = running_methods
                    .entry(called_method.method_id)
                    .or_insert_with(|| vec![UNREAD_METHOD; unread_type_count]);

                // count each method once
                if method_ids.len() < MAXIMUM_RUNNING_METHODS && !method_ids.contains(&running_method) {
                    method_ids.push(running_method);
                }
            }
        }
        running_methods
    }

    /// Returns the number of a method. A method gets one the first time.
    fn get_or_insert_method_id(&mut self, method_key: MethodKey) -> u32 {
        let next_method_id = u32::try_from(self.method_keys.len()).unwrap_or(u32::MAX);
        let method_id = *self.method_ids.entry(method_key).or_insert(next_method_id);

        // keep the key of a new method at the index of its number
        if method_id == next_method_id {
            self.method_keys.push(method_key);
        }
        method_id
    }
}

/// Finds the nearest type that has code for a called method, from a type up through the types that it extends.
fn find_code_owner(project_types: &ProjectTypes, type_lineage: &[u32], called_method: &CalledMethod) -> Option<u32> {
    let has_code = |owner_id: &u32| {
        let named_members = project_types.list_members(*owner_id, called_method.name).iter();

        // skip a method with no code, such as one of an interface
        named_members
            .filter(|type_member| type_member.is_method() && type_member.flags & MEMBER_NO_CODE == 0)
            .any(|type_member| type_member.parameter_count == called_method.parameter_count)
    };
    type_lineage.iter().copied().find(has_code)
}

/// Names a method with its type, such as `OrderRepository.FindAsync`. A function inside a function has no type.
fn describe_method(link_index: &LinkIndex<'_>, method_key: &MethodKey) -> String {
    match method_key {
        MethodKey::Member {
            owner_id, method_name, ..
        } => {
            let owner_type = ValueType::of(TypeRef::project(*owner_id));
            describe_operation(link_index, owner_type, &[], *method_name)
        }
        MethodKey::Local { method_name, .. } => describe_operation(link_index, ValueType::NONE, &[], *method_name),
    }
}
