//! Reads the parts of an expression from its syntax alone: the function that a call names,
//! the value inside a reference, a chain of method calls, the text of a string literal and the name of a macro.

use tree_sitter::Node;

use super::grammar_fields;
use crate::syntax_tree::{MAXIMUM_LINKS, to_syntax_child, to_text};

/// Limits the text of a string literal that a name keeps, such as a query.
const MAXIMUM_TEXT_BYTES: usize = 16 * 1024;

/// Holds the first value of a chain of method calls and the methods that follow it, the last method first.
pub(super) struct MethodChain<'tree, 'text> {
    /// Holds the first value: a path call, a name, a field, a macro or any other expression.
    pub first_value_node: Node<'tree>,
    /// Names each method between the first value and the end of the chain.
    pub method_names: Vec<&'text str>,
    /// Holds the query text of a prepared statement, the argument of `prepare` in `client.prepare("...")`.
    pub prepared_text_node: Option<Node<'tree>>,
}

/// Returns the function or the method that a call names, without its type arguments.
pub(super) fn to_called_node(call_node: Node<'_>) -> Option<Node<'_>> {
    let function_node = call_node.child_by_field_id(*grammar_fields::FUNCTION)?;
    if function_node.kind() == "generic_function" {
        return function_node.child_by_field_id(*grammar_fields::FUNCTION);
    }
    Some(function_node)
}

/// Returns the value inside a reference, an `await`, a `?` and parentheses.
pub(super) fn unwrap_value(node: Node<'_>) -> Node<'_> {
    let mut current_node = node;
    for _ in 0..MAXIMUM_LINKS {
        let inner_node = match current_node.kind() {
            "await_expression" | "try_expression" | "parenthesized_expression" => current_node.named_child(0),
            "reference_expression" => current_node.child_by_field_name("value"),
            "unary_expression" => {
                let mut cursor = current_node.walk();
                current_node.named_children(&mut cursor).last()
            }
            _ => None,
        };
        let Some(inner_node) = inner_node else {
            break;
        };
        current_node = inner_node;
    }
    current_node
}

/// Follows a chain of method calls back to its first value.
pub(super) fn to_method_chain<'tree, 'text>(node: Node<'tree>, source_text: &'text str) -> MethodChain<'tree, 'text> {
    let mut method_names = Vec::new();
    let mut prepared_text_node = None;
    let mut current_node = unwrap_value(node);
    for _ in 0..MAXIMUM_LINKS {
        // a call to a path starts a chain. a call to a method continues the chain of its receiver
        let method_node = (current_node.kind() == "call_expression")
            .then(|| to_called_node(current_node))
            .flatten()
            .filter(|called_node| called_node.kind() == "field_expression");
        let Some(method_node) = method_node else {
            break;
        };
        let (Some(name_node), Some(receiver_node)) = (
            method_node.child_by_field_id(*grammar_fields::FIELD),
            method_node.child_by_field_id(*grammar_fields::VALUE),
        ) else {
            break;
        };

        // keep the text that the chain prepares as a statement
        let method_name = to_text(name_node, source_text);
        if matches!(method_name, "prepare" | "prepare_cached") {
            prepared_text_node = current_node
                .child_by_field_id(*grammar_fields::ARGUMENTS)
                .and_then(|arguments_node| to_syntax_child(arguments_node, 0));
        }

        // continue with the value that the method is called on
        method_names.push(method_name);
        current_node = unwrap_value(receiver_node);
    }
    MethodChain {
        first_value_node: current_node,
        method_names,
        prepared_text_node,
    }
}

/// Returns the text inside the quotes of a string literal.
pub(super) fn to_literal_text<'text>(literal_node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    if !matches!(literal_node.kind(), "string_literal" | "raw_string_literal") {
        return None;
    }

    // take the text between the first quote and the last
    let literal_text = to_text(literal_node, source_text);
    let text_start = literal_text.find('"')? + 1;
    let text_end = literal_text.rfind('"')?;
    literal_text
        .get(text_start..text_end)
        .filter(|quoted_text| quoted_text.len() <= MAXIMUM_TEXT_BYTES)
}

/// Returns the first string literal among a macro's own tokens, such as the query of `sqlx::query!`.
pub(super) fn to_macro_literal<'text>(macro_node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let token_tree_node = to_token_tree(macro_node)?;

    // read the tokens of the call itself, never a nested group
    let mut token_cursor = token_tree_node.walk();
    token_tree_node
        .children(&mut token_cursor)
        .find_map(|token_node| to_literal_text(token_node, source_text))
}

/// Lists the arguments of a macro call, each as its tokens without comments. A comma ends an argument.
pub(super) fn list_macro_arguments<'tree>(macro_node: Node<'tree>, source_text: &str) -> Vec<Vec<Node<'tree>>> {
    let Some(token_tree_node) = to_token_tree(macro_node) else {
        return Vec::new();
    };

    // leave out the brackets around the arguments
    let mut cursor = token_tree_node.walk();
    let mut token_nodes: Vec<Node<'_>> = token_tree_node
        .children(&mut cursor)
        .skip(1)
        .filter(|token_node| !token_node.is_extra())
        .collect();
    token_nodes.pop();

    // split the tokens at each comma
    token_nodes
        .split(|token_node| to_text(*token_node, source_text) == ",")
        .map(<[Node<'_>]>::to_vec)
        .collect()
}

/// Returns the tokens that a macro call passes, as one group.
pub(super) fn to_token_tree(macro_node: Node<'_>) -> Option<Node<'_>> {
    let mut cursor = macro_node.walk();
    macro_node
        .children(&mut cursor)
        .find(|child_node| child_node.kind() == "token_tree")
}

/// Returns the last name of a macro's path.
pub(super) fn to_macro_name<'text>(macro_node: Node<'_>, source_text: &'text str) -> &'text str {
    let path_node = macro_node.child_by_field_name("macro");
    let path_text = path_node.map_or("", |path_node| to_text(path_node, source_text));
    path_text.rsplit("::").next().unwrap_or(path_text).trim()
}
