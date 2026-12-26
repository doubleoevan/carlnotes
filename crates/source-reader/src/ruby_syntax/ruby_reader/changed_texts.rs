//! Reads the code that changes a text or a list in place, and the calls that put values into a text.

use tree_sitter::Node;

use super::calls::CalledMethod;
use super::values::ADDING_SIGN;
use super::{ChildReading, RubyReader, list_argument_children};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::plain_patterns::{find_filter_check, find_sign_list_check, find_text_part_check};
use crate::ruby_syntax::value_checks::ValueCheck;
use crate::syntax_tree::to_line;
use crate::untyped_languages::fact_builder::texts::TextPart;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId, UNKNOWN_EXPRESSION};

/// Ends the name of a method that changes its object.
const CHANGING_SIGN: char = '!';

/// Lists the methods that build a text from another one. The name can have a `!` after it.
const TEXT_METHODS: [&str; 11] = [
    "concat", "delete", "gsub", "insert", "prepend", "replace", "scan", "slice", "sub", "tr", "tr_s",
];

/// Creates a text that the code can change.
const NEW_TEXT_CALL: &str = "String.new";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the value of `rentals << rental`: a longer text, a longer list, or the call that adds a row.
    pub(super) fn read_added_item(
        &mut self,
        list_child: &ChildReading<'tree>,
        item_child: &ChildReading<'tree>,
    ) -> FactId {
        let list_value = self.child_value(list_child);
        if self.is_escaped_text(list_value) {
            return list_value;
        }

        // join it to the end of a text
        if self.is_text(list_child) {
            let joined_text = self.join_children(&[*list_child, *item_child]);
            self.change_variable(list_child, joined_text);
            self.forget_changed_item(list_child, item_child);
            return joined_text;
        }

        // keep the item in a list of the code
        let item_value = self.child_value(item_child);
        if self.keeps_list_short(list_child, item_value) {
            return list_value;
        }
        if let Some(changed_list) = self.append_item(list_child, item_value) {
            return changed_list;
        }

        // keep nothing of an unknown object
        if list_value == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }

        // call the object that takes the item
        let call_expression = Expression::Call {
            object_value: list_value,
            method_name: self.fact_builder.intern(ADDING_SIGN),
            argument_list: self.fact_builder.file_facts.add_list(&[item_value]),
        };
        let call_line = to_line_number(to_line(item_child.node));
        let call_value = self.fact_builder.add_call(call_expression, call_line);
        self.keep_autoload_call(call_value);
        call_value
    }

    /// Adds an item to a list or a hash, as `totals[rental.id] = 5` does, or puts a value into a text. The child holds
    /// the list.
    pub(super) fn assign_item(&mut self, target_child: &ChildReading<'tree>, assigned_value: FactId) {
        let Some(list_node) = to_field(target_child.node, RUBY_FIELDS.object) else {
            return;
        };

        // add it to a list
        let list_child = to_changed_child(list_node, target_child.value);
        if !self.is_text(&list_child) {
            self.append_item(&list_child, assigned_value);
            return;
        }

        // join the text with the value that replaces a part of it
        let changed_text = self
            .fact_builder
            .join_text_parts(&[to_text_part(list_child.value), to_text_part(assigned_value)]);
        self.change_variable(&list_child, changed_text);
    }

    /// Returns the text that a call builds from another one, such as `sql.concat(name)` and `sql.sub("NAME", name)`, or
    /// what is left of one if the call takes every special character out.
    pub(super) fn find_changed_text(
        &mut self,
        receiver_child: &ChildReading<'tree>,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let method_name = called_method.method_name;
        let name_without_sign = method_name.trim_end_matches(CHANGING_SIGN);
        if !TEXT_METHODS.contains(&name_without_sign) {
            return None;
        }
        let argument_children = list_argument_children(child_readings);

        // limit a text that keeps only letters, digits and a few signs
        let can_change_object = method_name.ends_with(CHANGING_SIGN) || changes_without_sign(method_name);
        if let Some(value_check) = self.find_kept_characters(method_name, &argument_children) {
            let given_text = self.child_value(receiver_child);
            let plain_text = self.limit_value(given_text, value_check);

            // give the object its new text
            if can_change_object {
                self.change_variable(receiver_child, plain_text);
            }
            return Some(plain_text);
        }

        // skip what goes before the new part: the position of `insert` and the replaced words of `sub`
        let skipped_count = match name_without_sign {
            "concat" | "prepend" | "replace" => 0,
            "insert" | "sub" | "gsub" => 1,
            _ => return None,
        };
        if changes_without_sign(method_name) && self.is_escaped_text(receiver_child.value) {
            return Some(receiver_child.value);
        }
        let new_text_children = argument_children.get(skipped_count..).unwrap_or_default();
        if !self.is_text(receiver_child) {
            // keep what the method adds to a text that it got from its caller
            if changes_without_sign(method_name) && self.holds_passed_value(receiver_child) {
                let added_text = self.join_children(new_text_children);
                self.append_item(receiver_child, added_text);
            }
            return None;
        }

        // take the new parts and what a block returns
        let mut text_parts = Vec::with_capacity(new_text_children.len() + 2);
        for new_text_child in new_text_children {
            text_parts.push(self.read_text_part(new_text_child));
        }
        text_parts.extend(self.find_block_text(called_method));

        // put them before or after the text
        let text_part = self.read_text_part(receiver_child);
        match method_name {
            "replace" => {}
            "prepend" => text_parts.push(text_part),
            _ => text_parts.insert(0, text_part),
        }
        let changed_text = self.fact_builder.join_text_parts(&text_parts);

        // give the object its new text
        if can_change_object {
            self.change_variable(receiver_child, changed_text);
            for new_text_child in new_text_children {
                self.forget_changed_item(receiver_child, new_text_child);
            }
        }
        Some(changed_text)
    }

    /// Returns the object of `tap`, with what the block added to it.
    pub(super) fn find_tapped_value(&mut self, object_value: FactId, argument_list: FactId) -> FactId {
        let Some(block_result) = self.find_block_result(argument_list) else {
            return object_value;
        };
        let has_changed_object = matches!(
            self.fact_builder.file_facts.expression(block_result),
            Expression::AppendedList { .. } | Expression::Joined(_) | Expression::Query { .. }
        );

        // join a text with what the block added to it. a list already starts with the object
        match has_changed_object {
            true if object_value == CONSTANT_EXPRESSION || self.holds_text(object_value) => {
                self.fact_builder.join_values(&[object_value, block_result])
            }
            true => block_result,
            false => object_value,
        }
    }

    /// Marks the texts that a call gives to a method of the project, because the method can add to them.
    pub(super) fn keep_passed_texts(&mut self, child_readings: &[ChildReading<'tree>], call_value: FactId) {
        for child_reading in child_readings {
            let is_argument = child_reading.field == 0 && child_reading.kind == RubyKind::Identifier;
            if !is_argument || !self.is_text(child_reading) {
                continue;
            }

            // keep the text with the call that can change it
            let changed_text = self.fact_builder.add_expression(Expression::ChangedVariable {
                earlier_value: child_reading.value,
                changing_call: call_value,
            });
            self.assign_variable(self.node_text(child_reading.node), changed_text);
        }
    }

    /// Says whether a child is a text that the code writes, builds or checks.
    pub(super) fn is_text(&mut self, child_reading: &ChildReading<'tree>) -> bool {
        let child_value = self.child_value(child_reading);
        let value_check = self.find_value_check(child_reading.node, child_reading.kind);
        if value_check.is_some() || self.holds_text(child_value) {
            return true;
        }

        // tell a text whose words the facts leave out from a number
        child_value == CONSTANT_EXPRESSION
            && match child_reading.kind {
                RubyKind::Text | RubyKind::HeredocBody | RubyKind::ChainedText => true,
                RubyKind::Identifier | RubyKind::InstanceVariable => {
                    self.text_variables.contains(self.node_text(child_reading.node))
                }
                RubyKind::Literal => false,
                _ => starts_with_text(self.node_text(child_reading.node)),
            }
    }

    /// Remembers a variable that holds a text, because the facts keep one fixed value for all texts of several words.
    pub(super) fn keep_text_variable(&mut self, target_child: &ChildReading<'tree>, value_child: &ChildReading<'tree>) {
        if self.child_value(value_child) == CONSTANT_EXPRESSION && self.is_text(value_child) {
            let variable_name = self.node_text(target_child.node);
            self.text_variables.insert(variable_name);
        }
    }

    /// Gives the variable or the property of a child a changed value. The next call on that value changes the same
    /// variable, as in `text << title << "."`.
    pub(super) fn change_variable(&mut self, changed_child: &ChildReading<'tree>, changed_value: FactId) {
        let Some(variable_name) = self.find_changed_variable(changed_child) else {
            return;
        };
        self.assign_variable(variable_name, changed_value);
        self.last_change = (changed_value, variable_name);

        // change what the object keeps too
        if let Some(open_type) = self.open_types.last().filter(|_| variable_name.starts_with('@')) {
            let property_name = self.fact_builder.intern(variable_name);
            self.fact_builder
                .append_to_property(open_type.type_id, property_name, changed_value);
        }
    }

    /// Finds the variable that holds the value of a child: the one that the child names, or the one that an inner call
    /// has just changed.
    pub(super) fn find_changed_variable(&self, changed_child: &ChildReading<'tree>) -> Option<&'source str> {
        let written_name = self.node_text(changed_child.node);
        let (last_value, last_variable) = self.last_change;
        match changed_child.kind {
            RubyKind::InstanceVariable => Some(written_name),
            RubyKind::Identifier => self.scoped_variables.find_variable(written_name).map(|_| written_name),
            _ => (changed_child.value > CONSTANT_EXPRESSION && changed_child.value == last_value)
                .then_some(last_variable),
        }
    }

    /// Keeps an item in the variable or the property that holds a list. Returns the new list, or nothing if no variable
    /// and no property holds the list.
    fn append_item(&mut self, list_child: &ChildReading<'tree>, added_item: FactId) -> Option<FactId> {
        self.find_changed_variable(list_child)?;
        let changed_list = self.fact_builder.add_expression(Expression::AppendedList {
            earlier_list: list_child.value,
            added_item,
        });
        self.change_variable(list_child, changed_list);
        Some(changed_list)
    }

    /// Says whether a child holds what a caller gave the method or the block around it.
    fn holds_passed_value(&self, child_reading: &ChildReading<'tree>) -> bool {
        let passed_value = self.find_original_list(child_reading.value);
        matches!(
            self.fact_builder.file_facts.expression(passed_value),
            Expression::Parameter { .. } | Expression::ClosureParameter { .. }
        )
    }

    /// Returns what the block of `sub` puts into the text, and writes the call down for the block.
    fn find_block_text(&mut self, called_method: &CalledMethod<'source, 'tree>) -> Option<TextPart<'source>> {
        let block_result = self.find_block_result(called_method.argument_list)?;
        self.add_method_call(CONSTANT_EXPRESSION, called_method);
        Some(to_text_part(block_result))
    }

    /// Returns what the block of a call returns.
    fn find_block_result(&self, argument_list: FactId) -> Option<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let last_argument = file_facts.list_values(argument_list).last()?;
        let Expression::Closure(context_id) = file_facts.expression(*last_argument) else {
            return None;
        };

        // read the result off the block's context
        let closure_context = file_facts.contexts.get(context_id as usize)?;
        Some(closure_context.returned_value)
    }

    /// Says what a call leaves of a text if it returns only letters, digits and a few signs, as `gsub(/[^a-z]/, "")` and
    /// `scan(/\d+/)` do.
    fn find_kept_characters(&self, method_name: &str, argument_children: &[ChildReading<'tree>]) -> Option<ValueCheck> {
        let [pattern_child, new_text_children @ ..] = argument_children else {
            return None;
        };
        if !self.trusts_checks {
            return None;
        }

        // tell what the pattern finds
        let pattern_text = self.node_text(pattern_child.node);
        let is_written_text = |new_text_child: &ChildReading<'tree>| {
            new_text_child.kind == RubyKind::Text && !self.has_inner_code(new_text_child.node)
        };

        // `\0` in the new text puts back what the pattern found
        let drops_found_text = |new_text_child: &ChildReading<'tree>| {
            is_written_text(new_text_child) && !self.node_text(new_text_child.node).contains('\\')
        };

        // read the pattern of `gsub` and the character list of `tr`
        match method_name.trim_end_matches(CHANGING_SIGN) {
            "gsub" if new_text_children.iter().all(drops_found_text) && !new_text_children.is_empty() => {
                find_filter_check(pattern_text)
            }
            "tr" | "tr_s" | "delete" if new_text_children.iter().all(is_written_text) => {
                find_sign_list_check(pattern_text)
            }

            // read the pattern of the parts that a call returns. `slice!` leaves the others in its object
            "scan" | "slice" if !method_name.ends_with(CHANGING_SIGN) => find_text_part_check(pattern_text),
            _ => None,
        }
    }
}

/// Says whether a method changes its object although its name has no `!`.
fn changes_without_sign(method_name: &str) -> bool {
    matches!(method_name, "concat" | "insert" | "prepend" | "replace")
}

/// Returns the reading of a node whose value the node around it has kept.
pub(super) fn to_changed_child(object_node: Node<'_>, object_value: FactId) -> ChildReading<'_> {
    ChildReading {
        node: object_node,
        kind: to_ruby_kind(object_node),
        field: 0,
        value: object_value,
        key: UNKNOWN_EXPRESSION,
    }
}

/// Returns a part of a text that the code does not write.
pub(super) fn to_text_part<'source>(part_value: FactId) -> TextPart<'source> {
    TextPart {
        value: part_value,
        source_text: "",
        has_known_text: false,
    }
}

/// Says whether the code of a value starts with a text, as `+"title"` and `"title".dup` do.
fn starts_with_text(value_code: &str) -> bool {
    let written_text = value_code.trim_start_matches(['(', '+', '-']);
    written_text.starts_with(['"', '\'', '%'])
        || written_text.starts_with(ADDING_SIGN)
        || written_text.starts_with(NEW_TEXT_CALL)
}
