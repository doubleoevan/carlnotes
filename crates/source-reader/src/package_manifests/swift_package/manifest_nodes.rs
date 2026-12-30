//! Finds the parts of a manifest's syntax tree.

use tree_sitter::Node;

/// Finds the first child of a kind.
pub fn child_of_kind<'tree>(node: Node<'tree>, kind: &str) -> Option<Node<'tree>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor).find(|child| child.kind() == kind)
}

/// Finds the last child that is no comment.
pub fn last_named_child(node: Node<'_>) -> Option<Node<'_>> {
    let child_count = u32::try_from(node.named_child_count()).ok()?;
    (0..child_count)
        .rev()
        .filter_map(|index| node.named_child(index))
        .find(|child| !child.is_extra())
}

/// Finds the statement that is all of a block.
pub fn only_statement(block: Node<'_>) -> Option<Node<'_>> {
    let mut cursor = block.walk();
    let mut statements = block.named_children(&mut cursor).filter(|part| !part.is_extra());
    let first_statement = statements.next();
    first_statement.filter(|_| statements.next().is_none())
}

/// Finds the name of `let name = …`.
pub fn property_name(declaration: Node<'_>) -> Option<Node<'_>> {
    child_of_kind(child_of_kind(declaration, "pattern")?, "simple_identifier")
}

/// Finds the value of `let name: Type = value`.
pub fn declared_value(declaration: Node<'_>) -> Option<Node<'_>> {
    let mut cursor = declaration.walk();
    let mut is_behind_sign = false;

    // take the first node behind the sign
    for child in declaration.children(&mut cursor) {
        if is_behind_sign && child.is_named() && !child.is_extra() {
            return Some(child);
        }
        is_behind_sign |= child.kind() == "=";
    }
    None
}

/// Finds the name behind the last dot of `receiver.name`.
pub fn suffix_name(expression: Node<'_>) -> Option<Node<'_>> {
    child_of_kind(last_named_child(expression)?, "simple_identifier")
}

/// Finds the first parameter's name of a closure such as `{ name in … }`.
pub fn closure_parameter(closure: Node<'_>) -> Option<Node<'_>> {
    let mut node = child_of_kind(closure, "lambda_function_type")?;
    for kind in ["lambda_function_type_parameters", "lambda_parameter"] {
        node = child_of_kind(node, kind)?;
    }
    child_of_kind(node, "simple_identifier")
}

/// Returns the word behind the last dot of a type's name.
pub fn last_word(type_name: &str) -> &str {
    type_name.rsplit('.').next().unwrap_or(type_name).trim()
}
