//! Says whether a value's text is fixed in the source.

use tree_sitter::Node;

use crate::syntax_tree::unwrap_parentheses;

/// Says whether a value can change. Only a literal and a list or a template of literals are fixed.
pub fn is_changing_value(value_node: Node<'_>) -> bool {
    let mut unread_nodes = vec![value_node];
    while let Some(node) = unread_nodes.pop() {
        match node.kind() {
            // a literal and the fixed parts of a template
            "string" | "number" | "true" | "false" | "null" | "regex" | "string_fragment" | "escape_sequence"
            | "comment" => {}
            // check every part of a list or a template. a list or a template is fixed if every part is fixed
            "array" | "arguments" | "template_string" | "parenthesized_expression" => {
                let mut cursor = node.walk();
                unread_nodes.extend(node.named_children(&mut cursor));
            }
            _ => return true,
        }
    }
    false
}

/// Says whether a text is built from values. Such a text is a template with values or a concatenation.
pub fn is_built_text(value_node: Node<'_>) -> bool {
    let value_node = unwrap_parentheses(value_node);
    match value_node.kind() {
        "template_string" => is_changing_value(value_node),
        "binary_expression" => value_node
            .child_by_field_name("operator")
            .is_some_and(|operator_node| operator_node.kind() == "+"),
        _ => false,
    }
}
