//! Reads the names that a condition, a case and a loop give values to.

use tree_sitter::Node;

use crate::swift_syntax::node_kinds::{FieldNumber, SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::declarations::{list_children_with_fields, without_backticks};
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode};
use crate::typed_languages::facts::{FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Limits the depth of the patterns inside a pattern.
const MAXIMUM_PATTERN_DEPTH: usize = 8;

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Declares the names of a case. What stands inside a case has no known type.
    pub(super) fn enter_pattern(&mut self, pattern_node: Node<'tree>, field_number: FieldNumber) {
        // a declaration and a loop give their names a value once the walk has read it
        let is_in_declaration = self
            .open_nodes
            .last()
            .is_some_and(|outer_node| outer_node.kind == SwiftKind::Variables);
        if is_in_declaration || field_number == SWIFT_FIELDS.item {
            return;
        }

        // the names of a case have only the type of their own cast
        for (declared_name, cast_type) in self.read_pattern(pattern_node) {
            self.bind_typed_local(declared_name, cast_type);
        }
    }

    /// Lists the names that a pattern declares, each with the type that a cast gives it, as in `let error as StoreError`.
    pub(super) fn read_pattern(&mut self, pattern_node: Node<'tree>) -> Vec<(&'source str, FactId)> {
        let mut declared_names = Vec::new();
        self.collect_pattern_names(pattern_node, MAXIMUM_PATTERN_DEPTH, &mut declared_names);
        declared_names
    }

    /// Adds the names of a pattern and of the patterns inside it.
    fn collect_pattern_names(
        &mut self,
        pattern_node: Node<'tree>,
        remaining_depth: usize,
        declared_names: &mut Vec<(&'source str, FactId)>,
    ) {
        if remaining_depth == 0 {
            return;
        }

        // a name alone is the declared name. a name after a dot is a case of an enum
        let first_name = declared_names.len();
        let mut cast_type = NO_FACT;
        let mut node_cursor = pattern_node.walk();
        let children = list_children_with_fields(&mut node_cursor);
        let is_single_name = children.len() == 1;
        for (child_node, field_number) in children {
            match to_swift_kind(child_node) {
                SwiftKind::Pattern => self.collect_pattern_names(child_node, remaining_depth - 1, declared_names),
                SwiftKind::Name if is_single_name || field_number == SWIFT_FIELDS.bound_name => {
                    declared_names.push((without_backticks(self.node_text(child_node)), NO_FACT));
                }
                SwiftKind::WrittenType => cast_type = self.read_written_type(child_node),
                _ => {}
            }
        }

        // a cast belongs to the one name before it
        if let Some([(_, name_type)]) = declared_names.get_mut(first_name..)
            && *name_type == NO_FACT
        {
            *name_type = cast_type;
        }
    }

    /// Lets the next child of a condition be the value of the name before the sign.
    pub(super) fn open_condition_value(&mut self) {
        if let Some(outer_node) = self.open_nodes.last_mut() {
            outer_node.has_open_name = matches!(outer_node.kind, SwiftKind::If | SwiftKind::Guard | SwiftKind::While);
        }
    }

    /// Gives the name of a condition its value, as in `if let order = orders.first`.
    pub(super) fn close_condition_value(
        &mut self,
        outer_node: &OpenNode<'tree>,
        value_child: ChildReading<'source, 'tree>,
    ) {
        if let Some(condition_node) = self.open_nodes.last_mut() {
            condition_node.has_open_name = false;
        }

        // the name stands before the sign, with or without a written type between them. a case declares its own names
        let mut written_type = NO_FACT;
        let mut declared_name = "";
        for child_reading in self.list_children(outer_node).iter().rev() {
            if child_reading.kind == SwiftKind::TypeAnnotation && written_type == NO_FACT {
                written_type = child_reading.written_type;
                continue;
            }

            // any other node in front of the value ends the name
            if child_reading.field == SWIFT_FIELDS.bound_name {
                declared_name = child_reading.text;
            }
            break;
        }

        // a value with no name in front declares nothing
        if !declared_name.is_empty() {
            self.bind_declared_name(declared_name, written_type, value_child.value);
        }
    }

    /// Declares a local name with its written type, its first value or both.
    pub(super) fn bind_declared_name(&mut self, declared_name: &str, written_type: FactId, first_value: FactId) {
        let name_id = self.fact_builder.intern(declared_name);
        let value_id = self.fact_builder.declared_value(written_type, first_value);
        self.fact_builder.bind_local(name_id, value_id);
    }

    /// Gives a local name a new value of the type that the name was declared with. Says whether the name is a local.
    pub(super) fn replace_local_value(&mut self, local_name: &str, new_value: FactId) -> bool {
        let name_id = self.fact_builder.intern(local_name);
        let Some(known_value) = self.fact_builder.find_bound_value(name_id) else {
            return false;
        };

        // an unknown value with no written type leaves the old one
        let written_type = self.fact_builder.written_type_of(known_value);
        let value_id = if new_value == UNKNOWN_EXPRESSION && written_type == NO_FACT {
            known_value
        } else {
            self.fact_builder.declared_value(written_type, new_value)
        };

        // the code after this line sees the new value
        self.fact_builder.rebind_local(name_id, value_id)
    }
}
