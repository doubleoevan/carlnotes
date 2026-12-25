//! Follows a value back to the table that its query reads and finds what limits the rows on the way.

use super::PerformanceReader;
use crate::csharp_syntax::listed_operations::has_whole_word;
use crate::typed_languages::check_candidates::to_own_name;
use crate::typed_languages::facts::{Expression, FactId, to_operation_index};
use crate::typed_languages::project_types::MEMBER_UNLIMITED_SELECT;
use crate::typed_languages::value_types::ValueType;

/// Limits the calls, the names and the members between a query and its table.
const MAXIMUM_QUERY_STEPS: usize = 32;

/// Says how many rows a query returns.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum QueryRows {
    /// Returns every row that matches.
    Every,
    /// Returns as many rows as the code allows.
    Limited,
    /// Returns as many rows as code elsewhere allows, or every one.
    Unknown,
}

/// Says where the walk from a value back to its table goes on.
#[derive(Clone, Copy, Debug)]
pub(super) enum QueryStep {
    /// Goes on with the value before a call or behind a name.
    Before {
        /// Marks that value.
        value_id: FactId,
        /// Says what the step does to the rows.
        limited_rows: Option<QueryRows>,
        /// Says which rows the step's own value returns if the value before it is no query.
        own_rows: Option<QueryRows>,
    },
    /// Ends at the start of a query.
    Start(QueryRows),
    /// Ends at rows in memory.
    Memory,
    /// Ends at a value that is no query.
    End,
}

impl QueryStep {
    /// Goes on with the value before a step that changes nothing.
    const fn to_value(value_id: FactId) -> Self {
        Self::Before {
            value_id,
            limited_rows: None,
            own_rows: None,
        }
    }
}

impl PerformanceReader<'_, '_, '_> {
    /// Says how many rows a query returns, or nothing for a value that is no query.
    pub(super) fn find_query_rows(&mut self, expression_id: FactId) -> Option<QueryRows> {
        let (mut limited_rows, mut own_rows) = (None, None);
        let mut current_id = expression_id;
        for _ in 0..MAXIMUM_QUERY_STEPS {
            match self.read_query_step(current_id) {
                // the outermost limit counts. the innermost value with a query's type is the start of the query
                QueryStep::Before {
                    value_id,
                    limited_rows: step_limited_rows,
                    own_rows: step_rows,
                } => {
                    limited_rows = limited_rows.or(step_limited_rows);
                    own_rows = step_rows.or(own_rows);
                    current_id = value_id;
                }
                QueryStep::Start(start_rows) => return Some(limited_rows.unwrap_or(start_rows)),
                QueryStep::Memory => return None,
                QueryStep::End => break,
            }
        }
        own_rows.map(|own_rows| limited_rows.unwrap_or(own_rows))
    }

    /// Says whether a value is a query.
    pub(super) fn is_query(&mut self, expression_id: FactId) -> bool {
        self.find_query_rows(expression_id).is_some()
    }

    /// Reads one step from a value back to its table. Many queries of a file can share their steps.
    fn read_query_step(&mut self, expression_id: FactId) -> QueryStep {
        if let Some(query_step) = self.query_steps.get(&expression_id) {
            return *query_step;
        }
        let query_step = self.find_query_step(expression_id);
        self.query_steps.insert(expression_id, query_step);
        query_step
    }

    /// Finds one step from a value back to its table.
    fn find_query_step(&mut self, expression_id: FactId) -> QueryStep {
        let value_type = self.file_typing.type_of(expression_id);
        match self.file_typing.file_facts().expression(expression_id) {
            Expression::Result {
                receiver_id,
                member_name,
            } => self.read_call_step(expression_id, receiver_id, member_name),
            Expression::Member { member_name, .. } => self.read_member_step(expression_id, member_name),
            Expression::Awaited(task_id) => QueryStep::to_value(task_id),

            // a name can have a query's type and still hold a list
            Expression::Typed { origin_id, .. } => QueryStep::Before {
                value_id: origin_id,
                limited_rows: None,
                own_rows: self.is_query_type(value_type).then_some(QueryRows::Unknown),
            },

            // a parameter that is a table has every row. the caller can have limited any other query
            Expression::Value(_) if self.is_table_type(value_type) => QueryStep::Start(QueryRows::Every),
            Expression::Value(_) if self.is_query_type(value_type) => QueryStep::Start(QueryRows::Unknown),
            _ => QueryStep::End,
        }
    }

    /// Reads the step over a call.
    fn read_call_step(&mut self, expression_id: FactId, receiver_id: FactId, called_name: FactId) -> QueryStep {
        let query_lists = &self.performance_lists.queries;
        let value_type = self.file_typing.type_of(expression_id);
        let is_query_type = self.is_query_type(value_type);

        // the name of a method can say that the method limits its rows. for a method of the repository the name of its
        // type can say so too
        let called_method = self.file_typing.find_origin_member(expression_id);
        let declared_method = called_method.filter(|found_member| self.file_typing.is_app_member(found_member));
        let is_declared = declared_method.is_some();
        let owner_name = declared_method.and_then(|found_member| self.find_type_name(found_member.owner_id));
        let has_limit =
            self.has_limit_word(called_name) || owner_name.is_some_and(|type_name| self.has_limit_word(type_name));
        let limited_rows = has_limit.then_some(QueryRows::Unknown);

        // end the walk at a method of the repository that returns no query
        if is_declared && !is_query_type {
            return QueryStep::End;
        }
        if !is_declared {
            if query_lists.limit_operations.contains(&called_name) {
                return QueryStep::Before {
                    value_id: receiver_id,
                    limited_rows: Some(QueryRows::Limited),
                    own_rows: None,
                };
            }
            if self
                .file_typing
                .is_operation(expression_id, &query_lists.text_operations)
            {
                return QueryStep::Start(self.find_query_text_rows(expression_id));
            }

            // the rows are in memory after one of these. a call with a query's type only has the same name
            let returns_values =
                query_lists.load_operations.contains(&called_name) || query_lists.run_operations.contains(&called_name);
            if returns_values && !is_query_type {
                return QueryStep::Memory;
            }

            // a value of a known type that is no query is a part of the rows, such as one document of a collection
            if !is_query_type && self.file_typing.is_known_type(value_type) {
                return QueryStep::End;
            }
        }

        // a method of the repository can go on with a query that it gets as an argument
        let query_argument = is_declared.then(|| self.find_query_argument(expression_id, receiver_id));
        QueryStep::Before {
            value_id: query_argument.flatten().unwrap_or(receiver_id),
            limited_rows,
            own_rows: is_query_type.then_some(QueryRows::Every),
        }
    }

    /// Returns the first argument of a call that is a query, unless the call is on a query.
    fn find_query_argument(&mut self, expression_id: FactId, receiver_id: FactId) -> Option<FactId> {
        let receiver_type = self.file_typing.type_of(receiver_id);
        if self.is_query_type(receiver_type) {
            return None;
        }
        let file_facts = self.file_typing.file_facts();
        let operation_fact =
            to_operation_index(expression_id).and_then(|operation_index| file_facts.operations.get(operation_index))?;

        // take the first argument with the type of a query
        let mut argument_ids = file_facts.list_arguments(operation_fact).iter().copied();
        argument_ids.find(|argument_id| {
            let argument_type = self.file_typing.type_of(*argument_id);
            self.is_query_type(argument_type)
        })
    }

    /// Reads the step over a member. A property that returns a query starts it, and so does a table. A field can hold a
    /// query that other code limits.
    fn read_member_step(&mut self, expression_id: FactId, member_name: FactId) -> QueryStep {
        let value_type = self.file_typing.type_of(expression_id);
        if self.is_table_type(value_type) {
            return QueryStep::Start(QueryRows::Every);
        }
        if !self.is_query_type(value_type) {
            return QueryStep::End;
        }

        // a property returns every row unless its name says something else
        let member_text = self.file_typing.link_index().name_table.text(member_name);
        let is_property = member_text.starts_with(char::is_uppercase);
        if is_property && !self.has_limit_word(member_name) {
            QueryStep::Start(QueryRows::Every)
        } else {
            QueryStep::Start(QueryRows::Unknown)
        }
    }

    /// Returns the name of a type of the repository.
    pub(super) fn find_type_name(&self, type_id: u32) -> Option<FactId> {
        let project_type = self.file_typing.link_index().project_types.get(type_id)?;
        Some(project_type.name)
    }

    /// Says how many rows a query returns that the code writes as a text.
    fn find_query_text_rows(&mut self, expression_id: FactId) -> QueryRows {
        let file_facts = self.file_typing.file_facts();
        let text_id = to_operation_index(expression_id)
            .and_then(|operation_index| file_facts.operations.get(operation_index))
            .and_then(|operation_fact| file_facts.first_argument(operation_fact));

        // any other text can hold a limit
        if text_id.is_some_and(|text_id| self.is_unlimited_text(text_id)) {
            QueryRows::Every
        } else {
            QueryRows::Unknown
        }
    }

    /// Says whether a value is a fixed text with a query that reads every row.
    pub(super) fn is_unlimited_text(&mut self, expression_id: FactId) -> bool {
        self.file_typing.has_origin(expression_id, |file_typing, value_id| {
            let file_facts = file_typing.file_facts();
            let read_member = file_typing.find_origin_member(value_id);
            file_facts.expression(value_id) == Expression::UnlimitedSelect
                || read_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_UNLIMITED_SELECT != 0)
        })
    }

    /// Says whether a type is a query. A call that returns a task of a query counts.
    fn is_query_type(&self, value_type: ValueType) -> bool {
        !value_type.is_type_name
            && self
                .file_typing
                .has_listed_type(value_type, &self.performance_lists.queries.query_types)
    }

    /// Says whether a type is a whole table.
    pub(super) fn is_table_type(&self, value_type: ValueType) -> bool {
        !value_type.is_type_name
            && self
                .file_typing
                .has_listed_type(value_type, &self.performance_lists.queries.table_types)
    }

    /// Says whether a name holds a word of a limit, as `ToPagedList` does and `Topics` doesn't.
    fn has_limit_word(&self, called_name: FactId) -> bool {
        let called_text = to_own_name(self.file_typing.link_index().name_table.text(called_name));
        has_whole_word(called_text, &self.performance_lists.queries.limit_words)
    }
}
