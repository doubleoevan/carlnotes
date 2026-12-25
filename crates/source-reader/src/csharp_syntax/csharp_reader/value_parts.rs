//! Keeps every part of a value for a Security read, so that a check can tell which part can change: the parts of a
//! text, the items of a list, each value of a choice, and the names that a value has.

use std::ops::Range;

use tree_sitter::Node;

use super::{CSharpReader, ChildReading, OpenNode};
use crate::csharp_syntax::csharp_reader::known_texts::{TEXT_START_CHARACTERS, find_bare_query, find_text_kind};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind};
use crate::read_request::InspectionKind;
use crate::typed_languages::fact_builder::NewOperation;
use crate::typed_languages::facts::{
    ARRAY_TYPE_NAME, ContextKind, Expression, FactId, NO_FACT, NamedValue, OperationKind, TextKind, UNKNOWN_EXPRESSION,
};

/// Lists what a check asks about a fixed text, from what matters most to what matters least.
const TEXT_KINDS: [TextKind; 5] = [
    TextKind::Query,
    TextKind::Shell,
    TextKind::HostStart,
    TextKind::HtmlType,
    TextKind::Path,
];

/// Says which code takes a value as a parameter.
#[derive(Clone, Copy)]
pub(super) enum ValueOwner {
    /// Marks a value that is no parameter, or a parameter that the app gives a service.
    None,
    /// Marks the function that takes the value.
    Function(FactId),
    /// Marks the lambda that takes the value.
    Lambda(FactId),
}

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Says whether the read is for Security.
    pub(super) fn is_security(&self) -> bool {
        self.reader_input.inspection_kind == InspectionKind::Security
    }

    /// Returns the one value that the file keeps for its fixed texts of a kind.
    pub(super) fn value_of_known_text(&mut self, text_kind: Option<TextKind>) -> FactId {
        let Some(text_kind) = text_kind else {
            return self.fact_builder.constant_expression();
        };
        let text_value = self.fact_builder.share_expression(Expression::KnownText(text_kind));
        self.fact_builder.mark_constant(text_value);
        text_value
    }

    /// Returns what a fixed text holds that a check asks about.
    pub(super) fn find_kind_of_known_text(&self, known_value: FactId) -> Option<TextKind> {
        match self.fact_builder.file_facts.expression(known_value) {
            Expression::KnownText(text_kind) => Some(text_kind),
            _ => None,
        }
    }

    /// Joins two values into one text. A Security read keeps both, also if only one of them can change.
    pub(super) fn join_texts(&mut self, left_value: FactId, right_value: FactId) -> FactId {
        if !self.is_security() {
            let joined_value = self.fact_builder.join_values(left_value, right_value);
            let is_changing_query = joined_value == UNKNOWN_EXPRESSION && self.is_query(left_value);

            // a query stays one if a part of its text can change
            return if is_changing_query {
                self.value_of_changing_query()
            } else {
                joined_value
            };
        }

        // keep both values if one of them can change
        if !self.fact_builder.is_constant(left_value) || !self.fact_builder.is_constant(right_value) {
            return self.fact_builder.add_expression(Expression::Joined {
                left_value,
                right_value,
            });
        }

        // a fixed text after the start of a host completes the address
        let joined_kind = match self.find_kind_of_known_text(left_value) {
            None => self.find_kind_of_known_text(right_value),
            Some(TextKind::HostStart) => Some(TextKind::Path),
            left_kind => left_kind,
        };
        self.value_of_known_text(joined_kind)
    }

    /// Says whether a value is the text of a query, or starts as one.
    fn is_query(&self, text_value: FactId) -> bool {
        let starts_query = |text_value: FactId| {
            matches!(
                self.fact_builder.file_facts.expression(text_value),
                Expression::KnownText(TextKind::Query) | Expression::UnlimitedSelect
            )
        };
        match self.fact_builder.file_facts.expression(text_value) {
            Expression::Joined { left_value, .. } => starts_query(left_value),
            _ => starts_query(text_value),
        }
    }

    /// Returns the one value that the file keeps for the text of a query with a value inside that can change.
    pub(super) fn value_of_changing_query(&mut self) -> FactId {
        let query_text = self.value_of_known_text(Some(TextKind::Query));
        self.fact_builder.share_expression(Expression::Joined {
            left_value: query_text,
            right_value: UNKNOWN_EXPRESSION,
        })
    }

    /// Says whether a text with values inside starts as a query.
    pub(super) fn is_query_piece(&self, open_node: &OpenNode<'tree>) -> bool {
        let first_value = self.child_readings.get(open_node.first_child);
        let first_piece = first_value.and_then(|first_value| {
            let piece_bytes = open_node.node.start_byte()..first_value.node.start_byte();
            self.source_text.get(piece_bytes)
        });
        first_piece.is_some_and(|first_piece| find_bare_query(first_piece).is_some())
    }

    /// Joins the values inside a text with the fixed texts between them.
    pub(super) fn join_text_parts(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let text_node = open_node.node;
        let opening_text = self.node_text(text_node);
        let opening_signs = opening_text.split('"').next().unwrap_or_default();
        let has_escapes = !opening_signs.contains('@') && !opening_text.contains("\"\"\"");

        // read the fixed text before each value and then the value
        let mut joined_value = None;
        let mut piece_start = text_node.start_byte();

        // go through the values inside the text
        for child_index in open_node.first_child..self.child_readings.len() {
            let child_node = self.child_readings[child_index].node;
            let piece_value = self.value_of_piece(piece_start..child_node.start_byte(), has_escapes);
            let child_value = Some(self.read_child_value(child_index));
            for part_value in [piece_value, child_value].into_iter().flatten() {
                joined_value =
                    Some(joined_value.map_or(part_value, |earlier_value| self.join_texts(earlier_value, part_value)));
            }

            // go on after the value
            piece_start = child_node.end_byte();
        }

        // read the fixed text after the last value
        if let Some(piece_value) = self.value_of_piece(piece_start..text_node.end_byte(), has_escapes) {
            joined_value =
                Some(joined_value.map_or(piece_value, |earlier_value| self.join_texts(earlier_value, piece_value)));
        }
        joined_value.unwrap_or_else(|| self.fact_builder.constant_expression())
    }

    /// Returns the value of a fixed part of a text, or none for a part with nothing but white space and quotes.
    fn value_of_piece(&mut self, piece_bytes: Range<usize>, has_escapes: bool) -> Option<FactId> {
        let piece_text = self.source_text.get(piece_bytes)?;
        if piece_text.trim_start_matches(TEXT_START_CHARACTERS).is_empty() {
            return None;
        }
        Some(self.value_of_known_text(find_text_kind(piece_text, has_escapes)))
    }

    /// Returns a value that is one of two.
    pub(super) fn choose_between(&mut self, first_value: FactId, second_value: FactId) -> FactId {
        // a choice that holds the second value already says no more with it
        let first_expression = self.fact_builder.file_facts.expression(first_value);
        let has_second_value = matches!(
            first_expression,
            Expression::Choice { second_value: earlier_value, .. } if earlier_value == second_value
        );
        if first_value == second_value || has_second_value {
            return first_value;
        }
        if !self.fact_builder.is_constant(first_value) || !self.fact_builder.is_constant(second_value) {
            return self.fact_builder.add_expression(Expression::Choice {
                first_value,
                second_value,
            });
        }
        let known_text_kinds = [
            self.find_kind_of_known_text(first_value),
            self.find_kind_of_known_text(second_value),
        ];
        let chosen_kind = TEXT_KINDS
            .into_iter()
            .find(|text_kind| known_text_kinds.contains(&Some(*text_kind)));
        self.value_of_known_text(chosen_kind)
    }

    /// Returns the value of a list with what the code writes into it at its start. Each list has a value of its own,
    /// because the code after it can add more.
    pub(super) fn join_items(&mut self, first_index: usize) -> FactId {
        let mut list_value = self.fact_builder.add_expression(Expression::FixedSizeList);

        // go through the items that the code writes
        for child_index in first_index..self.child_readings.len() {
            let child_reading = self.child_readings[child_index];
            let is_item = child_reading.kind != CSharpKind::InitializerStart
                && child_reading.field != CSHARP_FIELDS.name
                && child_reading.field != CSHARP_FIELDS.written_type;
            if !is_item {
                continue;
            }

            let item_value = self.read_child_value(child_index);
            list_value = self.add_list_item(list_value, item_value);
        }
        list_value
    }

    /// Returns a list with one more item. An item that is fixed says nothing to a check.
    fn add_list_item(&mut self, list_value: FactId, item_value: FactId) -> FactId {
        if self.fact_builder.is_constant(item_value) {
            return list_value;
        }
        self.fact_builder.add_expression(Expression::Joined {
            left_value: list_value,
            right_value: item_value,
        })
    }

    /// Returns the value of a list whose items all hold one value.
    pub(super) fn list_of_one_value(&mut self, item_value: FactId) -> FactId {
        let empty_list = self.fact_builder.add_expression(Expression::FixedSizeList);
        self.add_list_item(empty_list, item_value)
    }

    /// Writes down the new value of an item of a list, as in `texts[1] = name`.
    pub(super) fn write_list_item(&mut self, item_child: ChildReading<'tree>, new_value: FactId) {
        let Expression::Element(list_value) = self.fact_builder.file_facts.expression(item_child.value) else {
            return;
        };
        let item_name = self.fact_builder.intern(ARRAY_TYPE_NAME);
        self.fact_builder.add_operation(NewOperation {
            name_node: item_child.node,
            kind: OperationKind::Write,
            name: item_name,
            receiver: list_value,
            arguments: vec![new_value],
        });
    }

    /// Writes down what a member of the type around the walk's position starts as.
    pub(super) fn write_member_start_value(&mut self, name_node: Node<'tree>, first_value: FactId) {
        let member_name = self.fact_builder.intern(self.node_text(name_node));
        let own_instance = self.fact_builder.own_expression();
        self.fact_builder.add_operation(NewOperation {
            name_node,
            kind: OperationKind::Write,
            name: member_name,
            receiver: own_instance,
            arguments: vec![first_value],
        });
    }

    /// Writes down the name of a value. A check asks what the name says about the value.
    pub(super) fn name_value(&mut self, name_text: &str, named_value: FactId) {
        self.name_parameter(name_text, named_value, ValueOwner::None);
    }

    /// Writes down the name of a value with the function or the lambda that takes it as a parameter.
    pub(super) fn name_parameter(&mut self, name_text: &str, parameter_value: FactId, value_owner: ValueOwner) {
        if !self.is_security()
            || parameter_value == UNKNOWN_EXPRESSION
            || self.fact_builder.is_constant(parameter_value)
        {
            return;
        }

        // either a function or a lambda takes the parameter
        let parameter_name = self.fact_builder.intern(name_text);
        let (function_id, context_id) = match value_owner {
            ValueOwner::None => (NO_FACT, NO_FACT),
            ValueOwner::Function(function_id) => (function_id, NO_FACT),
            ValueOwner::Lambda(context_id) => (NO_FACT, context_id),
        };
        self.fact_builder.file_facts.named_values.push(NamedValue {
            value: parameter_value,
            name: parameter_name,
            function: function_id,
            context: context_id,
        });
    }

    /// Keeps a value that the lambda or the function around the walk's position returns.
    pub(super) fn add_returned_value(&mut self, returned_value: FactId) {
        let returning_code = (self.fact_builder.current_function, self.find_lambda());
        if !self.is_security() || returning_code == (NO_FACT, NO_FACT) {
            return;
        }
        let merged_value = match self.returned_values.get(&returning_code).copied() {
            Some(earlier_value) => self.choose_between(earlier_value, returned_value),
            None => returned_value,
        };
        self.returned_values.insert(returning_code, merged_value);
    }

    /// Finds the innermost lambda around the walk's position, inside the function around it.
    fn find_lambda(&self) -> FactId {
        let file_contexts = &self.fact_builder.file_facts.contexts;
        let mut context_id = self.fact_builder.current_context;

        // go from the inner code to the outer one
        while let Some(context_fact) = file_contexts.get(context_id as usize) {
            if context_fact.kind == ContextKind::Lambda {
                return context_id;
            }
            context_id = context_fact.parent;
        }
        NO_FACT
    }

    /// Returns what the lambda around the walk's position returns: the value of its one expression, or the values that
    /// its code returns. A lambda that returns nothing has a fixed value.
    pub(super) fn read_lambda_value(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let returning_code = (self.fact_builder.current_function, self.fact_builder.current_context);
        let returned_value = self.returned_values.remove(&returning_code);
        let body_index = self.find_child_index(open_node, CSHARP_FIELDS.body);
        let body_value = match body_index {
            Some(body_index) if self.child_readings[body_index].kind != CSharpKind::Scope => {
                Some(self.read_child_value(body_index))
            }
            _ => returned_value,
        };
        body_value.unwrap_or_else(|| self.fact_builder.constant_expression())
    }
}
