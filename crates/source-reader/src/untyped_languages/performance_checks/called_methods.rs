//! Writes down which functions of a file run a query themselves and which calls in its loops reach a function of the
//! read. Together they show the queries that a loop runs through a call.

use std::collections::HashSet;

use super::PerformanceReader;
use super::repeating_contexts::{MAXIMUM_CONTEXT_DEPTH, RunFrequency};
use crate::called_queries::{CalledObject, LoopCall, MAXIMUM_OBJECT_QUERIES, ObjectQuery};
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{ContextKind, EMPTY_LIST, Expression, OperationFact, ParameterKey};
use crate::untyped_languages::name_roles::{ClassRoles, QueriedValues};
use crate::untyped_languages::name_words::holds_any_word;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::ValueKind;

/// Holds the word that the name of a cache has.
const CACHE_WORD: &str = "cache";

/// Limits the relations that lead from an object to a value of its method.
const MAXIMUM_RELATION_DEPTH: usize = 8;

/// Holds the queries that one function of a file runs itself.
#[derive(Debug, Default)]
pub(super) struct FunctionQueries {
    /// Holds the line of the first query that runs at every call.
    first_line: Option<u32>,
    /// Lists the queries that depend on the object of the call or on a row that the call passes.
    object_queries: Vec<ObjectQuery>,
}

impl PerformanceReader<'_, '_, '_> {
    /// Keeps the queries of the function around an operation, or the function of the read that an operation in a loop
    /// calls.
    pub(super) fn read_called_query(&mut self, used_operation: &UsedOperation, has_query: bool) {
        let operation_fact = used_operation.operation_fact;
        if let Some(object_query) = self.find_object_query(used_operation, has_query) {
            // find an earlier read of the same relation
            let function_queries = self.function_queries.entry(operation_fact.function).or_default();
            let mut object_queries = function_queries.object_queries.iter_mut();
            let known_query = object_queries.find(|known_query| {
                known_query.parameter_key == object_query.parameter_key
                    && known_query.relation_path == object_query.relation_path
                    && known_query.is_query_result_kept == object_query.is_query_result_kept
            });

            // keep each relation once, by the line of its first read. the operations are in no order
            if let Some(known_query) = known_query {
                known_query.line = known_query.line.min(object_query.line);
            } else if function_queries.object_queries.len() < MAXIMUM_OBJECT_QUERIES {
                function_queries.object_queries.push(object_query);
            }
            return;
        }
        if has_query {
            // check whether the rows of a caller can bring what the function reads
            let can_be_loaded = self.file_typing.link_index.language_data.keeps_query_rows
                && used_operation.object_type.has_received_rows
                && self.uses_loaded_rows(used_operation);

            // keep the line of the first query that runs with the function, unless those rows can bring its result
            if self.runs_with_function(operation_fact.context) && !can_be_loaded {
                let function_queries = self.function_queries.entry(operation_fact.function).or_default();
                let first_line = function_queries.first_line.get_or_insert(operation_fact.line);
                *first_line = operation_fact.line.min(*first_line);
            }
            return;
        }

        // keep a call in a loop. the link finds out later whether the function runs a query
        let called_function = self.file_typing.called_function(operation_fact.expression);
        if let Some(method_id) = called_function
            && self
                .find_repeating_context(operation_fact, &[operation_fact.context], true)
                .is_some()
        {
            self.called_queries.add_loop_call(LoopCall {
                file_id: self.file_typing.linked_file.file_id,
                line: operation_fact.line,
                method_id,
                called_object: self.read_called_object(used_operation),
                passed_rows: self.list_passed_rows(used_operation),
            });
        }
    }

    /// Returns a query whose result the object of the function can already have. The query reads a relation of the
    /// object or of a row that the function gets, or the object keeps its result in a variable. Returns none for a
    /// language whose queries do not keep their rows.
    fn find_object_query(&self, used_operation: &UsedOperation, has_query: bool) -> Option<ObjectQuery> {
        let file_typing = self.file_typing;
        let (link_index, operation_fact) = (file_typing.link_index, used_operation.operation_fact);
        if !link_index.language_data.keeps_query_rows || !self.runs_with_function(operation_fact.context) {
            return None;
        }

        // read the relation of `bikes.size`, or the one that the operation itself reads
        let relation_value = match used_operation.object_type.is_relation {
            true => self
                .uses_loaded_rows(used_operation)
                .then_some(used_operation.object_value),
            false => Some(operation_fact.expression),
        };
        let relation_path = relation_value
            .and_then(|relation_value| self.find_relation_path(relation_value))
            .filter(|_| used_operation.object_type.is_relation || !self.calls_reader_method(used_operation));

        // keep the rows for the next call unless the operation counts them or takes one of them
        let is_relation_kept =
            !used_operation.object_type.is_relation || used_operation.find_query_result(file_typing).reads_every_row();
        let keeps_query_result = has_query && self.is_result_kept_by_object(operation_fact.context);
        let has_object_query = relation_path.is_some() || keeps_query_result;
        let is_query_result_kept = keeps_query_result || relation_path.is_some() && is_relation_kept;
        let (parameter_key, relation_path) = relation_path.unzip();
        has_object_query.then_some(ObjectQuery {
            line: operation_fact.line,
            parameter_key: parameter_key.flatten(),
            relation_path,
            is_query_result_kept,
        })
    }

    /// Says whether a method that reads a query takes the rows of a loaded relation, so that no query runs then.
    fn uses_loaded_rows(&self, used_operation: &UsedOperation) -> bool {
        used_operation.runs_query_method(self.file_typing, QueriedValues::QUERY)
            && !used_operation.runs_query_method(self.file_typing, QueriedValues::LOADED_RELATION)
    }

    /// Says whether an operation calls a reader method of a plain object, such as the one of `attr_reader :bike`. Such a
    /// method returns the row that the object holds and loads nothing.
    fn calls_reader_method(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let object_class = used_operation.object_type.class;
        let is_model = link_index.class_roles(object_class).has(ClassRoles::MODEL);

        // leave out a model, whose relation can have the name of a variable that it keeps
        let read_property = object_class.to_project().filter(|_| !is_model).and_then(|type_id| {
            link_index
                .linked_language
                .find_read_property(link_index, type_id, used_operation.operation_name)
        });
        read_property.is_some()
    }

    /// Names the relations that lead to a value from the object of a function or from a row that one of its parameters
    /// holds, as `book.author` for the author of a loan's book.
    fn find_relation_path(&self, relation_value: FactId) -> Option<(Option<ParameterKey>, Box<str>)> {
        let file_typing = self.file_typing;
        let mut relation_names = Vec::new();

        // go back from the value to the object
        let mut next_value = relation_value;
        for _ in 0..MAXIMUM_RELATION_DEPTH {
            let next_choices = file_typing.file_facts.list_choices(&next_value).iter();
            let mut parameter_keys =
                next_choices.filter_map(|next_choice| match file_typing.file_facts.expression(*next_choice) {
                    Expression::Parameter { parameter_key, .. } => Some(Some(parameter_key)),
                    Expression::OwnObject(_) => Some(None),
                    _ => None,
                });
            if let Some(parameter_key) = parameter_keys.next().filter(|_| !relation_names.is_empty()) {
                relation_names.reverse();
                return Some((parameter_key, relation_names.join(".").into()));
            }

            // go on with the object of the relation
            match file_typing.file_facts.expression(next_value) {
                Expression::Call {
                    object_value,
                    method_name,
                    ..
                } if self.reads_kept_relation(next_value, object_value) => {
                    relation_names.push(file_typing.link_index.name_table.text(method_name));
                    next_value = object_value;
                }
                _ => return None,
            }
        }
        None
    }

    /// Says whether an object keeps the result of the code in a context, as `@total ||= bikes.count` does.
    fn is_result_kept_by_object(&self, first_context: FactId) -> bool {
        let code_contexts = &self.file_typing.file_facts.contexts;
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            match code_contexts.get(context_id as usize) {
                None => return false,
                Some(context_fact) if context_fact.kind == ContextKind::Batch => return true,
                Some(context_fact) => context_id = context_fact.parent,
            }
        }
        false
    }

    /// Returns what a call in a loop says about its object. A reader method of the own object returns the same object
    /// each time.
    fn read_called_object(&self, used_operation: &UsedOperation) -> CalledObject {
        let file_facts = self.file_typing.file_facts;
        if !self.file_typing.link_index.language_data.keeps_query_rows {
            return CalledObject::default();
        }
        let is_own_member = matches!(
            file_facts.expression(used_operation.object_value),
            Expression::Call { object_value, argument_list: EMPTY_LIST, .. }
                if matches!(file_facts.expression(object_value), Expression::OwnObject(_) | Expression::OwnClass(_))
        );

        CalledObject {
            is_new_object: !is_own_member
                && self.is_value_new_in_each_round(used_operation, used_operation.object_value),
            relation_set_id: used_operation.object_type.relation_set_id,
        }
    }

    /// Lists the rows that a call in a loop passes, each with the parameter that gets it.
    fn list_passed_rows(&self, used_operation: &UsedOperation) -> Box<[(ParameterKey, CalledObject)]> {
        let file_typing = self.file_typing;
        if !file_typing.link_index.language_data.keeps_query_rows {
            return Box::default();
        }
        let named_arguments = file_typing.list_named_arguments(used_operation.argument_list);

        // keep the arguments that hold one row
        let row_arguments = named_arguments
            .into_iter()
            .filter(|(_, argument_value)| file_typing.value_type(*argument_value).kind == ValueKind::Row);
        let passed_rows = row_arguments.map(|(parameter_key, argument_value)| {
            let called_object = CalledObject {
                is_new_object: self.is_value_new_in_each_round(used_operation, argument_value),
                relation_set_id: file_typing.value_type(argument_value).relation_set_id,
            };
            (parameter_key, called_object)
        });
        passed_rows.collect()
    }

    /// Says whether each round of the loop around an operation makes a value again.
    fn is_value_new_in_each_round(&self, used_operation: &UsedOperation, read_value: FactId) -> bool {
        let object_contexts = self.list_value_contexts(used_operation, read_value);
        self.find_repeating_context(used_operation.operation_fact, &object_contexts, true)
            .is_some()
    }

    /// Reads the functions with no code of their own, such as the ones of `delegate :name, to: :author`. Each one passes
    /// its call on to a value of the object.
    pub(super) fn read_passing_functions(&mut self, used_operations: &[UsedOperation]) {
        let file_typing = self.file_typing;
        let file_facts = file_typing.file_facts;
        if !file_typing.link_index.language_data.keeps_query_rows {
            return;
        }

        // leave out each function whose code the operations show
        let functions_with_code: HashSet<FactId> = used_operations
            .iter()
            .map(|used_operation| used_operation.operation_fact.function)
            .collect();

        // read the calls behind each returned value, at the line of the type
        for (function_index, function_fact) in (0..).zip(&file_facts.functions) {
            if functions_with_code.contains(&function_index) {
                continue;
            }

            // count such a function at the line of its type
            let type_line = file_facts
                .types
                .get(function_fact.owner as usize)
                .map_or(1, |type_fact| type_fact.line);
            for returned_value in &function_fact.returned_values {
                self.read_passed_calls(OperationFact {
                    expression: *returned_value,
                    line: type_line,
                    context: NO_FACT,
                    function: function_index,
                });
            }
        }
    }

    /// Reads the calls that a returned value consists of, from the last one back to the first one.
    fn read_passed_calls(&mut self, returned_call: OperationFact) {
        let mut operation_fact = returned_call;
        for _ in 0..MAXIMUM_RELATION_DEPTH {
            let file_facts = self.file_typing.file_facts;
            let Expression::Call { object_value, .. } = file_facts.expression(operation_fact.expression) else {
                return;
            };

            // read the call like an operation of the function
            if let Some(passed_call) = UsedOperation::read(self.file_typing, operation_fact) {
                let has_query = passed_call.runs_query(self.file_typing);
                self.read_called_query(&passed_call, has_query);
            }
            operation_fact.expression = object_value;
        }
    }

    /// Adds the functions of the file that run a query.
    pub(super) fn add_querying_functions(&mut self, used_operations: &[UsedOperation]) {
        // drop the queries of a function that uses a cache, because the cache can take their place
        for used_operation in used_operations {
            let function_index = used_operation.operation_fact.function;
            if self.function_queries.contains_key(&function_index) && self.uses_cache(used_operation) {
                self.function_queries.remove(&function_index);
            }
        }

        // stop if the file runs no query, as most files do
        if self.function_queries.is_empty() {
            return;
        }

        // add each query under the id of its function
        let file_typing = self.file_typing;
        let link_index = file_typing.link_index;
        for (function_id, function_index) in
            link_index.list_function_ids(file_typing.linked_file, file_typing.file_facts)
        {
            let Some(function_queries) = self.function_queries.remove(&function_index) else {
                continue;
            };

            // keep the first query and the queries of the function's object
            if let Some(query_line) = function_queries.first_line {
                self.called_queries.add_query(function_id, query_line);
            }
            for object_query in function_queries.object_queries {
                self.called_queries.add_object_query(function_id, object_query);
            }
        }
    }

    /// Says whether each closure around an operation runs with the function, as one of `each` or `DB::transaction`
    /// does. `Cache::remember` can leave its closure out, and a closure that no call takes can run at any time.
    fn runs_with_function(&self, first_context: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let Some(context_fact) = file_facts.contexts.get(context_id as usize) else {
                return true;
            };

            // look at the call that takes the closure
            let run_frequency = self.run_frequencies[context_id as usize];
            let receiving_call = file_facts.expression(context_fact.list_or_call);
            let is_call_argument = matches!(
                receiving_call,
                Expression::Call { .. } | Expression::FunctionCall { .. }
            );

            // stop at a closure that can run at another time or not at all. a loop and a condition run with the
            // function
            let is_stored_or_later = matches!(run_frequency, RunFrequency::Once | RunFrequency::Later);
            if context_fact.kind == ContextKind::Closure && (is_stored_or_later || !is_call_argument) {
                return false;
            }
            context_id = context_fact.parent;
        }
        false
    }

    /// Says whether an operation names a cache, as `Cache::get`, `cache()` and `$this->cache->get` do.
    fn uses_cache(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let object_name = match self.file_typing.file_facts.expression(used_operation.object_value) {
            Expression::Property {
                property_name: name_id, ..
            }
            | Expression::ClassName(name_id)
            | Expression::ConstantName {
                constant_name: name_id, ..
            } => link_index.name_table.text(name_id),
            _ => "",
        };

        // add the class of the object, which can name a cache too. what a call on a cache returned is no cache
        let object_class = match used_operation.object_type.kind {
            ValueKind::CallResult => TypeRef::NONE,
            _ => used_operation.object_type.class,
        };
        let used_names = [
            link_index.name_table.text(used_operation.operation_name),
            object_name,
            link_index.own_class_name(object_class),
        ];
        used_names
            .iter()
            .any(|used_name| holds_any_word(used_name, &[CACHE_WORD]))
    }
}
