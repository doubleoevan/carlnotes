//! Finds the queries that run once for each item of a list and the reads with no limit on their rows.

use super::PerformanceReader;
use super::query_values::QueryRows;
use super::repeating_contexts::RunFrequency;
use crate::csharp_syntax::listed_operations::{has_leading_word, has_whole_word};
use crate::csharp_syntax::value_type_lists::TASK_CALL_ENDING;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{
    ContextKind, Expression, FactId, FirstArgumentKind, TextKind, UNKNOWN_EXPRESSION, to_operation_index,
};
use crate::typed_languages::link_index::to_name_without_type_count;
use crate::typed_languages::value_types::ValueType;

impl PerformanceReader<'_, '_, '_> {
    /// Says whether the file declares a migration, holds the migrations of its folder or stands in a folder of them.
    pub(super) fn is_migration(&mut self) -> bool {
        let migration_folders = &self.performance_lists.loop_query.migration_folders;
        let is_listed_name = |class_name: &str| {
            migration_folders
                .iter()
                .any(|folder_name| folder_name.eq_ignore_ascii_case(class_name))
        };

        // compare the name of the file and of each folder
        let file_path = self.file_typing.file_scope.path();
        let (folder_path, file_name) = file_path.rsplit_once('/').unwrap_or(("", file_path));
        let is_migration_folder =
            |folder_name: &str| is_listed_name(folder_name) || has_whole_word(folder_name, migration_folders);
        if is_listed_name(file_name.trim_end_matches(".cs")) || folder_path.split('/').any(is_migration_folder) {
            return true;
        }

        // a migration in another folder extends one of the listed types
        let migration_types = &self.performance_lists.loop_query.migration_types;
        let supertype_names = self
            .file_typing
            .file_facts()
            .types
            .iter()
            .flat_map(|type_fact| &type_fact.supertypes);

        // compare each of them with the list
        supertype_names.copied().any(|written_type| {
            let written_supertype = self.file_typing.file_scope.type_of_written(written_type);
            self.file_typing.has_listed_type(written_supertype, migration_types)
        })
    }

    /// Adds an operation that runs a query for each item of a list, and one that reads every row of a query.
    pub(super) fn read_database_operation(&mut self, used_operation: &UsedOperation) {
        let run_frequency = self.frequency_of_context(used_operation.operation_fact.context);
        if !used_operation.is_call || run_frequency == RunFrequency::InQuery {
            return;
        }

        // the rows of the query before the call decide both checks
        let query_lists = &self.performance_lists.queries;
        let called_name = used_operation.operation_fact.name;
        let is_load_operation = query_lists.load_operations.contains(&called_name);
        let is_run_operation = is_load_operation || query_lists.run_operations.contains(&called_name);

        // a method of the app has a query only if its own code has one
        let called_method = used_operation.operation_resolution.found_member;
        let is_app_method = called_method.is_some_and(|found_member| self.file_typing.is_app_member(&found_member));
        let query_rows = if is_run_operation && !is_app_method {
            self.find_query_rows(used_operation.operation_fact.receiver)
        } else {
            None
        };

        // note the query, or the call that can lead to one
        let has_query = query_rows.is_some() || self.is_query_call(used_operation);
        if has_query {
            self.read_own_query(&used_operation.operation_fact);
        } else {
            self.read_loop_call(used_operation);
            self.read_helper_call(used_operation);
        }

        // list a query that runs more than once
        if has_query && run_frequency > RunFrequency::Once && !self.can_be_subquery(used_operation) {
            self.add_candidate(&self.performance_lists.loop_query.check_name, used_operation);
        }

        // list a read of every row
        let is_unlimited_load = is_load_operation && query_rows == Some(QueryRows::Every);
        if is_unlimited_load || self.has_unlimited_rows(used_operation) {
            self.add_candidate(&self.performance_lists.database_read.check_name, used_operation);
        }
    }

    /// Says whether a call can be a part of a query around it. No query can hold a call that returns a task.
    fn can_be_subquery(&mut self, used_operation: &UsedOperation) -> bool {
        !used_operation.operation_resolution.value_type.is_task
            && self.can_be_in_query(used_operation.operation_fact.context)
    }

    /// Reads each query that a `foreach` walks. The loop runs the query and calls nothing for it. One inside another
    /// loop runs once for each item of the outer one.
    pub(super) fn read_loop_queries(&mut self) {
        let file_facts = self.file_typing.file_facts();
        for context_fact in &file_facts.contexts {
            // look at the loops over the result of a call or of a member
            let is_loop = context_fact.kind == ContextKind::Loop;
            let Some(operation_index) = to_operation_index(context_fact.receiver).filter(|_| is_loop) else {
                continue;
            };
            if self.is_query(context_fact.receiver)
                && let Some(used_operation) = UsedOperation::read(self.file_typing, operation_index)
            {
                // the loop itself runs the query once
                self.read_own_query(&used_operation.operation_fact);
                let outer_frequency = self.frequency_of_context(context_fact.parent);
                if matches!(outer_frequency, RunFrequency::WhileTrue | RunFrequency::EachItem) {
                    self.add_candidate(&self.performance_lists.loop_query.check_name, &used_operation);
                }
            }
        }
    }

    /// Says whether a call runs a query, by the lists of the rules or by its own name.
    fn is_query_call(&mut self, used_operation: &UsedOperation) -> bool {
        let loop_lists = &self.performance_lists.loop_query;
        if used_operation.is_listed(&loop_lists.query_operations) || self.has_unlisted_query(used_operation) {
            return true;
        }

        // a call of a repository that saves later runs a query only if an argument such as `autoSave: true` says so. a
        // call with a key deletes the row at once
        let file_facts = self.file_typing.file_facts();
        let argument_ids = file_facts.list_arguments(&used_operation.operation_fact);
        if used_operation.is_listed(&loop_lists.saving_operations) {
            // the arguments decide whether such a call saves at once
            let mut later_arguments = argument_ids.iter().skip(1).copied();
            let is_saved = later_arguments.any(|argument_id| file_facts.is_constant(argument_id));
            let first_argument = argument_ids.first().copied();
            let has_key_argument = used_operation.is_listed(&loop_lists.key_operations);
            return is_saved
                || (has_key_argument && first_argument.is_some_and(|argument_id| self.is_row_key(argument_id)));
        }

        // a retry policy has methods with the names of Dapper. those take the work as a lambda
        let has_known_argument = argument_ids
            .first()
            .is_some_and(|argument_id| *argument_id != UNKNOWN_EXPRESSION);

        // a call on a value of an unknown type needs an argument that the reader knows
        let is_known_receiver = !used_operation.operation_resolution.receiver_type.base_type.is_none();
        (is_known_receiver || has_known_argument)
            && self
                .file_typing
                .is_extension_call(used_operation, &loop_lists.query_extensions)
    }

    /// Says whether a call runs a query through a method that is neither listed nor a part of the read. The name of the
    /// call tells it, or the query that its first argument writes. A verb is enough on a connection.
    fn has_unlisted_query(&mut self, used_operation: &UsedOperation) -> bool {
        let (operation_fact, operation_resolution) =
            (&used_operation.operation_fact, &used_operation.operation_resolution);
        let loop_lists = &self.performance_lists.loop_query;
        let called_text = self.file_typing.link_index().name_table.text(operation_fact.name);
        let has_verb = has_leading_word(called_text, &loop_lists.query_verbs);
        let is_helper = loop_lists.helper_operations.contains(&operation_fact.name);

        // the code of a method of the read says more than its name
        if operation_resolution.found_member.is_some() || !(has_verb || is_helper) {
            return false;
        }

        // on a value of a known type, a verb is enough only if the value is a connection
        let receiver_type = operation_resolution.receiver_type;
        if self.file_typing.is_known_type(receiver_type) {
            return has_verb
                && !loop_lists.connection_members.contains(&operation_fact.name)
                && self
                    .file_typing
                    .has_listed_type(receiver_type, &loop_lists.connection_types);
        }

        // on a repository of a package, a name that ends with `Async` or starts with a verb for reading is enough
        let reads_rows =
            called_text.ends_with(TASK_CALL_ENDING) || has_leading_word(called_text, &loop_lists.repository_verbs);
        is_helper || self.has_query_text(operation_fact) || (reads_rows && self.is_unlisted_repository(receiver_type))
    }

    /// Says whether a type is a repository of a package that no rule lists, such as `IRepository<Order>`.
    fn is_unlisted_repository(&self, receiver_type: ValueType) -> bool {
        let name_table = &self.file_typing.link_index().name_table;
        let outside_name = receiver_type.base_type.to_outside();
        let name_without_type_count =
            outside_name.and_then(|type_name| to_name_without_type_count(name_table.text(type_name)));

        // the end of its name says what the type is
        let repository_endings = &self.performance_lists.loop_query.repository_endings;
        name_without_type_count.is_some_and(|name_without_type_count| {
            repository_endings
                .iter()
                .any(|name_ending| name_without_type_count.ends_with(name_ending))
        })
    }

    /// Says whether a value is the text of a query. A value inside it can change.
    pub(super) fn is_query_text(&mut self, expression_id: FactId) -> bool {
        self.file_typing.has_origin(expression_id, |file_typing, value_id| {
            let file_facts = file_typing.file_facts();
            let mut text_id = value_id;
            while let Expression::Joined { left_value, .. } = file_facts.expression(text_id) {
                text_id = left_value;
            }
            matches!(
                file_facts.expression(text_id),
                Expression::KnownText(TextKind::Query) | Expression::UnlimitedSelect
            )
        })
    }

    /// Says whether a value is the key of a row: a value of a known type that is no type of the repository.
    fn is_row_key(&mut self, expression_id: FactId) -> bool {
        self.file_typing.type_of(expression_id).base_type.to_outside().is_some()
    }

    /// Says whether a call that takes a query, or the text of one, returns every row. A call with no query returns a
    /// whole table, and one with a lambda returns each row that the lambda picks.
    fn is_unlimited_read(&mut self, used_operation: &UsedOperation, query_argument: Option<FactId>) -> bool {
        let is_known_receiver = !used_operation.operation_resolution.receiver_type.base_type.is_none();
        match query_argument {
            None => is_known_receiver,
            Some(UNKNOWN_EXPRESSION) => {
                is_known_receiver && used_operation.operation_fact.first_argument_kind == FirstArgumentKind::Lambda
            }
            Some(argument_id) => {
                self.is_unlimited_text(argument_id) || self.find_query_rows(argument_id) == Some(QueryRows::Every)
            }
        }
    }

    /// Says whether a call returns every row that a listed operation finds. A value of the repository among its
    /// arguments can hold a limit.
    fn has_unlimited_rows(&mut self, used_operation: &UsedOperation) -> bool {
        let database_read_lists = &self.performance_lists.database_read;
        let file_facts = self.file_typing.file_facts();
        let argument_ids = file_facts.list_arguments(&used_operation.operation_fact);
        let text_extensions = &database_read_lists.text_extensions;
        let has_query_argument = used_operation.is_listed(&database_read_lists.text_operations)
            || self.file_typing.is_extension_call(used_operation, text_extensions);

        // the query of the call says how many rows it returns
        if has_query_argument {
            return self.is_unlimited_read(used_operation, argument_ids.first().copied());
        }

        // the name of any other listed call says that it loads every row
        let load_extensions = &database_read_lists.load_extensions;
        let is_row_load = used_operation.is_listed(&database_read_lists.load_operations)
            || self.file_typing.is_extension_call(used_operation, load_extensions);

        // a value of the repository can hold a limit
        let mut has_project_type = |argument_id: FactId| {
            let argument_type = self.file_typing.type_of(argument_id);
            argument_type.base_type.to_project().is_some()
        };
        is_row_load && !argument_ids.iter().any(|argument_id| has_project_type(*argument_id))
    }
}
