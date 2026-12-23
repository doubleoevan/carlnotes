//! Holds what the Java reader and the Kotlin reader read the same way.

use tree_sitter::Node;

use crate::jvm_syntax::fact_builder::{FactBuilder, NewUse};
use crate::jvm_syntax::facts::{
    CoroutineDispatcher, FactId, JvmContext, JvmContextKind, JvmExpression, JvmUseKind, NO_FACT, UNKNOWN_EXPRESSION,
};
use crate::syntax_tree::{SyntaxWalk, WalkStep};

/// Limits the calls of one chain that a reader follows from a lambda's call.
pub(super) const MAXIMUM_CHAIN_CALLS: usize = 16;

/// Holds an open node around the walk's position with its kind. A node reads its kind's name anew at each call.
#[derive(Clone, Copy)]
pub(super) struct OpenNode<'tree> {
    /// Holds the node.
    pub node: Node<'tree>,
    /// Names the node's kind.
    pub kind: &'tree str,
}

/// Holds the context that a loop opens with.
pub(super) const LOOP_CONTEXT: JvmContext = JvmContext {
    parent: NO_FACT,
    kind: JvmContextKind::Loop,
    name: NO_FACT,
    receiver: UNKNOWN_EXPRESSION,
    has_literal_source: false,
    is_awaited: false,
    dispatcher: CoroutineDispatcher::Unset,
    is_moved_by_chain: false,
};

/// Reads the syntax tree of one language's files into facts.
pub(super) trait SyntaxReader<'source, 'tree> {
    /// Returns the builder of the file's facts.
    fn fact_builder(&mut self) -> &mut FactBuilder<'source>;

    /// Returns the open nodes around the walk's position, from the root down.
    fn open_ancestors(&mut self) -> &mut Vec<OpenNode<'tree>>;

    /// Reads what a node declares or opens before the walk reads its children.
    fn enter(&mut self, node: Node<'tree>, node_kind: &str);

    /// Reads what a node yields after the walk read its children.
    fn leave(&mut self, node: Node<'tree>, node_kind: &str);
}

/// Reads every named node of a file. The walk keeps its own list of open nodes and costs no stack.
pub(super) fn read_syntax_tree<'source, 'tree>(
    syntax_reader: &mut impl SyntaxReader<'source, 'tree>,
    root_node: Node<'tree>,
) {
    for walk_step in SyntaxWalk::new(root_node) {
        match walk_step {
            // read a node before its children. the last open node is the node's parent
            WalkStep::Enter(node) if node.is_named() => {
                let node_kind = node.kind();
                syntax_reader.enter(node, node_kind);
                syntax_reader.open_ancestors().push(OpenNode { node, kind: node_kind });
            }
            // read a node after its children. the last open node is the node's parent again
            WalkStep::Leave(node) if node.is_named() => {
                let node_kind = syntax_reader
                    .open_ancestors()
                    .pop()
                    .map_or("", |open_node| open_node.kind);
                syntax_reader.leave(node, node_kind);
                syntax_reader.fact_builder().leave_node(node);
            }
            // skip a node that the grammar gives no name, such as a keyword or a bracket
            _ => {}
        }
    }
}

/// Returns the parent of the node at the walk's position if the parent has the given kind.
pub(super) fn parent_of_kind<'tree>(open_ancestors: &[OpenNode<'tree>], node_kind: &str) -> Option<Node<'tree>> {
    open_ancestors
        .last()
        .filter(|parent_node| parent_node.kind == node_kind)
        .map(|parent_node| parent_node.node)
}

/// Says whether a type is private or sits in a private type.
pub(super) fn is_type_private(fact_builder: &FactBuilder<'_>, type_id: FactId) -> bool {
    fact_builder
        .file_facts
        .types
        .get(type_id as usize)
        .is_some_and(|jvm_type| jvm_type.is_private)
}

/// Declares a local name with its written type and the value that it starts as.
pub(super) fn declare_local(
    fact_builder: &mut FactBuilder<'_>,
    local_name: &str,
    written_type: FactId,
    origin_id: FactId,
) {
    let local_name_id = fact_builder.intern(local_name);
    let expression_id = fact_builder.declared_value(written_type, origin_id);
    fact_builder.bind_local(local_name_id, expression_id);
}

/// Declares a function's parameters in the function's scope, each as a value of its written type.
pub(super) fn declare_parameters(fact_builder: &mut FactBuilder<'_>, jvm_parameters: &[(FactId, FactId)]) {
    for &(parameter_name, written_type) in jvm_parameters {
        let expression_id = fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
        fact_builder.bind_local(parameter_name, expression_id);
    }
}

/// Records a read of a member of a value. A member of a type's name is a constant or a nested type and no read.
pub(super) fn add_member_read(
    fact_builder: &mut FactBuilder<'_>,
    read_node: Node<'_>,
    receiver_id: FactId,
    member_name: &str,
) {
    let member_name_id = fact_builder.intern(member_name);
    let expression_id = if matches!(
        fact_builder.file_facts.expression(receiver_id),
        JvmExpression::TypeName(_)
    ) {
        fact_builder.add_expression(JvmExpression::Member {
            receiver_id,
            member_name: member_name_id,
        })
    } else {
        fact_builder.add_use(NewUse {
            name_node: read_node,
            kind: JvmUseKind::Read,
            name: member_name_id,
            receiver: receiver_id,
            arguments: Vec::new(),
        })
    };
    fact_builder.remember_expression(read_node, expression_id);
}
