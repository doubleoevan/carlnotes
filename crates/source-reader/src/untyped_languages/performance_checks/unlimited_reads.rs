//! Finds the reads that return every row of a table.

use super::{PerformanceReader, TemplateRead};
use crate::linked_checks::{FoundCandidate, NameSet};
use crate::untyped_languages::facts::{Expression, FactId, FileFacts, UNKNOWN_EXPRESSION};
use crate::untyped_languages::linked_rules::TableReadMethods;
use crate::untyped_languages::name_roles::{MethodResult, QueriedValues};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueKind;

/// Names the parameter that limits the rows of a finder, and its index among the arguments.
const FINDER_LIMIT: (&str, usize) = ("limit", 2);

/// Names the column that a finder looks rows up by if its caller already knows them.
const KEY_COLUMN: &str = "id";

/// Limits the values that the search for the text of a query reads.
const MAXIMUM_TEXT_VALUES: usize = 64;

/// Limits the values that the search for a query among the arguments of a call reads.
const MAXIMUM_ARGUMENT_VALUES: usize = 256;

impl PerformanceReader<'_, '_, '_> {
    /// Keeps the functions that limit the rows of a query. Another object than that of the read can hold the limit, as
    /// in `$query->setLimit(20)` before `$database->setQuery($query)->loadObjectList()`.
    pub(super) fn read_row_limits(&mut self, used_operations: &[UsedOperation]) {
        for used_operation in used_operations {
            if used_operation.operation_kind == OperationKind::Method && self.limits_rows(used_operation) {
                self.limiting_functions.insert(used_operation.operation_fact.function);
            }
        }
    }

    /// Lists the queries with no limit that an operation reads every row of. Such a query is the object of the
    /// operation or one of its arguments, as in `render json: Rental.all`.
    pub(super) fn list_unlimited_queries(&self, used_operation: &UsedOperation) -> Vec<FactId> {
        if self.reads_every_row(used_operation) {
            return vec![used_operation.object_value];
        }

        // look for a listed method that reads what it gets
        let file_typing = self.file_typing;
        let method_name = file_typing.link_index.name_key(used_operation.operation_name);
        if !self.performance_lists.argument_readers.contains(&method_name)
            || used_operation.calls_project_method(file_typing)
        {
            return Vec::new();
        }

        // look for a query with no limit among the arguments
        let mut read_values = list_read_values(file_typing.file_facts, used_operation.argument_list);
        read_values.retain(|read_value| {
            let query_type = file_typing.value_type(*read_value);
            query_type.is_query() && !query_type.is_limited && !query_type.is_relation
        });
        read_values
    }

    /// Adds a read of every row. The candidate of a query that keeps its rows stands where the code makes the query, and
    /// the first read of the query counts for all of them.
    pub(super) fn add_unlimited_read(&mut self, used_operation: &UsedOperation, read_value: FactId) {
        let database_read = &self.performance_lists.database_read;
        let keeps_query_rows = self.file_typing.link_index.language_data.keeps_query_rows;
        if !keeps_query_rows || !self.file_typing.value_type(read_value).is_query() {
            self.add_candidate(database_read, used_operation);
            return;
        }

        // describe the query by the call that makes it. a method can read a variable that a later one sets
        let (made_value, last_line) = match self.find_assigned_value(read_value) {
            Some(assigned_value) => (assigned_value, u32::MAX),
            None => (read_value, used_operation.operation_fact.line),
        };
        let making_operation = self.find_making_operation(made_value, last_line);
        let making_operation = making_operation.unwrap_or(used_operation);
        let making_line = making_operation.operation_fact.line;
        if self.finds_no_row(making_operation) {
            return;
        }

        // add the candidate once for each query
        if self.found_queries.insert((made_value, making_line)) {
            let operation_text = making_operation.describe_operation(self.file_typing);
            self.found_candidates
                .push(FoundCandidate::new(making_line, database_read, operation_text));
        }
    }

    /// Lists each query with no limit that the code leaves to a template. A query that the code reads itself has its
    /// candidate already.
    pub(super) fn list_template_reads(&self) -> Vec<TemplateRead> {
        let file_typing = self.file_typing;
        let mut template_reads = Vec::new();
        for template_value in file_typing.link_index.linked_language.list_template_values(file_typing) {
            // look at each query that the variable can hold
            for made_value in file_typing.file_facts.list_choices(&template_value.last_value) {
                let query_type = file_typing.value_type(*made_value);
                if !query_type.is_query() || query_type.is_limited || query_type.is_relation {
                    continue;
                }

                // name the call that makes the query
                let making_operation = self.find_making_operation(*made_value, u32::MAX);
                let new_operation = making_operation.filter(|making_operation| {
                    let making_line = making_operation.operation_fact.line;
                    !self.found_queries.contains(&(*made_value, making_line)) && !self.finds_no_row(making_operation)
                });
                template_reads.extend(new_operation.map(|making_operation| TemplateRead {
                    variable_name: template_value.variable_name,
                    line: making_operation.operation_fact.line,
                    operation_text: making_operation.describe_operation(file_typing),
                }));
            }
        }
        template_reads
    }

    /// Says whether the query of an operation finds no row, as `Rental.none` does.
    fn finds_no_row(&self, making_operation: &UsedOperation) -> bool {
        let empty_queries = &self.performance_lists.empty_queries;
        let method_name = self.file_typing.link_index.name_key(making_operation.operation_name);
        empty_queries.contains(&method_name) || making_operation.follows_call(self.file_typing, empty_queries)
    }

    /// Says whether an operation reads every row that its query finds.
    fn reads_every_row(&self, used_operation: &UsedOperation) -> bool {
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
        let used_name = link_index.name_key(used_operation.operation_name);
        let has_query_text = performance_lists.rows_operations.contains(&used_name);
        let query_type = file_typing.to_started_query(used_operation.object_type, used_operation.operation_name);
        if query_type.kind == ValueKind::Query {
            // count a method that returns several rows. one such as `first()` returns one row, and the rows of a
            // relation belong to one owner. a method such as `all` reads the rows with some libraries alone
            let method_result = used_operation.find_query_result(file_typing);
            let used_type = file_typing.value_type(used_operation.operation_fact.expression);

            // leave out a limited query and one that names its rows
            let reads_rows = method_result.reads_every_row()
                || method_result == MethodResult::SameValue && used_type.kind == ValueKind::Rows;
            return reads_rows
                && !query_type.is_limited
                && !query_type.is_relation
                && !self.finds_known_rows(used_operation)
                && self.is_unlimited_text(used_operation).unwrap_or(!has_query_text);
        }

        // count a repository that reads every row with `findAll()` or with conditions and no limit
        let used_type = file_typing.value_type(used_operation.operation_fact.expression);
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

        // say whether a method returns rows
        let is_rows_method =
            |method_name: FactId| is_listed_method(method_name, |read_methods| &read_methods.returns_rows);

        // leave out a read with a limit in its function or in the text of its query
        if !is_rows_method(link_index.name_key(used_operation.operation_name))
            || self
                .limiting_functions
                .contains(&used_operation.operation_fact.function)
            || self.read_query_texts(used_operation.argument_list) == Some(false)
        {
            return false;
        }

        // look for an earlier call of the chain that runs a text, because the text has its own check
        let is_read_before = used_operation.call_chain.iter().any(|chain_call| {
            let method_name = link_index.name_key(chain_call.member_name);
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

    /// Says whether a call limits the rows of a query by its name, by one of its arguments or by the text of the query.
    fn limits_rows(&self, used_operation: &UsedOperation) -> bool {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        let method_name = file_typing.link_index.name_key(used_operation.operation_name);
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

    /// Says whether a call of a repository gives its finder a limit, as `findBy($criteria, null, 50)` does.
    pub(super) fn has_finder_limit(&self, used_operation: &UsedOperation) -> bool {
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
        let Expression::Array(item_list) = file_facts.expression(*search_criteria) else {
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
                Expression::Query {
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
                Expression::Query { is_unlimited_query, .. } => {
                    is_unlimited_text = Some(is_unlimited_query && is_unlimited_text.unwrap_or(true));
                }

                // go on with the values that the value is one of, and with the text of `$wpdb->prepare($sql, $id)`
                Expression::Choice(value_list)
                | Expression::Call {
                    argument_list: value_list,
                    ..
                } => waiting_values.extend(file_facts.list_values(value_list)),
                Expression::NamedArgument { argument_value, .. } => waiting_values.push(argument_value),
                _ => {}
            }
        }
        is_unlimited_text
    }

    /// Finds the value that the file gives to a variable of the object, if a value is such a variable.
    fn find_assigned_value(&self, read_value: FactId) -> Option<FactId> {
        let file_facts = self.file_typing.file_facts;
        let Expression::Property {
            object_value,
            property_name,
        } = file_facts.expression(read_value)
        else {
            return None;
        };
        let Expression::OwnObject(type_index) = file_facts.expression(object_value) else {
            return None;
        };

        // leave out a variable whose value the walk does not know
        let property_fact = file_facts.find_property(type_index, property_name)?;
        Some(property_fact.assigned_value).filter(|assigned_value| *assigned_value != UNKNOWN_EXPRESSION)
    }
}

/// Lists the values that a call gets, with the ones in a written list such as `{ rentals: Rental.all }`.
fn list_read_values(file_facts: &FileFacts, argument_list: FactId) -> Vec<FactId> {
    let mut read_values = Vec::new();
    let mut waiting_values = file_facts.list_values(argument_list).to_vec();
    for _ in 0..MAXIMUM_ARGUMENT_VALUES {
        let Some(waiting_value) = waiting_values.pop() else {
            break;
        };

        // go on with the values inside a list and after a name
        let value_expression = file_facts.expression(waiting_value);
        if matches!(
            value_expression,
            Expression::NamedArgument { .. } | Expression::Array(_)
        ) {
            file_facts.visit_inner_values(value_expression, &mut |inner_value| waiting_values.push(inner_value));
        } else {
            read_values.push(waiting_value);
        }
    }

    // return the values that hold no other one
    read_values
}
