//! Reads the names and the values that the code of a Swift file writes.

use tree_sitter::Node;

use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::declarations::without_backticks;
use crate::swift_syntax::swift_reader::open_nodes::{
    ChildReading, OpenNode, is_before_call_or_dot, is_called, is_operation_kind,
};
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Names the type of a text.
const TEXT_TYPE_NAME: &str = "String";

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Reads a simple name. A name that a call or a new value is on stays unread for the node around it, and a
    /// declared name or a label has no value.
    pub(super) fn read_name(&mut self, read_node: &mut ChildReading<'source, 'tree>) {
        read_node.text = without_backticks(self.node_text(read_node.node));
        let is_declared = read_node.field == SWIFT_FIELDS.name || read_node.field == SWIFT_FIELDS.bound_name;
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };
        let is_first_child = self.child_readings.len() == outer_node.first_child;
        let is_unread = match outer_node.kind {
            // the name of a call, of a macro or of a new value's target stands first
            SwiftKind::Call | SwiftKind::Assignment | SwiftKind::Macro => is_first_child,

            // `.shared` names a member of the type that the code around it expects
            SwiftKind::SignedValue | SwiftKind::EnumCase => true,
            SwiftKind::Attribute => self.is_before_colon(read_node.node),
            _ => is_called(&self.open_nodes, self.child_readings.len()) || self.is_after_dot(read_node.node),
        };
        if !is_declared && !is_unread {
            read_node.value = self.find_name_value(read_node.node, read_node.text);
        }

        // the parser reads `Request<Order>.latest()` without the angles and the types between them
        if is_type_text(read_node.text) {
            self.list_type_arguments(read_node.node);
        }
    }

    /// Says whether a name stands right after one dot, as the case in `if case .paid = state` does. The name after the
    /// dots of a range is a value.
    fn is_after_dot(&self, name_node: Node<'tree>) -> bool {
        let previous_bytes = self.source_text.as_bytes().get(..name_node.start_byte());
        let previous_bytes = previous_bytes.unwrap_or_default();
        previous_bytes.ends_with(b".") && !previous_bytes.ends_with(b"..")
    }

    /// Says whether a colon follows a name, which makes the name a label.
    fn is_before_colon(&self, name_node: Node<'tree>) -> bool {
        let next_bytes = self.source_text.as_bytes().get(name_node.end_byte()..);
        next_bytes.unwrap_or_default().first() == Some(&b':')
    }

    /// Says whether a name makes a new object, as in `tableMetadata.init(value: row)`. Some projects name their types in
    /// lower case.
    fn is_before_initializer(&self, name_node: Node<'tree>) -> bool {
        let next_bytes = self.source_text.as_bytes().get(name_node.end_byte()..);
        next_bytes.unwrap_or_default().starts_with(b".init(")
    }

    /// Returns the value of a name: what the call around a closure gives it, a local, a type, or a member of the type
    /// around the code or of a module.
    pub(super) fn find_name_value(&mut self, name_node: Node<'tree>, name_text: &str) -> FactId {
        // `$0` is the first parameter of a closure, and `$order` is the binding of a property
        let plain_name = match name_text.strip_prefix('$') {
            Some(parameter_number) if parameter_number.bytes().all(|name_byte| name_byte.is_ascii_digit()) => {
                return parameter_number
                    .parse()
                    .map_or(UNKNOWN_EXPRESSION, |position| self.find_closure_input(position));
            }
            Some(property_name) => property_name,
            None => name_text,
        };
        let name_id = self.fact_builder.intern(plain_name);
        if let Some(known_value) = self.fact_builder.find_bound_value(name_id) {
            // Exclude only this local receiver from later module call matching.
            if self.source_text.as_bytes().get(name_node.end_byte()) == Some(&b'.') {
                self.local_receivers.insert(name_node.start_byte());
            }
            return known_value;
        }

        // a capitalized name is a type. any type can stand in the place of a type parameter
        if is_type_text(plain_name) || self.is_before_initializer(name_node) {
            if self.find_type_parameter(plain_name).is_some() {
                return UNKNOWN_EXPRESSION;
            }
            let full_name = self.to_full_type_name(plain_name);
            return self.fact_builder.dotted_type_name(&full_name, name_node);
        }

        // any other name is a member of the own type, or of the whole module
        let own_instance = self.fact_builder.own_expression();
        self.read_value_member(name_node, own_instance, plain_name)
    }

    /// Returns the superclass of the type around the code, or a value of no known type.
    pub(super) fn read_base_instance(&mut self) -> FactId {
        let current_type = self.fact_builder.current_type as usize;
        let type_fact = self.fact_builder.file_facts.types.get(current_type);
        let superclass = type_fact.and_then(|type_fact| type_fact.supertypes.first().copied());
        superclass.map_or(UNKNOWN_EXPRESSION, |superclass| {
            self.fact_builder.share_expression(Expression::Value(superclass))
        })
    }

    /// Returns the written type that a value names as a type, as `Order` in `Order.self` does, or nothing.
    pub(super) fn find_named_type(&mut self, value_child: ChildReading<'source, 'tree>) -> FactId {
        // `[Order].self` holds the written type itself
        if value_child.written_type != NO_FACT {
            return value_child.written_type;
        }

        // `Order.self` names its type before the dot
        let value_expression = self.fact_builder.file_facts.expression(value_child.value);
        if !matches!(value_expression, Expression::TypeName(_)) {
            return NO_FACT;
        }
        let dotted_name = self.to_dotted_name(value_child.node);
        let full_name = self.to_full_type_name(&dotted_name);
        self.fact_builder.add_written_type(&full_name, Vec::new())
    }

    /// Reads any other value from the values inside it.
    pub(super) fn read_value(&mut self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let outer_nodes = self
            .open_nodes
            .split_last()
            .map_or(&[][..], |(_, outer_nodes)| outer_nodes);
        match open_node.kind {
            // the call or the member after an operator belongs to the last value
            node_kind if is_operation_kind(node_kind) && is_before_call_or_dot(outer_nodes, open_node) => {
                // the sum waits for the value of the whole call
                let children = self.list_children(open_node);
                let left_child = children.first().filter(|_| node_kind == SwiftKind::Sum);
                if let Some(last_child) = children.last() {
                    *read_node = ChildReading {
                        field: open_node.field,
                        left_value: left_child.map_or(UNKNOWN_EXPRESSION, |left_child| left_child.value),
                        ..*last_child
                    };
                }
            }

            // `try`, `await`, `!` and parentheses around one value change nothing
            SwiftKind::Wrapper => self.copy_single_value(open_node, read_node),
            SwiftKind::Tuple if self.list_children(open_node).len() == 1 => {
                self.copy_single_value(open_node, read_node);
            }
            // `.placeholder` is a member of the type that the code around it expects. before the parentheses of a call it
            // stands for the type that has the function
            SwiftKind::SignedValue => {
                let outer_kind = outer_nodes.last().map(|outer_node| outer_node.kind);
                let outer_count = outer_nodes.len();
                read_node.text = self
                    .list_children(open_node)
                    .last()
                    .map_or("", |name_child| name_child.text);
                read_node.value = match outer_kind {
                    Some(SwiftKind::Argument) => self.read_expected_member(outer_count, read_node.text),
                    Some(SwiftKind::Call) => self.find_expected_owner(outer_count - 1),

                    // the parser takes `date - .days(2)` for a call of `date - .days`
                    Some(_) if is_called(outer_nodes, open_node.first_child) => self.find_expected_owner(outer_count),
                    _ => UNKNOWN_EXPRESSION,
                };
            }
            SwiftKind::Cast => self.read_cast(open_node, read_node),
            SwiftKind::Coalesce => self.read_first_known_value(open_node, read_node, None),
            SwiftKind::Choice => self.read_first_known_value(open_node, read_node, Some(SWIFT_FIELDS.if_true)),
            SwiftKind::Text => self.read_text(open_node, read_node),
            SwiftKind::Sum => self.read_sum(open_node, read_node),
            SwiftKind::Range => {
                if self.has_only_constants(open_node) {
                    read_node.value = self.fact_builder.constant_expression();
                }
            }
            SwiftKind::List => self.read_list(open_node, read_node, 0),
            SwiftKind::Dictionary => self.read_list(open_node, read_node, 1),
            SwiftKind::Capture => self.read_capture(open_node),
            _ => {}
        }
    }

    /// Returns the value of a member whose type the code leaves out, as `.paid` in `load(state: .paid)`. The value stands
    /// right inside the first open nodes.
    fn read_expected_member(&mut self, outer_count: usize, member_name: &str) -> FactId {
        let type_name = self.find_expected_owner(outer_count);
        if type_name == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }
        let member_name = self.fact_builder.intern(member_name);
        self.fact_builder.share_expression(Expression::Member {
            receiver_id: type_name,
            member_name,
        })
    }

    /// Gives a node the value of the one node inside it.
    fn copy_single_value(&self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        if let Some(inner_child) = self.list_children(open_node).last() {
            read_node.value = inner_child.value;
            read_node.written_type = inner_child.written_type;
            read_node.left_value = inner_child.left_value;
        }
    }

    /// Reads a value with the type that the code turns it into.
    fn read_cast(&mut self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let children = self.list_children(open_node);
        let inner_value = children
            .first()
            .map_or(UNKNOWN_EXPRESSION, |inner_child| inner_child.value);

        // take the type after `as`
        let written_type = children
            .iter()
            .rfind(|child_reading| child_reading.kind == SwiftKind::WrittenType)
            .map_or(NO_FACT, |type_child| type_child.written_type);
        read_node.written_type = written_type;
        read_node.value = self.fact_builder.declared_value(written_type, inner_value);
    }

    /// Takes the first value with a known type of several, from the child with a field on.
    fn read_first_known_value(
        &mut self,
        open_node: &OpenNode<'tree>,
        read_node: &mut ChildReading<'source, 'tree>,
        first_field: Option<u16>,
    ) {
        // the condition of a choice is no value of it
        let mut value_children = self
            .list_children(open_node)
            .iter()
            .skip_while(|child_reading| first_field.is_some_and(|first_field| child_reading.field != first_field));
        let is_constant = value_children
            .clone()
            .all(|child_reading| self.fact_builder.is_constant(child_reading.value));

        // find the first value that says more than a fixed one does
        let known_child = value_children.find(|child_reading| {
            child_reading.value != UNKNOWN_EXPRESSION && !self.fact_builder.is_constant(child_reading.value)
                || child_reading.written_type != NO_FACT
        });
        if let Some(known_child) = known_child {
            read_node.value = known_child.value;
            read_node.written_type = known_child.written_type;
        }

        // a choice between two fixed values is fixed. one with another value is not
        if is_constant {
            read_node.value = self.fact_builder.constant_expression();
        } else if self.fact_builder.is_constant(read_node.value) {
            read_node.value = self.share_typed_value(read_node.written_type);
        }
    }

    /// Returns a value of a written type, or a value of no known type.
    pub(super) fn share_typed_value(&mut self, written_type: FactId) -> FactId {
        if written_type == NO_FACT {
            UNKNOWN_EXPRESSION
        } else {
            self.fact_builder.share_expression(Expression::Value(written_type))
        }
    }

    /// Reads a text. A text with values inside is fixed only if the values are.
    fn read_text(&mut self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        read_node.written_type = self.fact_builder.add_written_type(TEXT_TYPE_NAME, Vec::new());
        if self.has_only_constants(open_node) {
            let fixed_value = self.fact_builder.constant_expression();
            let text_value = self.fact_builder.share_expression(Expression::Typed {
                written_type: read_node.written_type,
                origin_id: fixed_value,
            });
            self.fact_builder.mark_constant(text_value);
            read_node.value = text_value;
        }
    }

    /// Reads the sum of two values, which joins two texts.
    fn read_sum(&mut self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let children = self.list_children(open_node);
        if let [left_child, right_child] = children {
            let (left_child, right_child) = (*left_child, *right_child);
            read_node.value = self.add_values(left_child.value, right_child.value);

            // the first known type is the one of the sum
            read_node.written_type = if left_child.written_type == NO_FACT {
                right_child.written_type
            } else {
                left_child.written_type
            };
        }
    }

    /// Returns the sum of two values. It has the type of the first one that has a type.
    fn add_values(&mut self, left_value: FactId, right_value: FactId) -> FactId {
        let joined_text = self.fact_builder.join_values(left_value, right_value);
        if joined_text != UNKNOWN_EXPRESSION || left_value == UNKNOWN_EXPRESSION && right_value == UNKNOWN_EXPRESSION {
            return joined_text;
        }
        self.fact_builder.add_expression(Expression::Choice {
            first_value: left_value,
            second_value: right_value,
        })
    }

    /// Adds the value before a sum's sign to a call or a member that the parser takes for the sum's, once nothing more
    /// follows the call.
    pub(super) fn add_left_value(&mut self, open_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let left_value = self
            .list_children(open_node)
            .first()
            .map_or(UNKNOWN_EXPRESSION, |first_child| first_child.left_value);
        if left_value == UNKNOWN_EXPRESSION {
            return;
        }

        // the next call or member belongs to the value after the sign too
        let outer_nodes = self
            .open_nodes
            .split_last()
            .map_or(&[][..], |(_, outer_nodes)| outer_nodes);
        // Keep the receiver separate when a call follows.
        if is_before_call_or_dot(outer_nodes, open_node) {
            read_node.left_value = left_value;
        } else {
            read_node.value = self.add_values(left_value, read_node.value);
        }
    }

    /// Says whether every value inside a node is fixed.
    fn has_only_constants(&self, open_node: &OpenNode<'tree>) -> bool {
        self.list_children(open_node)
            .iter()
            .all(|child_reading| self.fact_builder.is_constant(child_reading.value))
    }

    /// Reads a list or a dictionary with as many items as the code writes. The first item says the type of the items.
    /// `[Order]` before parentheses names a type and is no list.
    fn read_list(
        &mut self,
        open_node: &OpenNode<'tree>,
        read_node: &mut ChildReading<'source, 'tree>,
        first_item_position: usize,
    ) {
        let first_item = self.list_children(open_node).get(first_item_position).copied();
        let item_type = first_item.map_or(NO_FACT, |item_child| self.find_named_type(item_child));
        if item_type != NO_FACT {
            read_node.written_type = self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![item_type]);
        }

        // the written items are all that the list has
        let fixed_list = self.fact_builder.share_expression(Expression::FixedSizeList);
        read_node.value = if read_node.written_type == NO_FACT {
            fixed_list
        } else {
            self.fact_builder.declared_value(read_node.written_type, fixed_list)
        };
    }

    /// Declares a name that a closure keeps with a value of its own, as in `[store = self.store]`.
    fn read_capture(&mut self, open_node: &OpenNode<'tree>) {
        let children = self.list_children(open_node);
        if let [name_child, value_child] = children {
            let (name_child, value_child) = (*name_child, *value_child);
            self.bind_declared_name(name_child.text, NO_FACT, value_child.value);
        }
    }
}
