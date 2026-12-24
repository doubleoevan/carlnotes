//! Writes down which functions of a file run a query themselves and which calls in its loops reach a function of the
//! read. Together they show the queries that a loop runs through a call.

use std::collections::HashMap;

use super::PerformanceReader;
use super::repeating_contexts::{MAXIMUM_CONTEXT_DEPTH, RunFrequency};
use crate::called_queries::LoopCall;
use crate::name_table::FactId;
use crate::php_syntax::facts::{ContextKind, PhpExpression};
use crate::php_syntax::used_operations::UsedOperation;
use crate::php_syntax::written_names::holds_any_word;

/// Holds the line of the first query of each function that runs one, by the function's index in the file.
pub(super) type QueryLines = HashMap<FactId, u32>;

/// Holds the word that the name of a cache has.
const CACHE_WORD: &str = "cache";

impl PerformanceReader<'_, '_, '_> {
    /// Keeps the first query of the function around an operation, or the function of the read that an operation in a
    /// loop calls.
    pub(super) fn read_called_query(&mut self, used_operation: &UsedOperation, has_query: bool) {
        let php_operation = used_operation.php_operation;
        if has_query {
            // keep the first query that runs with the function
            if self.runs_with_function(php_operation.context) {
                self.query_lines
                    .entry(php_operation.function)
                    .or_insert(php_operation.line);
            }
            return;
        }

        // keep a call in a loop. the link finds out later whether the function runs a query
        let called_function = self.file_typing.called_function(php_operation.expression);
        if let Some(method_id) = called_function
            && self.find_repeating_context(php_operation, true).is_some()
        {
            self.called_queries.add_loop_call(LoopCall {
                file_id: self.file_typing.linked_file.file_id,
                line: php_operation.line,
                method_id,
            });
        }
    }

    /// Adds the functions of the file that run a query.
    pub(super) fn add_querying_functions(&mut self, used_operations: &[UsedOperation]) {
        // drop the query of a function that uses a cache, because the cache can take its place
        for used_operation in used_operations {
            let function_index = used_operation.php_operation.function;
            if self.query_lines.contains_key(&function_index) && self.uses_cache(used_operation) {
                self.query_lines.remove(&function_index);
            }
        }

        // stop if the file runs no query, as most files do
        if self.query_lines.is_empty() {
            return;
        }

        // add each query under the number of its function. the index numbers the functions of a file in an order of its
        // own
        let (link_index, linked_file) = (self.file_typing.link_index, self.file_typing.linked_file);
        let function_indexes = link_index.order_functions(self.file_typing.file_facts);
        for (function_id, function_index) in (linked_file.first_function_id..).zip(function_indexes) {
            if let Some(query_line) = self.query_lines.get(&function_index) {
                self.called_queries.add_query(function_id, *query_line);
            }
        }
    }

    /// Says whether each closure around an operation runs with the function, as one of `each` or `DB::transaction`
    /// does. `Cache::remember` can leave its closure out, and a closure that no call takes can run at any time.
    fn runs_with_function(&self, first_context: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            let Some(php_context) = file_facts.contexts.get(context_id as usize) else {
                return true;
            };

            // look at the call that takes the closure
            let run_frequency = self.run_frequencies[context_id as usize];
            let receiving_call = file_facts.expression(php_context.list_or_call);
            let is_call_argument = matches!(
                receiving_call,
                PhpExpression::Call { .. } | PhpExpression::FunctionCall { .. }
            );

            // stop at a closure that can run at another time or not at all. a loop and a condition run with the
            // function
            let is_stored_or_later = matches!(run_frequency, RunFrequency::Once | RunFrequency::Later);
            if php_context.kind == ContextKind::Closure && (is_stored_or_later || !is_call_argument) {
                return false;
            }
            context_id = php_context.parent;
        }
        false
    }

    /// Says whether an operation names a cache, as `Cache::get`, `cache()` and `$this->cache->get` do.
    fn uses_cache(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let object_name = match self.file_typing.file_facts.expression(used_operation.object_value) {
            PhpExpression::Property {
                property_name: name_id, ..
            }
            | PhpExpression::ClassName(name_id) => link_index.name_table.text(name_id),
            _ => "",
        };

        // add the class of the object, which can name a cache too
        let used_names = [
            link_index.name_table.text(used_operation.operation_name),
            object_name,
            link_index.own_class_name(used_operation.object_type.class),
        ];
        used_names
            .iter()
            .any(|used_name| holds_any_word(used_name, &[CACHE_WORD]))
    }
}
