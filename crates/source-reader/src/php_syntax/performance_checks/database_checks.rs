//! Finds the queries that run once for each element of a list and the reads that return every row of a table.

use super::PerformanceReader;
use crate::linked_checks::NameSet;
use crate::php_syntax::facts::{FactId, NO_FACT, PhpExpression};
use crate::php_syntax::linked_rules::TableReadMethods;
use crate::php_syntax::loaded_relations::{list_declared_relation_names, to_relation_path};
use crate::php_syntax::name_roles::{ClassRoles, MethodResult, QueriedValues};
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_types::ValueKind;
use crate::type_ref::TypeRef;

/// Names the parameter that limits the rows of a finder, and its index among the arguments.
const FINDER_LIMIT: (&str, usize) = ("limit", 2);

/// Names the column that a finder looks rows up by if its caller already knows them.
const KEY_COLUMN: &str = "id";

/// Limits the values that the search for the text of a query reads.
const MAXIMUM_TEXT_VALUES: usize = 64;

impl PerformanceReader<'_, '_, '_> {
    /// Counts the calls that load each relation, and keeps the relations that a function checks a row for.
    pub(super) fn read_loaded_relation_names(&mut self, used_operations: &[UsedOperation]) {
        let link_index = self.file_typing.link_index;
        for loaded_relation_name in &self.file_typing.file_facts.loaded_relation_names {
            for relation_name in list_declared_relation_names(link_index.name_table.text(*loaded_relation_name)) {
                *self.loading_call_counts.entry(relation_name).or_default() += 1;
            }
        }

        // find a call such as `$order->relationLoaded('customer')`, which names the relation as its only argument
        for used_operation in used_operations {
            let method_name = link_index.lower_name(used_operation.operation_name);
            if !self.performance_lists.relation_check_methods.contains(&method_name) {
                continue;
            }

            // read the name of the relation
            let file_facts = self.file_typing.file_facts;
            if let [relation_value] = file_facts.list_values(used_operation.argument_list)
                && let PhpExpression::Text(relation_name) = file_facts.expression(*relation_value)
            {
                // keep the relation for the function around the call
                let checked_relation = (used_operation.php_operation.function, relation_name);
                self.checked_relations.insert(checked_relation);
            }
        }
    }

    /// Keeps the functions that limit the rows of a query. Another object than that of the read can hold the limit, as
    /// in `$query->setLimit(20)` before `$database->setQuery($query)->loadObjectList()`.
    pub(super) fn read_row_limits(&mut self, used_operations: &[UsedOperation]) {
        for used_operation in used_operations {
            if used_operation.operation_kind == OperationKind::Method && self.limits_rows(used_operation) {
                self.limiting_functions.insert(used_operation.php_operation.function);
            }
        }
    }

    /// Says whether a call limits the rows of a query by its name, by one of its arguments or by the text of the query.
    fn limits_rows(&self, used_operation: &UsedOperation) -> bool {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let method_name = file_typing.link_index.lower_name(used_operation.operation_name);
        if performance_lists.row_limits.contains(&method_name) {
            return true;
        }

        // look for a limit among the arguments, as in `findAll(20)`
        let argument_count = file_typing.file_facts.list_values(used_operation.argument_list).len();
        let has_limit_argument = performance_lists.table_read_methods.iter().any(|read_methods| {
            let limit_argument_count = read_methods.limit_argument_counts.get(&method_name);
            limit_argument_count.is_some_and(|limit_argument_count| argument_count >= *limit_argument_count)
                && self.starts_at_listed_type(used_operation, read_methods)
        });

        // look for a limit in the text of `setQuery`, which a later call runs
        let is_limited_text = !used_operation.runs_query(file_typing)
            && self.read_query_texts(used_operation.argument_list) == Some(false);
        has_limit_argument || is_limited_text
    }

    /// Says whether the chain of an operation starts at a value of one of the classes that a read is listed for.
    fn starts_at_listed_type(&self, used_operation: &UsedOperation, read_methods: &TableReadMethods) -> bool {
        let link_index = self.file_typing.link_index;
        let mut listed_types = read_methods.types.iter();
        listed_types.any(|type_name| link_index.is_type(used_operation.root_type.class, *type_name))
    }

    /// Says whether an operation returns every row that a framework's own query finds, as `$this->orders->findAll()`
    /// does.
    fn reads_whole_query(&self, used_operation: &UsedOperation) -> bool {
        let (link_index, performance_lists) = (self.file_typing.link_index, self.performance_lists);

        // look for a method in the lists of the types that the operation starts at
        let is_listed_method = |method_name: FactId, to_methods: fn(&TableReadMethods) -> &NameSet| {
            let mut table_read_methods = performance_lists.table_read_methods.iter();
            table_read_methods.any(|read_methods| {
                to_methods(read_methods).contains(&method_name)
                    && self.starts_at_listed_type(used_operation, read_methods)
            })
        };

        // leave out a read with a limit in its function or in the text of its query
        let is_rows_method =
            |method_name: FactId| is_listed_method(method_name, |read_methods| &read_methods.returns_rows);
        if !is_rows_method(link_index.lower_name(used_operation.operation_name))
            || self.limiting_functions.contains(&used_operation.php_operation.function)
            || self.read_query_texts(used_operation.argument_list) == Some(false)
        {
            return false;
        }

        // look for an earlier call of the chain that runs a text, because the text has its own check
        let is_read_before = used_operation.call_chain.iter().any(|chain_call| {
            let method_name = link_index.lower_name(chain_call.member_name);
            let argument_values = self.file_typing.file_facts.list_values(chain_call.argument_list);
            let is_text_query = performance_lists.text_queries.contains(&method_name) && !argument_values.is_empty();
            let has_query_text = performance_lists.rows_operations.contains(&method_name)
                && self.read_query_texts(chain_call.argument_list).is_some();

            // look for an earlier call that is the read itself or a read of one row
            let is_row_method = is_listed_method(method_name, |read_methods| &read_methods.returns_row);
            is_text_query || has_query_text || is_row_method || is_rows_method(method_name)
        });
        !is_read_before
    }

    /// Says whether an operation runs a query once for each element of a list. The first read of a lazy relation in a
    /// loop counts for all of its reads there.
    pub(super) fn is_loop_query(&mut self, used_operation: &UsedOperation, has_query: bool) -> bool {
        let lazy_relation = self.find_lazy_relation(used_operation);
        if lazy_relation.is_none() && !has_query {
            return false;
        }

        // leave out a relation that the code around the operation checks for, because the rows can bring it
        let is_checked_relation = lazy_relation.is_some_and(|(_, relation_name)| {
            let checked_relation = (used_operation.php_operation.function, relation_name);
            self.checked_relations.contains(&checked_relation)
        });
        if is_checked_relation || self.finds_every_relation(used_operation) {
            return false;
        }

        // find what repeats the query
        let is_limited_read = self.is_limited_read(used_operation);
        let repeating_context = self.find_repeating_context(used_operation.php_operation, is_limited_read);
        let Some(context_id) = repeating_context else {
            return false;
        };

        // keep the first read of the relation in this loop
        lazy_relation.is_none_or(|(owner_class, relation_name)| {
            self.found_relations.insert((context_id, owner_class, relation_name))
        })
    }

    /// Finds the relation that an operation reads from the database: a relation of one of many rows that came without
    /// it. Returns the class of the row and the relation's name.
    fn find_lazy_relation(&self, used_operation: &UsedOperation) -> Option<(TypeRef, FactId)> {
        let (file_typing, object_type) = (self.file_typing, used_operation.object_type);
        if object_type.kind != ValueKind::Row || !object_type.is_item {
            return None;
        }
        let link_index = file_typing.link_index;
        let used_type = file_typing.value_type(used_operation.php_operation.expression);

        // return a relation that a model loads as the code reads its property
        if !link_index.class_roles(object_type.class).has(ClassRoles::ENTITY) {
            let is_lazy_read =
                used_operation.operation_kind == OperationKind::Property && used_type.is_lazy && used_type.holds_rows();
            let has_eager_loading = link_index.has_eager_loading(file_typing.linked_file.project_id);
            return (is_lazy_read && !has_eager_loading).then_some((object_type.class, used_operation.operation_name));
        }

        // return a relation whose rows an entity loads as the code reads them
        if used_type.is_lazy && used_type.kind == ValueKind::Rows {
            return Some((object_type.class, used_operation.operation_name));
        }

        // return a relation whose one row an entity loads as the code reads a member of it that is no key
        let member_name = link_index.lower_name(used_operation.operation_name);
        if !object_type.is_lazy || self.performance_lists.key_members.contains(&member_name) {
            return None;
        }
        match file_typing.file_facts.expression(used_operation.object_value) {
            PhpExpression::Call {
                object_value,
                method_name: member_name,
                ..
            }
            | PhpExpression::Property {
                object_value,
                property_name: member_name,
            } => Some((file_typing.value_type(object_value).class, member_name)),
            _ => Some((object_type.class, NO_FACT)),
        }
    }

    /// Says whether a call such as `$order->loadMissing('customer')` finds every relation that it names on its rows, so
    /// that it runs no query.
    fn finds_every_relation(&self, used_operation: &UsedOperation) -> bool {
        let (file_typing, link_index) = (self.file_typing, self.file_typing.link_index);
        let method_name = link_index.lower_name(used_operation.operation_name);
        if !self.performance_lists.missing_relation_methods.contains(&method_name) {
            return false;
        }

        // read the names of the relations. a call with names that the link cannot read may find them all
        let argument_values = file_typing.file_facts.list_values(used_operation.argument_list);
        let Some(relation_names) = file_typing.list_relation_names(argument_values) else {
            return true;
        };

        // take the loaded relations of an API resource's row from the code that passes the row to it
        let passed_row = file_typing.find_passed_row(used_operation.object_value);
        let relation_set_id = passed_row.unwrap_or(used_operation.object_type).relation_set_id;
        let loaded_relations = &link_index.loaded_relations;
        let is_declared_relation_set =
            passed_row.is_none() && loaded_relations.is_declared_relation_set(relation_set_id);
        relation_names.iter().all(|relation_name| {
            let relation_path = to_relation_path(relation_name);

            // count the calls that load the relation, because this one is among them. the row of a declared type brings
            // what its file loads
            let loading_calls = self.loading_call_counts.get(relation_path).copied();
            let is_loaded_elsewhere = !is_declared_relation_set || loading_calls.unwrap_or_default() > 1;
            is_loaded_elsewhere && loaded_relations.contains_relation(relation_set_id, relation_path)
        })
    }

    /// Says whether an operation reads a limited number of rows.
    fn is_limited_read(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let method_roles = link_index.find_method_roles(used_operation.operation_name);
        used_operation.object_type.is_limited
            || method_roles.result_on_query == MethodResult::LimitedRows
            || self.has_finder_limit(used_operation)
    }

    /// Says whether an operation reads every row that its query finds.
    pub(super) fn reads_every_row(&self, used_operation: &UsedOperation) -> bool {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let link_index = file_typing.link_index;

        // read the text of a query that a function such as `mysqli_query` runs
        if used_operation.is_listed_function(file_typing, &performance_lists.rows_functions) {
            return self.is_unlimited_text(used_operation) == Some(true);
        }

        // leave out a method of the project, which is no query itself
        if used_operation.operation_kind != OperationKind::Method || used_operation.calls_project_method(file_typing) {
            return false;
        }

        // read the type of the query. `get()` returns every row of one with no limit, and the query can also be a text
        // with a limit of its own
        let used_name = link_index.lower_name(used_operation.operation_name);
        let has_query_text = performance_lists.rows_operations.contains(&used_name);
        let query_type = file_typing.to_started_query(used_operation.object_type, used_operation.operation_name);
        if query_type.kind == ValueKind::Query {
            // count a method that returns several rows. one such as `first()` returns one row
            let method_roles = link_index.find_method_roles(used_operation.operation_name);
            return method_roles.result_on_query == MethodResult::Rows
                && !query_type.is_limited
                && !self.finds_known_rows(used_operation)
                && self.is_unlimited_text(used_operation).unwrap_or(!has_query_text);
        }

        // count a repository that reads every row with `findAll()` or with conditions and no limit
        let used_type = file_typing.value_type(used_operation.php_operation.expression);
        if used_operation.to_queried_value(file_typing) == QueriedValues::REPOSITORY {
            return used_type.kind == ValueKind::Rows
                && !self.has_finder_limit(used_operation)
                && !self.finds_known_rows(used_operation);
        }

        // count a framework's own query, which returns every row too
        if self.reads_whole_query(used_operation) {
            return true;
        }

        // read the text of a query that any other call runs. if only the text says so, a condition can still name a few
        // rows, such as the pictures of one product
        let is_unlimited_query = has_query_text
            && used_operation.runs_query(file_typing)
            && self.is_unlimited_text(used_operation) == Some(true);
        is_unlimited_query && (used_operation.runs_listed_query(file_typing) || self.reads_whole_table(used_operation))
    }

    /// Says whether a call of a repository gives its finder a limit, as `findBy($criteria, null, 50)` does.
    fn has_finder_limit(&self, used_operation: &UsedOperation) -> bool {
        if used_operation.to_queried_value(self.file_typing) != QueriedValues::REPOSITORY {
            return false;
        }

        // look for the limit, which is an argument of its own
        let (limit_name, limit_index) = FINDER_LIMIT;
        self.file_typing
            .find_argument(used_operation.argument_list, limit_name, limit_index)
            .is_some()
    }

    /// Says whether a finder looks its rows up by their keys, as `findBy(['id' => $ids])` does.
    fn finds_known_rows(&self, used_operation: &UsedOperation) -> bool {
        let file_facts = self.file_typing.file_facts;
        let Some(search_criteria) = file_facts.list_values(used_operation.argument_list).first() else {
            return false;
        };
        let PhpExpression::Array(item_list) = file_facts.expression(*search_criteria) else {
            return false;
        };

        // look for the key column among the keys. an array's list has a key before each value
        let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
        item_pairs
            .iter()
            .any(|[key_value, _]| self.file_typing.read_text(*key_value) == Some(KEY_COLUMN))
    }

    /// Says whether the text of an operation's query reads rows with no limit, or nothing if the code shows no text.
    /// The text is an argument of the operation or of an earlier call, as in `$pdo->prepare($sql)->execute()`.
    fn is_unlimited_text(&self, used_operation: &UsedOperation) -> Option<bool> {
        let earlier_arguments = used_operation
            .call_chain
            .iter()
            .rev()
            .map(|chain_call| chain_call.argument_list);

        // read the arguments of the operation first
        let mut argument_lists = [used_operation.argument_list].into_iter().chain(earlier_arguments);
        argument_lists.find_map(|argument_list| self.read_query_texts(argument_list))
    }

    /// Says whether no text of a query among the arguments of an operation has a condition for the rows.
    fn reads_whole_table(&self, used_operation: &UsedOperation) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut query_texts = used_operation.list_query_texts(self.file_typing).into_iter();
        query_texts.all(|query_text| {
            !matches!(
                file_facts.expression(query_text),
                PhpExpression::Query {
                    has_condition: true,
                    ..
                }
            )
        })
    }

    /// Reads the texts of queries among arguments. A text that is one of several is unlimited only if all of them are.
    fn read_query_texts(&self, argument_list: FactId) -> Option<bool> {
        let file_facts = self.file_typing.file_facts;
        let mut waiting_values = file_facts.list_values(argument_list).to_vec();
        let mut is_unlimited_text = None;

        // read each text and what can hold one
        for _ in 0..MAXIMUM_TEXT_VALUES {
            let Some(waiting_value) = waiting_values.pop() else {
                break;
            };
            match file_facts.expression(waiting_value) {
                PhpExpression::Query { is_unlimited_query, .. } => {
                    is_unlimited_text = Some(is_unlimited_query && is_unlimited_text.unwrap_or(true));
                }

                // go on with the values that the value is one of, and with the text of `$wpdb->prepare($sql, $id)`
                PhpExpression::Choice(value_list)
                | PhpExpression::Call {
                    argument_list: value_list,
                    ..
                } => waiting_values.extend(file_facts.list_values(value_list)),
                PhpExpression::NamedArgument { argument_value, .. } => waiting_values.push(argument_value),
                _ => {}
            }
        }
        is_unlimited_text
    }
}
