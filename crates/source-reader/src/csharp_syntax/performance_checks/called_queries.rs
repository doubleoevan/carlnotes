//! Writes down which methods of a file run a query themselves and which calls in its loops reach a method of the read.
//! Together they show the queries that a loop runs one method down.

use std::collections::HashSet;
use std::mem;

use super::PerformanceReader;
use super::repeating_contexts::RunFrequency;
use crate::csharp_syntax::called_methods::MethodKey;
use crate::csharp_syntax::listed_operations::{has_leading_word, has_whole_word};
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{ContextKind, Expression, FactId, NO_FACT, OperationFact, OperationKind};

/// Holds a query that runs with a function of the file, or a call of a method that can run a query.
#[derive(Debug)]
pub(super) struct OwnQuery {
    /// Marks the function, or none if the query can run later or never.
    function_id: FactId,
    /// Holds the line of the query.
    line: u32,
    /// Holds the method of the read that has to run the query, if the code calls one.
    helper_method: Option<MethodKey>,
}

impl PerformanceReader<'_, '_, '_> {
    /// Keeps the line of a query. Keeps the query for the function around it too, if it runs each time that the
    /// function does.
    pub(super) fn read_own_query(&mut self, operation_fact: &OperationFact) {
        self.query_lines.push(operation_fact.line);
        if operation_fact.function != NO_FACT && self.is_run_with_function(operation_fact.context) {
            self.own_queries.push(OwnQuery {
                function_id: operation_fact.function,
                line: operation_fact.line,
                helper_method: None,
            });
        }
    }

    /// Keeps a call of a method of the read that can be a helper around a database: one with the name of a database
    /// command, one inside such a helper, and one that gets the text of a query. The link finds out later whether the
    /// method runs a query.
    pub(super) fn read_helper_call(&mut self, used_operation: &UsedOperation) {
        let operation_fact = &used_operation.operation_fact;
        let helper_operations = &self.performance_lists.loop_query.helper_operations;

        // find the function around the call
        let function_fact = self
            .file_typing
            .file_facts()
            .functions
            .get(operation_fact.function as usize);

        // a call of a helper and a call inside one both count
        let is_in_helper = function_fact.is_some_and(|function_fact| helper_operations.contains(&function_fact.name));
        if !is_in_helper && !helper_operations.contains(&operation_fact.name) && !self.has_query_text(operation_fact) {
            return;
        }

        // find the method that the call runs
        let Some(helper_method) = self.find_called_method(used_operation) else {
            return;
        };

        // code that can run later or never says nothing about the function around it
        let is_run_with_function =
            operation_fact.function != NO_FACT && self.is_run_with_function(operation_fact.context);
        self.own_queries.push(OwnQuery {
            function_id: if is_run_with_function {
                operation_fact.function
            } else {
                NO_FACT
            },
            line: operation_fact.line,
            helper_method: Some(helper_method),
        });
    }

    /// Says whether the first argument of a call is the text of a query.
    pub(super) fn has_query_text(&mut self, operation_fact: &OperationFact) -> bool {
        // every other argument fills the query
        let first_argument = self.file_typing.file_facts().first_argument(operation_fact);
        first_argument.is_some_and(|argument_id| self.is_query_text(argument_id))
    }

    /// Keeps a call of a method of the read that runs once for each item of a list. The link finds out later whether
    /// the method runs a query.
    pub(super) fn read_loop_call(&mut self, used_operation: &UsedOperation) {
        let operation_fact = &used_operation.operation_fact;
        if self.frequency_of_context(operation_fact.context) != RunFrequency::EachItem {
            return;
        }

        // a call of any other method has no code in the read
        let file_id = self.file_typing.file_scope.file_id;
        if let Some(called_method) = self.find_called_method(used_operation) {
            self.called_methods
                .add_loop_call(called_method, file_id, operation_fact.line);
        }
    }

    /// Returns the key of the method of the read that a call names.
    pub(super) fn find_called_method(&self, used_operation: &UsedOperation) -> Option<MethodKey> {
        let file_scope = &self.file_typing.file_scope;
        let operation_fact = &used_operation.operation_fact;
        let Some(found_member) = used_operation.operation_resolution.found_member else {
            let local_functions = &file_scope.visible_names.local_functions;
            let is_local_function =
                operation_fact.kind == OperationKind::BareCall && local_functions.contains_key(&operation_fact.name);
            return is_local_function.then_some(MethodKey::Local {
                file_id: file_scope.file_id,
                method_name: operation_fact.name,
            });
        };

        // name the type of the value if that type inherits the method, because many classes can inherit the same
        // method. an extension method and a method of a type around the code belong to another type than the value
        let project_types = &file_scope.link_index.project_types;
        let receiver_type = used_operation.operation_resolution.receiver_type.base_type.to_project();
        let inheriting_type =
            receiver_type.filter(|type_id| project_types.list_lineage(*type_id).contains(&found_member.owner_id));
        let type_member = found_member.type_member;
        type_member.is_method().then_some(MethodKey::Member {
            owner_id: inheriting_type.unwrap_or(found_member.owner_id),
            method_name: type_member.name,
            parameter_count: type_member.parameter_count,
        })
    }

    /// Adds the relations that each method of the file loads with the rows of its queries.
    pub(super) fn add_loaded_relations(&mut self) {
        for loaded_relation in &self.loaded_relations {
            if let Some(method_key) = self.to_method_key(loaded_relation.function_id) {
                self.called_methods
                    .add_loaded_relation(method_key, loaded_relation.relation_name);
            }
        }
    }

    /// Adds the methods of the file that run a query. One that uses a cache can leave its query out.
    pub(super) fn add_own_queries(&mut self) {
        let own_queries = mem::take(&mut self.own_queries);
        let mut query_functions: HashSet<FactId> = own_queries.iter().map(|own_query| own_query.function_id).collect();
        for (operation_index, operation_fact) in self.file_typing.file_facts().operations.iter().enumerate() {
            if query_functions.contains(&operation_fact.function) && self.is_cache_call(operation_index) {
                query_functions.remove(&operation_fact.function);
            }
        }

        // add the queries of the methods that are left. the map lists a call of a helper with no such method too
        let file_id = self.file_typing.file_scope.file_id;
        for own_query in own_queries {
            let has_own_query = query_functions.contains(&own_query.function_id);
            let method_key = self.to_method_key(own_query.function_id).filter(|_| has_own_query);

            // the link finds out later whether a helper runs a query
            let query_line = own_query.line;
            if let Some(helper_method) = own_query.helper_method {
                self.called_methods
                    .add_helper_call(method_key, helper_method, (file_id, query_line));
            } else if let Some(method_key) = method_key {
                // the method runs this query itself
                self.called_methods.add_query(method_key, query_line);
            }
        }
    }

    /// Returns the key of a function of the file. Nothing calls a constructor by a name of its own.
    fn to_method_key(&self, function_id: FactId) -> Option<MethodKey> {
        let file_scope = &self.file_typing.file_scope;
        let function_fact = file_scope.file_facts.functions.get(function_id as usize)?;
        if function_fact.name == NO_FACT {
            return None;
        }
        Some(if function_fact.is_local {
            MethodKey::Local {
                file_id: file_scope.file_id,
                method_name: function_fact.name,
            }
        } else {
            MethodKey::Member {
                owner_id: file_scope.to_type_id(function_fact.owner),
                method_name: function_fact.name,
                parameter_count: u8::try_from(function_fact.parameters.len()).unwrap_or(u8::MAX),
            }
        })
    }

    /// Says whether each lambda around an operation runs with the function, as one of `ForEach` or of `ExecuteAsync`
    /// does. A lambda that the function returns, or that a cache takes, can run later or never.
    fn is_run_with_function(&self, context_id: FactId) -> bool {
        let list_calls = &self.performance_lists.lists;
        let immediate_call_words = &self.performance_lists.loop_query.immediate_call_words;
        let (link_index, file_facts) = (self.file_typing.link_index(), self.file_typing.file_facts());

        // a loop runs with the code around it, and so does a lambda of one of the listed calls
        self.list_outer_contexts(context_id)
            .into_iter()
            .all(|outer_context_id| {
                let context_fact = &file_facts.contexts[outer_context_id as usize];
                let called_name = context_fact.name;

                // an unlisted call runs its lambda at once if its name says so
                context_fact.kind == ContextKind::Loop
                    || list_calls.per_element_operations.contains(&called_name)
                    || list_calls.each_row_operations.contains(&called_name)
                    || has_whole_word(link_index.name_table.text(called_name), immediate_call_words)
            })
    }

    /// Says whether an operation names a cache and does more than change it. The cache is in the called name, in the
    /// name of the member before it or in the type of the value before it.
    fn is_cache_call(&mut self, operation_index: usize) -> bool {
        let (link_index, file_facts) = (self.file_typing.link_index(), self.file_typing.file_facts());
        let operation_fact = &file_facts.operations[operation_index];
        let loop_lists = &self.performance_lists.loop_query;
        if has_leading_word(
            link_index.name_table.text(operation_fact.name),
            &loop_lists.cache_change_verbs,
        ) {
            return false;
        }

        // read the names of the member and of the type before the called name
        let receiver_name = match file_facts.expression(operation_fact.receiver) {
            Expression::Member { member_name, .. } => member_name,
            _ => NO_FACT,
        };
        let receiver_type = self.file_typing.type_of(operation_fact.receiver).base_type;
        let own_type = receiver_type
            .to_project()
            .and_then(|type_id| link_index.project_types.get(type_id));
        let type_name = own_type.map_or_else(
            || receiver_type.to_outside().unwrap_or(NO_FACT),
            |project_type| project_type.name,
        );

        // compare the words in any letter case
        [operation_fact.name, receiver_name, type_name]
            .into_iter()
            .any(|used_name| {
                let used_name_text = link_index.name_table.text(used_name).to_ascii_lowercase();

                // one word in a name is enough
                let cache_words = &loop_lists.cache_words;
                cache_words.iter().any(|cache_word| used_name_text.contains(cache_word))
            })
    }
}
