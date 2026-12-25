//! Reads what a value of a C# file is: a name, a fixed text, a joined text, one of several values or a waited task.

use std::ops::Range;

use tree_sitter::Node;

use super::known_texts::{find_bare_query, find_text_kind, names_shell};
use super::{CSharpReader, OpenNode};
use crate::csharp_syntax::INDEX_NAME;
use crate::csharp_syntax::name_roles::SAME_TASK_CALL;
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber};
use crate::read_request::InspectionKind;
use crate::rust_syntax::query_text::is_unlimited_select;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{Expression, FactId, NO_FACT, TextKind, UNKNOWN_EXPRESSION, to_operation_index};

/// Names the instance that code belongs to as a value of its base type.
const BASE_WORD: &str = "base";

/// Lists the two ways to write the empty text by its name.
const EMPTY_TEXTS: [&str; 2] = ["string.Empty", "String.Empty"];

/// Lists the ways to write the constant of .NET that names HTML as the type of a content.
const HTML_TYPE_MEMBERS: [&str; 2] = ["MediaTypeNames.Text.Html", "System.Net.Mime.MediaTypeNames.Text.Html"];

/// Names the type of a value that the code counts with.
const COUNTER_TYPE_NAME: &str = "int";

/// Lists the characters that part a folder from a file, as the code writes them.
const SLASH_CHARACTERS: [&str; 2] = ["'/'", "'\\\\'"];

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Returns the value of a read child. Works the value out only if something asks for it, because many values are
    /// never read. The child keeps the value for the next time.
    pub(super) fn read_child_value(&mut self, child_index: usize) -> FactId {
        let Some(child_reading) = self.child_readings.get(child_index).copied() else {
            return UNKNOWN_EXPRESSION;
        };
        let child_value = match child_reading.kind {
            CSharpKind::Name => self.value_of_name(self.node_text(child_reading.node)),
            CSharpKind::Text => self.value_of_text(self.node_text(child_reading.node)),
            CSharpKind::Literal
                if self.is_security() && SLASH_CHARACTERS.contains(&self.node_text(child_reading.node)) =>
            {
                self.value_of_known_text(Some(TextKind::Path))
            }
            CSharpKind::Literal => self.fact_builder.constant_expression(),
            CSharpKind::OwnInstance if self.node_text(child_reading.node) == BASE_WORD => self.value_of_base(),
            CSharpKind::OwnInstance => self.fact_builder.own_expression(),
            CSharpKind::DottedName | CSharpKind::GenericName | CSharpKind::WrittenType => {
                self.value_of_type_name(child_reading.node)
            }

            // some static members are known texts
            CSharpKind::MemberAccess if EMPTY_TEXTS.contains(&self.node_text(child_reading.node)) => {
                self.fact_builder.constant_expression()
            }
            CSharpKind::MemberAccess
                if self.is_security() && HTML_TYPE_MEMBERS.contains(&self.node_text(child_reading.node)) =>
            {
                self.value_of_known_text(Some(TextKind::HtmlType))
            }

            // any other member belongs to the value before it
            CSharpKind::MemberAccess | CSharpKind::MemberBinding => {
                self.fact_builder.add_expression(Expression::Member {
                    receiver_id: child_reading.value,
                    member_name: child_reading.name,
                })
            }
            _ => return child_reading.value,
        };

        // keep the value in the child
        self.child_readings[child_index].kind = CSharpKind::Other;
        self.child_readings[child_index].value = child_value;
        child_value
    }

    /// Returns the value of a node's last child.
    pub(super) fn last_value(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        if self.child_readings.len() > open_node.first_child {
            self.read_child_value(self.child_readings.len() - 1)
        } else {
            UNKNOWN_EXPRESSION
        }
    }

    /// Returns the value of a simple name. A name that the code around it does not declare is a member of the type
    /// around it or the name of a type. Only the link can tell which.
    fn value_of_name(&mut self, name_text: &'source str) -> FactId {
        if let Some(local_value) = self.local_names.find_value(name_text) {
            return local_value;
        }
        let receiver_id = self.fact_builder.own_expression();
        let member_name = self.fact_builder.intern(name_text);
        self.fact_builder.share_expression(Expression::Member {
            receiver_id,
            member_name,
        })
    }

    /// Returns the instance that the code belongs to as a value of its base type. The first type that a declaration
    /// extends is the base type. Another part of the type can hold it.
    fn value_of_base(&mut self) -> FactId {
        let file_facts = &self.fact_builder.file_facts;
        let own_type = file_facts.types.get(self.fact_builder.current_type as usize);
        let base_type = own_type.and_then(|own_type| own_type.supertypes.first().copied());
        match base_type {
            Some(base_type) => self.fact_builder.share_expression(Expression::Value(base_type)),
            None => self.fact_builder.own_expression(),
        }
    }

    /// Returns the value of a type's name that stands before a static member, such as `Page<Order>` in
    /// `Page<Order>.Create()`.
    fn value_of_type_name(&mut self, type_node: Node<'tree>) -> FactId {
        let written_type_index = self.read_type(type_node) as usize;
        let written_type = self.fact_builder.file_facts.written_types.get(written_type_index);
        let Some(type_name) = written_type.map(|written_type| written_type.name) else {
            return UNKNOWN_EXPRESSION;
        };
        self.fact_builder.share_expression(Expression::TypeName(type_name))
    }

    /// Returns the value of a fixed text. A query that reads every row is a value of its own.
    fn value_of_text(&mut self, literal_text: &str) -> FactId {
        if self.is_security() {
            let has_escapes = literal_text.starts_with('"') && !literal_text.starts_with("\"\"\"");

            // only a whole text names a shell
            let text_kind = if names_shell(literal_text) {
                Some(TextKind::Shell)
            } else {
                find_text_kind(literal_text, has_escapes)
            };
            return self.value_of_known_text(text_kind);
        }

        // of the other reads, only a Performance read asks what a text holds
        if self.reader_input.inspection_kind != InspectionKind::Performance {
            return self.fact_builder.constant_expression();
        }

        // a text that is no query is a plain constant
        let Some(bare_query) = find_bare_query(literal_text) else {
            return self.fact_builder.constant_expression();
        };
        if !is_unlimited_select(&bare_query) {
            return self.value_of_known_text(Some(TextKind::Query));
        }

        // the file keeps one value for every query that takes all rows
        let expression_id = self.fact_builder.share_expression(Expression::UnlimitedSelect);
        self.fact_builder.mark_constant(expression_id);
        expression_id
    }

    /// Reads a simple name. The one after the `into` of a query names a group of rows, which has no written type.
    pub(super) fn enter_name(&mut self, name_node: Node<'tree>, field_number: FieldNumber) {
        let is_of_query = self
            .open_nodes
            .last()
            .is_some_and(|outer_node| outer_node.kind == CSharpKind::Query);

        // name what the rest of the query reads
        if is_of_query && field_number == CSHARP_FIELDS.name {
            self.local_names
                .bind_name(self.node_text(name_node), UNKNOWN_EXPRESSION);
        } else {
            self.list_value_name(name_node, field_number);
        }
    }

    /// Lists a capitalized name that code reads as a value, because it can be a type of another file.
    fn list_value_name(&mut self, name_node: Node<'tree>, field_number: FieldNumber) {
        let is_declared_or_called = [
            CSHARP_FIELDS.name,
            CSHARP_FIELDS.written_type,
            CSHARP_FIELDS.returns,
            CSHARP_FIELDS.function,
        ]
        .contains(&field_number);
        if is_declared_or_called || !starts_with_uppercase(self.node_text(name_node)) {
            return;
        }

        // a label, a base type and the name of a set member are no values
        let mut outer_nodes = self.open_nodes.iter().rev();
        let outer_kind = outer_nodes.next().map(|outer_node| outer_node.kind);
        let is_other_name = match outer_kind {
            Some(CSharpKind::Label | CSharpKind::BaseList | CSharpKind::ExplicitInterface | CSharpKind::Union) => true,
            Some(CSharpKind::TypeTest | CSharpKind::Cast) => field_number == CSHARP_FIELDS.right,
            Some(CSharpKind::Assignment) => {
                field_number == CSHARP_FIELDS.left
                    && outer_nodes
                        .next()
                        .is_some_and(|outer_node| is_creation(outer_node.kind))
            }
            Some(CSharpKind::CopiedMember) => self.is_first_child(),
            _ => false,
        };
        if !is_other_name {
            let value_name = self.fact_builder.intern(self.node_text(name_node));
            self.fact_builder.add_value_use(value_name, name_node);

            // the name before a dot can be the one of a type, as in `CascadeMode.Stop`
            if self.reader_input.inspection_kind == InspectionKind::Upgrades
                && outer_kind != Some(CSharpKind::MemberAccess)
            {
                self.fact_builder.mark_name_without_dot(value_name);
            }
        }
    }

    /// Reads the value of a node that no other reader takes.
    pub(super) fn read_value(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        match open_node.kind {
            CSharpKind::Wrapper if self.has_child_of_kind(open_node, CSharpKind::Step) => {
                self.read_incremented_name(open_node)
            }
            CSharpKind::Wrapper | CSharpKind::ArrowBody | CSharpKind::Spread | CSharpKind::ConditionalAccess => {
                self.last_value(open_node)
            }
            CSharpKind::Interpolation => self.read_child_value(open_node.first_child),
            // Entity Framework takes its queries as such a text, also one with no value inside
            CSharpKind::InterpolatedText if self.last_child(open_node).is_none() => {
                self.value_of_text(self.node_text(open_node.node))
            }
            CSharpKind::InterpolatedText if self.is_security() => self.join_text_parts(open_node),
            CSharpKind::InterpolatedText => {
                let joined_value = self.join_children(open_node);
                // a query stays one if a part of its text can change
                let is_changing_query = joined_value == UNKNOWN_EXPRESSION && self.is_query_piece(open_node);
                if is_changing_query {
                    self.value_of_changing_query()
                } else {
                    joined_value
                }
            }
            CSharpKind::Binary => self.read_binary(open_node),
            // the first child decides which of the other values counts
            CSharpKind::Choice => self.choose_value(open_node.first_child + 1..self.child_readings.len()),
            CSharpKind::Cast => self.read_cast(open_node),
            CSharpKind::Await => self.read_await(open_node),
            CSharpKind::ElementAccess => {
                let list_value = self.read_child_value(open_node.first_child);
                self.read_item(list_value)
            }
            CSharpKind::ElementBinding => {
                let list_value = self.value_before_question_mark(open_node);
                self.read_item(list_value)
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns what an index of a value gives. A package says what an index of its own type gives, which can be
    /// something else than one row of the value.
    fn read_item(&mut self, list_value: FactId) -> FactId {
        if self.reader_input.inspection_kind != InspectionKind::Upgrades || list_value == UNKNOWN_EXPRESSION {
            return self.fact_builder.element_of(list_value);
        }
        let member_name = self.fact_builder.intern(INDEX_NAME);
        self.fact_builder.add_expression(Expression::Member {
            receiver_id: list_value,
            member_name,
        })
    }

    /// Reads two values with an operator between them. Only `+` and `??` yield a value that a check can follow, and `-`
    /// with a number, as in `rows.Count - 1`.
    fn read_binary(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        self.read_loop_condition(open_node);
        let operator_kind = self
            .child_readings
            .get(open_node.first_child + 1)
            .map(|child_reading| child_reading.kind);

        // follow the value of each operator that gives one
        match operator_kind {
            Some(CSharpKind::Plus) => {
                let left_value = self.read_child_value(open_node.first_child);
                let right_value = self.last_value(open_node);
                self.join_texts(left_value, right_value)
            }
            Some(CSharpKind::Coalesce) => self.choose_value(open_node.first_child..self.child_readings.len()),

            // the value of any other operator is a number or true or false, which hold no text
            _ if self.is_security() => self.fact_builder.constant_expression(),
            Some(CSharpKind::Minus)
                if self
                    .last_child(open_node)
                    .is_some_and(|child_reading| child_reading.kind == CSharpKind::Literal) =>
            {
                self.read_child_value(open_node.first_child)
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Reads a name whose number goes up or down by one, such as `count++`. The name stands for no fixed number then.
    fn read_incremented_name(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let incremented_name = self.child_readings[open_node.first_child..]
            .iter()
            .find(|child_reading| child_reading.kind == CSharpKind::Name)
            .and_then(|child_reading| self.local_names.find_index(self.node_text(child_reading.node)));
        if incremented_name.is_none() && !self.is_security() {
            return UNKNOWN_EXPRESSION;
        }

        // give the name a number. the loop around it can go on from any other one
        let number_value = self.value_of_number();
        if let Some(name_index) = incremented_name {
            self.local_names.set_value(name_index, number_value);
        }

        // only a Security check asks what the number itself is
        if self.is_security() {
            number_value
        } else {
            UNKNOWN_EXPRESSION
        }
    }

    /// Returns the value of a number that the code counts with.
    pub(super) fn value_of_number(&mut self) -> FactId {
        let number_type = self.fact_builder.add_written_type(COUNTER_TYPE_NAME, Vec::new());
        self.fact_builder.share_expression(Expression::Value(number_type))
    }

    /// Joins the values inside a text. A text is fixed if every value in it is.
    fn join_children(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let mut joined_value = self.fact_builder.constant_expression();
        for child_index in open_node.first_child..self.child_readings.len() {
            let child_value = self.read_child_value(child_index);
            joined_value = self.fact_builder.join_values(joined_value, child_value);
        }
        joined_value
    }

    /// Returns the first of a node's values that is not fixed, or a fixed one if all are. A Security read keeps all of
    /// them. Code that throws an exception gives no value.
    pub(super) fn choose_value(&mut self, child_indexes: Range<usize>) -> FactId {
        let mut chosen_value = None;
        for child_index in child_indexes {
            if matches!(
                self.child_readings[child_index].kind,
                CSharpKind::Coalesce | CSharpKind::Throw
            ) {
                continue;
            }

            // take the first value that can change
            let child_value = self.read_child_value(child_index);
            if !self.is_security() && !self.fact_builder.is_constant(child_value) {
                return child_value;
            }
            chosen_value = Some(match chosen_value {
                Some(earlier_value) if self.is_security() => self.choose_between(earlier_value, child_value),
                _ => child_value,
            });
        }
        chosen_value.unwrap_or(UNKNOWN_EXPRESSION)
    }

    /// Reads a waited task. The names that hold the task hold its result from here on.
    fn read_await(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        // find the task that the code waits for
        let name_roles = self.reader_input.name_roles;
        let mut task_value = self.last_value(open_node);

        // mark each call that the task comes from. a call such as `ConfigureAwait` returns the task that it is called
        // on
        while let Some(operation_index) = to_operation_index(task_value)
            && let Some(operation_fact) = self.fact_builder.file_facts.operations.get_mut(operation_index)
        {
            operation_fact.is_awaited = true;

            // a call that returns the task before it goes on to that task
            if !name_roles.has_mark(operation_fact.name, SAME_TASK_CALL) {
                break;
            }
            task_value = operation_fact.receiver;
        }

        // `await Task.WhenAll(…)` waits for every task that it gets
        if task_value == self.joined_tasks.joined_value {
            for joined_task in std::mem::take(&mut self.joined_tasks.tasks) {
                self.await_value(joined_task);
            }
        }
        self.await_value(task_value)
    }

    /// Returns the value of a finished task and gives it to the names that hold the task.
    fn await_value(&mut self, task_value: FactId) -> FactId {
        if task_value == UNKNOWN_EXPRESSION || self.fact_builder.is_constant(task_value) {
            return task_value;
        }
        let awaited_value = self.fact_builder.add_expression(Expression::Awaited(task_value));
        self.local_names.replace_value(task_value, awaited_value);
        awaited_value
    }

    /// Reads a name that a pattern, an `out` argument or a `catch` declares.
    pub(super) fn read_name_declaration(&mut self, open_node: &OpenNode<'tree>) {
        let written_type = self.read_declared_type(open_node);
        let name_child = self.find_child(open_node, CSHARP_FIELDS.name);

        // the declared type says enough about a value outside a Security read
        if let Some(name_child) = name_child.filter(|name_child| name_child.kind == CSharpKind::Name) {
            let first_value = if written_type == NO_FACT || self.is_security() {
                self.find_first_value()
            } else {
                UNKNOWN_EXPRESSION
            };
            // let the code after it read the name
            let declared_value = self.fact_builder.declared_value(written_type, first_value);
            self.local_names
                .bind_name(self.node_text(name_child.node), declared_value);
            self.name_value(self.node_text(name_child.node), declared_value);
        }
    }

    /// Returns the value that a declared name starts as: the value that its pattern tests, such as `order` in
    /// `order is { } found`. A pattern inside another one tests a part of the value. A Security read also asks what a
    /// call writes into the name.
    fn find_first_value(&mut self) -> FactId {
        let mut outer_nodes = self.open_nodes.iter().rev();
        let outer_node = outer_nodes
            .find(|outer_node| outer_node.kind != CSharpKind::PatternWrapper)
            .copied();

        // a test passes its own value to the pattern
        match outer_node {
            Some(test_node) if test_node.kind == CSharpKind::PatternTest => {
                self.read_child_value(test_node.first_child)
            }
            Some(argument_node) if argument_node.kind == CSharpKind::Argument && self.is_security() => {
                self.find_output_argument_value(&argument_node)
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Reads the names that one value is taken apart into. The parts have no type that the file shows.
    pub(super) fn read_name_group(&mut self, open_node: &OpenNode<'tree>) {
        for child_index in open_node.first_child..self.child_readings.len() {
            let child_reading = self.child_readings[child_index];
            // the read does not know what the name holds
            if child_reading.kind == CSharpKind::Name {
                self.local_names
                    .bind_name(self.node_text(child_reading.node), UNKNOWN_EXPRESSION);
            }
        }
    }
}

/// Says whether a node creates an object with `new`.
pub(super) fn is_creation(node_kind: CSharpKind) -> bool {
    matches!(node_kind, CSharpKind::Creation | CSharpKind::ImplicitCreation)
}
