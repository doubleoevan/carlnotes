//! Reads the lambdas of a Java file, with the call that takes each lambda.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{MAXIMUM_CHAIN_CALLS, OpenNode, declare_local};
use crate::jvm_syntax::facts::{CoroutineDispatcher, FactId, JvmContext, JvmContextKind, NO_FACT, UNKNOWN_EXPRESSION};
use crate::jvm_syntax::java_reader::JavaReader;
use crate::syntax_tree::list_syntax_children;

impl<'tree> JavaReader<'_, 'tree> {
    /// Opens a lambda. A lambda that a call takes is a context with the call's name and receiver.
    pub(super) fn enter_lambda(&mut self, lambda_node: Node<'tree>) {
        let Some(call_node) = self.find_lambda_call() else {
            self.fact_builder.enter_scope(lambda_node);
            self.declare_lambda_parameters(lambda_node, UNKNOWN_EXPRESSION);
            return;
        };

        // open a context with the receiver and the name of the call
        let receiver_id = call_node
            .child_by_field_name("object")
            .map_or(UNKNOWN_EXPRESSION, |object_node| self.receiver_value(object_node));
        let call_name = call_node
            .child_by_field_name("name")
            .map_or(NO_FACT, |name_node| self.fact_builder.intern(self.text(name_node)));
        let jvm_context = JvmContext {
            parent: NO_FACT,
            kind: JvmContextKind::Lambda,
            name: call_name,
            receiver: receiver_id,
            has_literal_source: false,
            is_awaited: false,
            dispatcher: CoroutineDispatcher::Unset,
            is_moved_by_chain: self.is_moved_by_chain(call_node),
        };
        self.fact_builder.enter_context(lambda_node, jvm_context);
        self.declare_lambda_parameters(lambda_node, receiver_id);
    }

    /// Finds the call whose parentheses hold a lambda.
    fn find_lambda_call(&self) -> Option<Node<'tree>> {
        let call_place = self.open_ancestors.len().checked_sub(2)?;
        self.open_ancestors
            .get(call_place)
            .filter(|call_node| call_node.kind == "method_invocation")
            .map(|call_node| call_node.node)
    }

    /// Declares a lambda's parameters. A first parameter with no type is one element of the call's receiver.
    fn declare_lambda_parameters(&mut self, lambda_node: Node<'_>, receiver_id: FactId) {
        let Some(parameters_node) = lambda_node.child_by_field_name("parameters") else {
            return;
        };

        // read a lambda with one bare name as a lambda with that one parameter
        let parameter_nodes = match parameters_node.kind() {
            "identifier" => vec![parameters_node],
            _ => list_syntax_children(parameters_node),
        };
        for (parameter_place, parameter_node) in parameter_nodes.into_iter().enumerate() {
            let name_node = parameter_node.child_by_field_name("name").unwrap_or(parameter_node);
            let parameter_name = self.text(name_node);
            let written_type = self.read_optional_type(parameter_node.child_by_field_name("type"));

            // take the element of the receiver for the first parameter that names no type
            let element_id = if parameter_place == 0 && written_type == NO_FACT {
                self.fact_builder.element_of(receiver_id)
            } else {
                UNKNOWN_EXPRESSION
            };
            declare_local(&mut self.fact_builder, parameter_name, written_type, element_id);
        }
    }

    /// Says whether the chain after a call subscribes its work on the scheduler for blocking work.
    fn is_moved_by_chain(&self, call_node: Node<'_>) -> bool {
        let mut inner_node = call_node;

        // follow the calls on the call's result, from the inside out
        for OpenNode {
            node: outer_node,
            kind: outer_kind,
        } in self.open_ancestors.iter().rev().skip(2).take(MAXIMUM_CHAIN_CALLS)
        {
            // stop at a node that is no call on the result so far
            let is_next_call = *outer_kind == "method_invocation"
                && outer_node
                    .child_by_field_name("object")
                    .is_some_and(|object_node| object_node.id() == inner_node.id());
            if !is_next_call {
                return false;
            }

            // stop at a subscription on the scheduler for blocking work
            if self.is_blocking_subscription(*outer_node) {
                return true;
            }
            inner_node = *outer_node;
        }
        false
    }

    /// Says whether a call subscribes its work on the scheduler for blocking work.
    fn is_blocking_subscription(&self, call_node: Node<'_>) -> bool {
        let call_name = call_node
            .child_by_field_name("name")
            .map_or("", |name_node| self.text(name_node));
        call_name == "subscribeOn" && self.text(call_node).contains("boundedElastic")
    }
}
