//! Says whether an operation runs a database query, and lists the texts of the queries that a call gets.

use super::{OperationKind, UsedOperation};
use crate::name_table::FactId;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::name_roles::{ClassRoles, MethodResult, QueriedValues};
use crate::untyped_languages::name_words::holds_any_word;
use crate::untyped_languages::value_types::ValueKind;
use crate::untyped_languages::value_typing::FileTyping;

/// Limits the values that the search for a query in the arguments of one call reads.
const MAXIMUM_ARGUMENT_VALUES: usize = 64;

impl UsedOperation {
    /// Lists the texts of queries that a call runs or gets ready. The object of the call does not matter.
    pub fn list_query_texts(&self, file_typing: &FileTyping<'_, '_>) -> Vec<FactId> {
        let query_texts = self.find_query_texts(file_typing);
        if query_texts.is_empty() {
            return query_texts;
        }

        // return the texts only if the name of the call says that it runs a query or gets one ready. a label such as
        // `Select a page from the list` starts like a query too
        let linked_rules = &file_typing.link_index.linked_rules;
        let is_query_call = self.has_word_in_name(file_typing, &linked_rules.query_call_words)
            || self.has_word_in_name(file_typing, &linked_rules.preparing_call_words);
        match is_query_call {
            true => query_texts,
            false => Vec::new(),
        }
    }

    /// Finds the texts of queries among the arguments of a call, and among the values that an argument is one of.
    fn find_query_texts(&self, file_typing: &FileTyping<'_, '_>) -> Vec<FactId> {
        if !matches!(self.operation_kind, OperationKind::Method | OperationKind::Function) {
            return Vec::new();
        }

        // read each argument, and go on to the values inside a choice, a changed variable or a label
        let file_facts = file_typing.file_facts;
        let mut query_texts = Vec::new();
        let mut waiting_values = file_facts.list_values(self.argument_list).to_vec();
        for _ in 0..MAXIMUM_ARGUMENT_VALUES {
            let Some(waiting_value) = waiting_values.pop() else {
                break;
            };
            match file_facts.expression(waiting_value) {
                Expression::Query { .. } => query_texts.push(waiting_value),
                Expression::Choice(choice_list) => waiting_values.extend(file_facts.list_values(choice_list)),
                Expression::ChangedVariable {
                    earlier_value: inner_value,
                    ..
                }
                | Expression::NamedArgument {
                    argument_value: inner_value,
                    ..
                } => waiting_values.push(inner_value),
                _ => {}
            }
        }
        query_texts
    }

    /// Says whether the name of a call holds one of some words in lower case.
    fn has_word_in_name(&self, file_typing: &FileTyping<'_, '_>, name_words: &[String]) -> bool {
        holds_any_word(file_typing.link_index.name_table.text(self.operation_name), name_words)
    }

    /// Says whether the operation runs a database query: a listed operation, or a call that gets the text of one.
    pub fn runs_query(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        *self
            .has_query
            .get_or_init(|| self.runs_listed_query(file_typing) || self.runs_query_text(file_typing))
    }

    /// Says whether a call runs the text of a query that it gets.
    fn runs_query_text(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let linked_rules = &file_typing.link_index.linked_rules;
        !self.find_query_texts(file_typing).is_empty()
            && self.has_word_in_name(file_typing, &linked_rules.query_call_words)
            && !self.has_word_in_name(file_typing, &linked_rules.preparing_call_words)
    }

    /// Says whether the operation is one of the listed operations that run a database query.
    pub fn runs_listed_query(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let link_index = file_typing.link_index;
        let is_own_call = file_typing.called_function(self.operation_fact.expression).is_some();
        if self.operation_kind == OperationKind::Function {
            let function_roles = link_index.find_function_roles(self.operation_name);
            return !is_own_call && function_roles.is_some_and(|function_roles| function_roles.is_query_function);
        }

        // count a method of a query. a model that declares one such as `save` itself passes the call on, and a row's
        // own method can have the name of a listed one
        let queried_value = self.to_queried_value(file_typing);
        let is_row = queried_value == QueriedValues::ROW;
        if self.operation_kind == OperationKind::Method
            && (is_row || !is_own_call)
            && self.runs_query_method(file_typing, queried_value)
        {
            return true;
        }

        // count a repository's method that returns rows, such as `findByStatus`
        let has_rows = file_typing.value_type(self.operation_fact.expression).holds_rows();
        if !is_own_call && has_rows && queried_value == QueriedValues::REPOSITORY {
            return true;
        }
        self.is_listed(file_typing, &link_index.linked_rules.database_operations)
            && !self.calls_project_method(file_typing)
            && !self.reads_result(file_typing)
    }

    /// Says whether the operation's method runs a query on a kind of value.
    pub fn runs_query_method(&self, file_typing: &FileTyping<'_, '_>, queried_value: QueriedValues) -> bool {
        let link_index = file_typing.link_index;
        let method_roles = link_index.find_method_roles(self.operation_name);

        // count a method whose block reads the rows, unless they came with their owner
        if self.has_block(file_typing) && method_roles.result_with_block != MethodResult::Unknown {
            return queried_value == QueriedValues::QUERY;
        }

        // leave out a call such as `find()` with no argument, which only starts a query, and the count of a relation
        // that a column of its owner holds
        let has_argument = !file_typing.file_facts.list_values(self.argument_list).is_empty();
        let can_run_query = has_argument || !method_roles.can_start_query_without_arguments;
        can_run_query
            && method_roles.queried_values.has(queried_value)
            && !link_index.linked_language.reads_counted_column(file_typing, self)
    }

    /// Says whether the operation's last argument is a closure, which is the block of a call in Ruby.
    pub fn has_block(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let file_facts = file_typing.file_facts;
        let last_argument = file_facts.list_values(self.argument_list).last();
        last_argument
            .is_some_and(|last_argument| matches!(file_facts.expression(*last_argument), Expression::Closure(_)))
    }

    /// Says what the operation's method returns for a query.
    pub fn find_query_result(&self, file_typing: &FileTyping<'_, '_>) -> MethodResult {
        let method_roles = file_typing.link_index.find_method_roles(self.operation_name);
        method_roles.find_query_result(self.has_block(file_typing))
    }

    /// Says whether an earlier call of the chain already ran the query, as `executeQuery` does in
    /// `$connection->executeQuery($sql)->fetchAllAssociative()`.
    fn reads_result(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let link_index = file_typing.link_index;
        let is_root_type = |type_name| link_index.is_type(self.root_type.class, type_name);
        let chain_names = self.list_chain_names(file_typing);

        // read each earlier call with the calls before it
        let database_operations = &link_index.linked_rules.database_operations;
        chain_names.iter().enumerate().any(|(call_index, call_name)| {
            database_operations.has_operation(is_root_type, &chain_names[..call_index], *call_name)
        })
    }

    /// Returns the kind of value that a method is called on.
    pub fn to_queried_value(&self, file_typing: &FileTyping<'_, '_>) -> QueriedValues {
        let started_query = file_typing.to_started_query(self.object_type, self.operation_name);
        if started_query.is_query() {
            return match started_query.is_loaded_relation() {
                true => QueriedValues::LOADED_RELATION,
                false => QueriedValues::QUERY,
            };
        }

        // tell any other value by its type's kind and by the roles of its class
        let class_roles = file_typing.link_index.class_roles(self.object_type.class);
        match self.object_type.kind {
            ValueKind::Row => QueriedValues::ROW,
            ValueKind::Rows => QueriedValues::ROWS,
            ValueKind::Repository => QueriedValues::REPOSITORY,
            ValueKind::Object if class_roles.has(ClassRoles::REPOSITORY) => QueriedValues::REPOSITORY,
            ValueKind::Object if class_roles.has(ClassRoles::ENTITY_MANAGER) => QueriedValues::ENTITY_MANAGER,
            _ => QueriedValues::default(),
        }
    }
}
