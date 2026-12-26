//! Holds what is open around the position of the walk: the nodes, the types, the bodies and what holds for their code.

use tree_sitter::Node;

use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind};
use crate::ruby_syntax::ruby_reader::visibility::HiddenMethods;
use crate::untyped_languages::facts::{FactId, NO_FACT};

/// Holds a node that the walk is inside of.
#[derive(Clone, Copy)]
pub(super) struct OpenNode<'tree> {
    /// Holds the node.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node.
    pub(super) kind: RubyKind,
    /// Numbers the field that the node has in its parent, or zero.
    pub(super) field: u16,
    /// Marks the first of the node's children among the read children.
    pub(super) first_child_index: usize,
    /// Counts the types around the node.
    pub(super) outer_type_count: usize,
    /// Says what holds for the code around the node.
    pub(super) outer_code_context: CodeContext,
    /// Marks the loop, the block or the counting condition around the node.
    pub(super) outer_context: FactId,
    /// Counts the branches around the node.
    pub(super) outer_branch_count: usize,
    /// Counts the values that the code around the node has checked.
    pub(super) outer_check_count: usize,
}

/// Holds a named node that the walk has read.
#[derive(Clone, Copy)]
pub(super) struct ChildReading<'tree> {
    /// Holds the node.
    pub(super) node: Node<'tree>,
    /// Says how the walk reads the node.
    pub(super) kind: RubyKind,
    /// Numbers the field that the node has in its parent, or zero.
    pub(super) field: u16,
    /// Marks the node's value.
    pub(super) value: FactId,
    /// Marks the key of a pair.
    pub(super) key: FactId,
}

/// Says what holds for the code at the walk's position.
#[derive(Clone, Copy)]
pub(super) struct CodeContext {
    /// Says which methods are private.
    pub(super) hidden_methods: HiddenMethods,
    /// Says whether a `def` declares a class method, as in `class << self`.
    pub(super) declares_class_methods: bool,
    /// Marks the object that a call with no receiver goes to, or the unknown value outside every type.
    pub(super) own_value: FactId,
    /// Names the types that a constant is looked for in, from the outermost one to the innermost one, or none.
    pub(super) constant_scopes: FactId,
    /// Says whether a `def` declares a method that no other file can call, as in the block of `describe`.
    pub(super) declares_block_methods: bool,
    /// Marks the row whose members a RABL template shows, or the unknown value.
    pub(super) row_value: FactId,
    /// Lists the options that each `with_options` around the code gives a relation, the innermost ones first.
    pub(super) shared_options: FactId,
}

/// Holds a class or a module around the walk's position.
#[derive(Clone, Copy)]
pub(super) struct OpenType<'source> {
    /// Holds the name that the file writes.
    pub(super) name: &'source str,
    /// Marks the type among the file's types.
    pub(super) type_id: FactId,
    /// Names the types that a constant in the type's body is looked for in.
    pub(super) constant_scopes: FactId,
}

/// Says which part of a web app the block of a call is.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum RoutePart {
    /// Marks code that is no part of its own.
    None,
    /// Marks the block of `before`, whose code runs ahead of every route.
    Filter,
    /// Marks the block of a route, whose instance variables no other route reads.
    Route,
    /// Marks a block in a route of Roda that handles some of the requests.
    InnerRoute,
}

/// Holds the body of a type, a method or a block around the walk's position.
#[derive(Clone, Copy)]
pub(super) struct OpenCode {
    /// Marks the method, or none outside every method.
    pub(super) function_id: FactId,
    /// Marks the context of a block, or none for the body of a type and a method.
    pub(super) closure_id: FactId,
    /// Says whether the code names its parameters. A block with no names calls them `it` and `_1`.
    pub(super) has_named_parameters: bool,
    /// Says which part of a web app the code is.
    pub(super) route_part: RoutePart,
    /// Says whether the code is a method that gets the request of a Rack app.
    pub(super) is_request_method: bool,
    /// Numbers the parameter of a block that the call returns in place of the block's own result, as `tap` does.
    pub(super) returned_parameter: Option<usize>,
}

impl Default for OpenCode {
    fn default() -> Self {
        Self {
            function_id: NO_FACT,
            closure_id: NO_FACT,
            has_named_parameters: false,
            route_part: RoutePart::None,
            is_request_method: false,
            returned_parameter: None,
        }
    }
}

/// Finds a child by the field that it has in its parent.
pub(super) fn find_child<'readings, 'tree>(
    child_readings: &'readings [ChildReading<'tree>],
    field_number: u16,
) -> Option<&'readings ChildReading<'tree>> {
    child_readings
        .iter()
        .find(|child_reading| child_reading.field == field_number)
}

/// Lists the arguments among the children of a call. An argument has no field.
pub(super) fn list_argument_children<'tree>(child_readings: &[ChildReading<'tree>]) -> Vec<ChildReading<'tree>> {
    let argument_children = child_readings.iter().filter(|child_reading| child_reading.field == 0);
    argument_children.copied().collect()
}

/// Says whether an assignment writes into a node.
pub(super) fn is_assigned_node(outer_kind: RubyKind, field_number: u16) -> bool {
    match outer_kind {
        RubyKind::Assignment | RubyKind::OperatorAssignment => field_number == RUBY_FIELDS.left,
        RubyKind::AssignmentTargets => true,
        _ => false,
    }
}
