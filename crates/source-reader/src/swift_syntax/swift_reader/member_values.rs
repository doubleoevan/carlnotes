//! Reads the members that the code of a Swift file names and the new values that it gives them.

use tree_sitter::Node;

use crate::swift_syntax::argument_labels::ANY_LABEL;
use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode, is_called};
use crate::typed_languages::fact_builder::NewOperation;
use crate::typed_languages::facts::{
    ARRAY_TYPE_NAME, Expression, FactId, FirstArgumentKind, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};

/// Names the member that stands for the type itself, as in `Order.self`.
const TYPE_MEMBER: &str = "self";

/// Names the list of all cases of an enum. The enum fixes how many there are.
const ALL_CASES_MEMBER: &str = "allCases";

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Reads a member of a value. The name of a call and the target of a new value stay unread for the node around
    /// them.
    pub(super) fn read_member(&mut self, member_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let children = self.list_children(member_node);
        let (Some(receiver_child), Some(name_child)) = (children.first().copied(), children.get(1).copied()) else {
            return;
        };
        read_node.text = name_child.text;

        // find the code around the member
        let outer_nodes = self
            .open_nodes
            .split_last()
            .map_or(&[][..], |(_, outer_nodes)| outer_nodes);
        let is_target = outer_nodes.last().is_some_and(|outer_node| {
            outer_node.kind == SwiftKind::Assignment && outer_node.first_child == member_node.first_child
        });

        // a call or a new value reads the member itself, and needs only what it belongs to
        if is_target || is_called(outer_nodes, member_node.first_child) {
            read_node.value = receiver_child.value;
            return;
        }

        // `Order.self` is the type itself, and `order.self` is the value itself
        if name_child.text == TYPE_MEMBER {
            read_node.value = receiver_child.value;
            read_node.written_type = self.find_named_type(receiver_child);
            return;
        }
        read_node.value = self.find_member_value(member_node.node, receiver_child.value, name_child.text);
    }

    /// Returns the value of a member: a type inside a type, or what the member holds.
    pub(super) fn find_member_value(
        &mut self,
        member_node: Node<'tree>,
        receiver_value: FactId,
        member_name: &str,
    ) -> FactId {
        let receiver_expression = self.fact_builder.file_facts.expression(receiver_value);
        if !matches!(receiver_expression, Expression::TypeName(_)) {
            return self.read_value_member(member_node, receiver_value, member_name);
        }

        // a type inside a type, or a type of a module
        if is_type_text(member_name) {
            let dotted_name = self.to_dotted_name(member_node);
            let full_name = self.to_full_type_name(&dotted_name);
            return self.fact_builder.dotted_type_name(&full_name, member_node);
        }

        // the enum fixes how many cases there are
        if member_name == ALL_CASES_MEMBER {
            let type_name = self.to_dotted_name(member_node);
            let enum_name = type_name.strip_suffix(".allCases").unwrap_or(&type_name).to_owned();
            let full_name = self.to_full_type_name(&enum_name);

            // type the list by its enum
            let enum_type = self.fact_builder.add_written_type(&full_name, Vec::new());
            let list_type = self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![enum_type]);
            let fixed_list = self.fact_builder.share_expression(Expression::FixedSizeList);
            return self.fact_builder.declared_value(list_type, fixed_list);
        }
        self.read_value_member(member_node, receiver_value, member_name)
    }

    /// Returns what a member of a value holds. The first read of a member in a function or a loop is an operation.
    pub(super) fn read_value_member(
        &mut self,
        member_node: Node<'tree>,
        receiver_value: FactId,
        member_name: &str,
    ) -> FactId {
        if receiver_value == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }

        // Preserve separate reads in other functions and loops, even for the same receiver.
        let name_id = self.fact_builder.intern(member_name);
        let member_scope = (self.fact_builder.current_function, self.fact_builder.current_context);
        let member_key = (receiver_value, name_id, member_scope);

        // read each member once
        if let Some(member_value) = self.member_values.get(&member_key) {
            return *member_value;
        }
        let member_value = self.fact_builder.add_operation(NewOperation {
            name_node: member_node,
            kind: OperationKind::Read,
            name: name_id,
            receiver: receiver_value,
            arguments: Vec::new(),
        });
        self.member_values.insert(member_key, member_value);
        member_value
    }

    /// Reads a new value for a local name or for a member.
    pub(super) fn read_assignment(&mut self, assignment_node: &OpenNode<'tree>) {
        let children = self.list_children(assignment_node);
        let (Some(target_child), Some(value_child)) = (children.first().copied(), children.get(1).copied()) else {
            return;
        };

        // `sql += name` makes another value of the old one
        let has_sign_before = self.is_changing_assignment(assignment_node.node);
        let new_value = if has_sign_before {
            UNKNOWN_EXPRESSION
        } else {
            value_child.value
        };
        let (receiver_value, member_name) = match target_child.kind {
            SwiftKind::Name => {
                // `_ = value` drops the value
                if target_child.text == ANY_LABEL || self.replace_local_value(target_child.text, new_value) {
                    return;
                }
                (self.fact_builder.own_expression(), target_child.text)
            }
            SwiftKind::Member => (target_child.value, target_child.text),
            _ => return,
        };

        // a new value of a member can run code of the member's file
        let name_id = self.fact_builder.intern(member_name);
        let written_value = self.fact_builder.add_operation(NewOperation {
            name_node: target_child.node,
            kind: OperationKind::Write,
            name: name_id,
            receiver: receiver_value,
            arguments: vec![new_value],
        });
        let operation_index = to_operation_index(written_value);
        let operation_fact = operation_index.and_then(|index| self.fact_builder.file_facts.operations.get_mut(index));

        // mark a text with values inside it
        if let Some(operation_fact) = operation_fact
            && value_child.kind == SwiftKind::Text
            && value_child.value == UNKNOWN_EXPRESSION
        {
            operation_fact.first_argument_kind = FirstArgumentKind::InterpolatedText;
        }
    }

    /// Says whether an assignment works with the old value too, as `+=` does.
    fn is_changing_assignment(&self, assignment_node: Node<'tree>) -> bool {
        let target_end = assignment_node
            .child_by_field_id(SWIFT_FIELDS.target)
            .map_or(assignment_node.start_byte(), |target_node| target_node.end_byte());

        // look at the first sign after the target
        let next_bytes = self.source_text.as_bytes().get(target_end..).unwrap_or_default();
        let next_sign = next_bytes.iter().find(|next_byte| !next_byte.is_ascii_whitespace());
        next_sign != Some(&b'=')
    }
}
