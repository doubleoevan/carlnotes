//! Reads the lambdas of a Kotlin file, with the call that takes each lambda.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{MAXIMUM_CHAIN_CALLS, declare_local};
use crate::jvm_syntax::facts::{CoroutineDispatcher, FactId, JvmContext, JvmContextKind, NO_FACT, UNKNOWN_EXPRESSION};
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_properties::list_declared_names;
use crate::jvm_syntax::strip_whitespace;
use crate::jvm_syntax::symbols::first_child_of_kind;
use crate::syntax_tree::list_syntax_children;

/// Lists the scope functions that pass their receiver to the lambda unchanged.
const SAME_VALUE_FUNCTIONS: [&str; 2] = ["let", "also"];

/// Lists the scope functions whose lambda has no parameter.
const RECEIVER_SCOPE_FUNCTIONS: [&str; 4] = ["apply", "run", "with", "use"];

impl<'tree> KotlinReader<'_, 'tree> {
    /// Opens a lambda. A lambda that a call takes is a context with the call's name and receiver.
    pub(super) fn enter_lambda(&mut self, lambda_node: Node<'tree>) {
        // find the call that takes the lambda. a lambda with no call is only a scope
        let call_node = self.find_lambda_call();
        let Some((call_node, callee_node)) =
            call_node.and_then(|call_node| Some((call_node, call_node.named_child(0)?)))
        else {
            self.fact_builder.enter_scope(lambda_node);
            self.declare_lambda_parameters(lambda_node, "", UNKNOWN_EXPRESSION);
            return;
        };

        // read the call's name, the value that the call is on and the call's first argument
        let (name_text, receiver_id) = match callee_node.kind() {
            "simple_identifier" => (self.text(callee_node), UNKNOWN_EXPRESSION),
            "navigation_expression" => {
                let receiver_id = callee_node
                    .named_child(0)
                    .map_or(UNKNOWN_EXPRESSION, |receiver_node| self.receiver_value(receiver_node));
                (self.to_member_name(callee_node).unwrap_or(""), receiver_id)
            }
            _ => ("", UNKNOWN_EXPRESSION),
        };
        let first_argument_node = first_child_of_kind(call_node, "call_suffix")
            .and_then(|suffix_node| first_child_of_kind(suffix_node, "value_arguments"))
            .and_then(|arguments_node| arguments_node.named_child(0))
            .and_then(|argument_node| list_syntax_children(argument_node).into_iter().last());

        // read the scope function `with` as a call on its first argument
        let receiver_id = match first_argument_node {
            Some(argument_node) if name_text == "with" && receiver_id == UNKNOWN_EXPRESSION => {
                self.value_of(argument_node)
            }
            _ => receiver_id,
        };

        // open a context for the lambda and declare its parameters
        let jvm_context = JvmContext {
            parent: NO_FACT,
            kind: JvmContextKind::Lambda,
            name: self.fact_builder.intern(name_text),
            receiver: receiver_id,
            has_literal_source: first_argument_node
                .is_some_and(|argument_node| name_text == "repeat" && argument_node.kind() == "integer_literal"),
            is_awaited: false,
            dispatcher: first_argument_node.map_or(CoroutineDispatcher::Unset, |argument_node| {
                self.to_dispatcher(argument_node)
            }),
            is_moved_by_chain: self.is_moved_by_chain(call_node),
        };
        self.fact_builder.enter_context(lambda_node, jvm_context);
        self.declare_lambda_parameters(lambda_node, name_text, receiver_id);
    }

    /// Finds the call that takes a lambda. The lambda trails the call or sits in its parentheses.
    fn find_lambda_call(&self) -> Option<Node<'tree>> {
        let suffix_place = self
            .open_ancestors
            .iter()
            .rev()
            .take(4)
            .position(|ancestor_node| ancestor_node.kind == "call_suffix")?;

        // take the suffix's parent if the parent is a call
        let call_place = self.open_ancestors.len().checked_sub(suffix_place + 2)?;
        self.open_ancestors
            .get(call_place)
            .filter(|call_node| call_node.kind == "call_expression")
            .map(|call_node| call_node.node)
    }

    /// Declares a lambda's parameters, or the implicit `it` of a lambda that names none.
    fn declare_lambda_parameters(&mut self, lambda_node: Node<'_>, call_name: &str, receiver_id: FactId) {
        // pass the receiver itself for a scope function and one element of it for any other call
        let passed_value = if SAME_VALUE_FUNCTIONS.contains(&call_name) {
            receiver_id
        } else if RECEIVER_SCOPE_FUNCTIONS.contains(&call_name) {
            UNKNOWN_EXPRESSION
        } else {
            self.fact_builder.element_of(receiver_id)
        };

        // declare the implicit `it` of a lambda that names no parameter
        let Some(parameters_node) = first_child_of_kind(lambda_node, "lambda_parameters") else {
            let parameter_name = self.fact_builder.intern("it");
            self.fact_builder.bind_local(parameter_name, passed_value);
            return;
        };

        // give the value to the first parameter, or to the second if the first is the element's index
        let value_place = usize::from(call_name.contains("Indexed"));
        for (parameter_place, (name_node, type_node)) in list_declared_names(parameters_node).into_iter().enumerate() {
            let parameter_name = self.text(name_node);
            let written_type = self.read_optional_type(type_node);

            // declare the parameter. only the parameter at that place starts as the value
            let origin_id = if parameter_place == value_place {
                passed_value
            } else {
                UNKNOWN_EXPRESSION
            };
            declare_local(&mut self.fact_builder, parameter_name, written_type, origin_id);
        }
    }

    /// Says whether the chain after a call moves the call's work. A flow moves its work with `flowOn`, and a
    /// subscription with the scheduler for blocking work.
    fn is_moved_by_chain(&self, call_node: Node<'_>) -> bool {
        let Some(call_place) = self
            .open_ancestors
            .iter()
            .rposition(|ancestor_node| ancestor_node.node.id() == call_node.id())
        else {
            return false;
        };

        // follow the calls on the call's result, from the inside out. each is a navigation and then a call
        let mut inner_node = call_node;
        let mut outer_nodes = self.open_ancestors.get(..call_place).unwrap_or_default().iter().rev();
        for _ in 0..MAXIMUM_CHAIN_CALLS {
            let (Some(outer_navigation), Some(outer_call)) = (outer_nodes.next(), outer_nodes.next()) else {
                return false;
            };

            // stop if the two nodes are no call on the result so far
            let receiver_node = outer_navigation.node.named_child(0);
            let is_next_call = outer_navigation.kind == "navigation_expression"
                && outer_call.kind == "call_expression"
                && receiver_node.is_some_and(|receiver_node| receiver_node.id() == inner_node.id());
            if !is_next_call {
                return false;
            }

            // stop at a call that moves the work
            let member_name = self.to_member_name(outer_navigation.node).unwrap_or("");
            let is_elastic_scheduler = || self.text(outer_call.node).contains("boundedElastic");
            if member_name == "flowOn" || (member_name == "subscribeOn" && is_elastic_scheduler()) {
                return true;
            }

            // go on with the call around this one
            inner_node = outer_call.node;
        }
        false
    }

    /// Says which dispatcher an argument names. A plain name or member is a dispatcher that the code was given.
    fn to_dispatcher(&self, argument_node: Node<'_>) -> CoroutineDispatcher {
        let argument_text = strip_whitespace(self.text(argument_node));
        let is_plain_name = !argument_text.is_empty()
            && argument_text
                .chars()
                .all(|character| character.is_alphanumeric() || matches!(character, '.' | '_'));
        match argument_text.as_str() {
            "Dispatchers.IO" => CoroutineDispatcher::Io,
            _ if argument_text.starts_with("Dispatchers.") => CoroutineDispatcher::Other,
            _ if is_plain_name && argument_node.kind() != "integer_literal" => CoroutineDispatcher::Injected,
            _ => CoroutineDispatcher::Unset,
        }
    }
}
