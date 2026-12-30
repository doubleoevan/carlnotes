//! Holds the nodes that the walk of a Swift file is inside of, their read children and the names of the types around
//! the walk's position.

use tree_sitter::Node;

use crate::swift_syntax::node_kinds::{FieldNumber, SwiftKind};
use crate::typed_languages::facts::{FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Holds a node that the walk is inside of.
#[derive(Clone, Copy)]
pub(super) struct OpenNode<'tree> {
    /// Holds the node.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node.
    pub(super) kind: SwiftKind,
    /// Says what the node is to its parent.
    pub(super) field: FieldNumber,
    /// Marks the first of the node's children among the read children.
    pub(super) first_child: usize,
    /// Holds the first line of the comments that lead the node, or the node's own line.
    pub(super) start_line: usize,
    /// Counts the type parameters that the code after the node can name.
    pub(super) type_parameter_count: usize,
    /// Says whether the next child is the value of the name that a condition declares.
    pub(super) has_open_name: bool,
    /// Marks the first child of the variable that a declaration of several variables reads now.
    pub(super) first_variable_child: usize,
    /// Says whether the code waits for the calls of the node with `await`.
    pub(super) is_awaited: bool,
}

/// Holds a node that the walk has read.
#[derive(Clone, Copy)]
pub(super) struct ChildReading<'source, 'tree> {
    /// Holds the node.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node.
    pub(super) kind: SwiftKind,
    /// Says what the node is to its parent.
    pub(super) field: FieldNumber,
    /// Marks the node's value. The read of a member that a call is on holds the value before the member's name.
    pub(super) value: FactId,
    /// Marks the type that a type annotation or a written type names, or the type that a value certainly has.
    pub(super) written_type: FactId,
    /// Holds a simple name, the name of a member or the label of an argument.
    pub(super) text: &'source str,
    /// Marks the value before the `+` or the `-` that the parser puts into the callee, as in `total + store.count()`.
    pub(super) left_value: FactId,
}

impl<'source, 'tree> ChildReading<'source, 'tree> {
    /// Starts with a node that has no value and no name yet.
    pub(super) fn new(syntax_node: Node<'tree>, node_kind: SwiftKind, field_number: FieldNumber) -> Self {
        Self {
            node: syntax_node,
            kind: node_kind,
            field: field_number,
            value: UNKNOWN_EXPRESSION,
            written_type: NO_FACT,
            text: "",
            left_value: UNKNOWN_EXPRESSION,
        }
    }
}

/// Holds a type parameter around the walk's position.
#[derive(Clone, Copy, Debug)]
pub(super) struct TypeParameter<'source> {
    /// Holds its name, such as `Row`.
    pub(super) name: &'source str,
    /// Marks the type that every type in its place is or extends, as in `<Row: Codable>`, or nothing.
    pub(super) constraint_type: FactId,
}

/// Says whether a node has nothing below it that the walk goes into, and still says something to the node around it.
pub(super) fn is_leaf_kind(node_kind: SwiftKind) -> bool {
    matches!(
        node_kind,
        SwiftKind::Name
            | SwiftKind::WrittenType
            | SwiftKind::Literal
            | SwiftKind::OwnInstance
            | SwiftKind::BaseInstance
            | SwiftKind::ArgumentLabel
            | SwiftKind::MemberName
            | SwiftKind::KeyPath
            | SwiftKind::TypeAnnotation
            | SwiftKind::Pattern
            | SwiftKind::ClosureParameters
    )
}

/// Says whether a node puts an operator between values. The parser takes `total + store.count(orders)` for a call of
/// `total + store.count`, so what follows such a node belongs to its last value.
pub(super) fn is_operation_kind(node_kind: SwiftKind) -> bool {
    matches!(
        node_kind,
        SwiftKind::Operation | SwiftKind::Sum | SwiftKind::Range | SwiftKind::Coalesce | SwiftKind::Choice
    )
}

/// Says whether a call is on the node whose children start at an index. The call around an operation is on the
/// operation's last value.
pub(super) fn is_called(outer_nodes: &[OpenNode<'_>], first_child: usize) -> bool {
    let mut child_index = first_child;
    for outer_node in outer_nodes.iter().rev() {
        // stop at the first node that is no operation, or that starts with the value
        if !is_operation_kind(outer_node.kind) || child_index == outer_node.first_child {
            return outer_node.kind == SwiftKind::Call && outer_node.first_child == child_index;
        }
        child_index = outer_node.first_child;
    }
    false
}

/// Says whether a call or a dot follows an operation, also after `!`.
pub(super) fn is_before_call_or_dot(outer_nodes: &[OpenNode<'_>], operation_node: &OpenNode<'_>) -> bool {
    let outer_node = outer_nodes.iter().rfind(|outer_node| {
        outer_node.kind != SwiftKind::Wrapper || outer_node.first_child != operation_node.first_child
    });

    // the call or the dot must start with the operation
    outer_node.is_some_and(|outer_node| {
        outer_node.first_child == operation_node.first_child
            && matches!(outer_node.kind, SwiftKind::Call | SwiftKind::Member)
    })
}

/// Says whether a node declares a type or a protocol, or extends a type.
pub(super) fn is_type_kind(node_kind: SwiftKind) -> bool {
    matches!(node_kind, SwiftKind::Type | SwiftKind::Protocol)
}

/// Says whether a declaration reads its own types and names as the walk enters it.
pub(super) fn is_header_kind(node_kind: SwiftKind) -> bool {
    matches!(
        node_kind,
        SwiftKind::Type
            | SwiftKind::Protocol
            | SwiftKind::Function
            | SwiftKind::Initializer
            | SwiftKind::Deinitializer
            | SwiftKind::Subscript
            | SwiftKind::TypeAlias
            | SwiftKind::AssociatedType
    )
}
