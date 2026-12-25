//! Holds the nodes that the walk of a C# file is inside of, their read children and what the walk remembers of them.

use tree_sitter::Node;

use crate::csharp_syntax::node_kinds::{CSharpKind, FieldNumber};
use crate::typed_languages::facts::{FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Holds a node that the walk is inside of.
#[derive(Clone, Copy)]
pub(super) struct OpenNode<'tree> {
    /// Holds the node.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node.
    pub(super) kind: CSharpKind,
    /// Says what the node is to its parent.
    pub(super) field: FieldNumber,
    /// Marks the first of the node's children among the read children.
    pub(super) first_child: usize,
    /// Holds the first line of the comments that lead the node, or the node's own line.
    pub(super) start_line: usize,
    /// Holds the line of the node's first child after its attributes, or zero until the walk meets that child.
    pub(super) declaration_line: usize,
    /// Marks the type around the node.
    pub(super) outer_type: FactId,
    /// Marks the function around the node.
    pub(super) outer_function: FactId,
    /// Marks the loop or the lambda that the code after the node is in.
    pub(super) next_context: FactId,
    /// Counts the operations before the node.
    pub(super) operation_count: usize,
    /// Counts the local names around the node.
    pub(super) local_count: usize,
    /// Counts the type parameters that the code after the node can name.
    pub(super) next_type_parameter_count: usize,
}

/// Holds a node that the walk has read.
#[derive(Clone, Copy)]
pub(super) struct ChildReading<'tree> {
    /// Holds the node, or the name of a declared variable.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node. A child that holds its value already is `Other`.
    pub(super) kind: CSharpKind,
    /// Says what the node is to its parent.
    pub(super) field: FieldNumber,
    /// Marks the node's value. The read of a member holds the value before the member's name.
    pub(super) value: FactId,
    /// Marks the name of a read or a written member.
    pub(super) name: FactId,
    /// Marks the first written type between the angle brackets after that name.
    pub(super) type_argument: FactId,
    /// Says whether a declared variable starts with a value. One such as `string sql;` gets its value later.
    pub(super) has_value: bool,
}

impl<'tree> ChildReading<'tree> {
    /// Starts with a node that has no value and no name yet.
    pub(super) fn new(syntax_node: Node<'tree>, node_kind: CSharpKind, field_number: FieldNumber) -> Self {
        Self {
            node: syntax_node,
            kind: node_kind,
            field: field_number,
            value: UNKNOWN_EXPRESSION,
            name: NO_FACT,
            type_argument: NO_FACT,
            has_value: false,
        }
    }
}

/// Holds a type parameter around the walk's position.
#[derive(Clone, Copy)]
pub(super) struct TypeParameter<'source> {
    /// Holds its name, such as `TContext`.
    pub(super) name: &'source str,
    /// Holds the byte where the file declares it.
    pub(super) start_byte: usize,
    /// Marks the type that every type in its place is or extends, as in `where TContext : DbContext`.
    pub(super) constraint_type: FactId,
}

/// Holds a call that waits for several tasks, such as `Task.WhenAll(orders, visits)`. An operation keeps fewer
/// arguments.
#[derive(Default)]
pub(super) struct JoinedTasks {
    /// Marks the value of the call.
    pub(super) joined_value: FactId,
    /// Lists the tasks.
    pub(super) tasks: Vec<FactId>,
}

/// Holds a member between the inner braces of a new object, such as `FileName` in `new Process { StartInfo = { FileName
/// = tool } }`.
pub(super) struct InnerMember<'tree> {
    /// Holds the index of the new object among the open nodes.
    pub(super) creation_index: usize,
    /// Marks the name before the inner braces.
    pub(super) outer_name: FactId,
    /// Holds the member with its new value.
    pub(super) member_child: ChildReading<'tree>,
}

/// Says whether a node has nothing below it that the walk goes into, and still says something to the node around it.
pub(super) fn is_leaf_kind(node_kind: CSharpKind) -> bool {
    matches!(
        node_kind,
        CSharpKind::Name
            | CSharpKind::GenericName
            | CSharpKind::DottedName
            | CSharpKind::WrittenType
            | CSharpKind::Text
            | CSharpKind::Literal
            | CSharpKind::OwnInstance
            | CSharpKind::Modifier
            | CSharpKind::ImplicitParameter
            | CSharpKind::Plus
            | CSharpKind::Coalesce
            | CSharpKind::Minus
            | CSharpKind::PlusAssign
            | CSharpKind::CoalesceAssign
            | CSharpKind::Step
    )
}

/// Says whether the names that a node declares end with the node. The names of an `if` go on after it.
pub(super) fn is_scope_kind(node_kind: CSharpKind) -> bool {
    matches!(
        node_kind,
        CSharpKind::Scope
            | CSharpKind::CaseScope
            | CSharpKind::ChoiceArm
            | CSharpKind::Foreach
            | CSharpKind::For
            | CSharpKind::While
            | CSharpKind::Query
            | CSharpKind::Lambda
            | CSharpKind::Accessor
            | CSharpKind::Indexer
            | CSharpKind::Method
            | CSharpKind::Constructor
            | CSharpKind::Destructor
            | CSharpKind::Operator
            | CSharpKind::Conversion
            | CSharpKind::LocalFunction
            | CSharpKind::Extension
            | CSharpKind::Class
            | CSharpKind::Struct
            | CSharpKind::Record
            | CSharpKind::Interface
            | CSharpKind::Enum
            | CSharpKind::Union
            | CSharpKind::Delegate
    )
}
