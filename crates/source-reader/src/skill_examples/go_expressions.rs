//! Lists what a Go example may hold: calls and values of its package, and the literals that they take.

use tree_sitter::Node;

use crate::syntax_tree::to_text;

/// Names the import of the checked package in every example.
const PACKAGE_IMPORT_NAME: &str = "pkg";

/// Lists the types of Go that an example may name.
const BASIC_TYPE_NAMES: [&str; 21] = [
    "any",
    "bool",
    "byte",
    "complex128",
    "complex64",
    "error",
    "float32",
    "float64",
    "int",
    "int16",
    "int32",
    "int64",
    "int8",
    "rune",
    "string",
    "uint",
    "uint16",
    "uint32",
    "uint64",
    "uint8",
    "uintptr",
];

/// Lists the functions of Go that an example may call.
const ALLOWED_BUILT_IN_FUNCTIONS: [&str; 5] = ["cap", "len", "max", "min", "new"];

/// Lists the operators with one operand that an example may use.
const ALLOWED_UNARY_OPERATORS: [&str; 5] = ["!", "*", "+", "-", "^"];

/// Lists the constants of the `time` package that an example may use.
const DURATION_CONSTANTS: [&str; 6] = ["Hour", "Microsecond", "Millisecond", "Minute", "Nanosecond", "Second"];

/// Lists the functions of the `context` package that an example may call.
const EMPTY_CONTEXT_FUNCTIONS: [&str; 2] = ["Background", "TODO"];

/// Says what a node of an expression stands for.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum GoNodeRole {
    /// A value or a part of a value.
    Value,
    /// A type.
    TypeExpression,
    /// The key of a value in a composite literal. The key can be the name of a field.
    LiteralKey,
    /// A name that the check of its parent node covers.
    CheckedName,
}

/// Checks that a file has one wrapped expression, and that the expression uses the package and has only allowed forms.
pub fn is_allowed_go_expression(root_node: Node<'_>, source_text: &str) -> bool {
    let Some(expression_node) = find_wrapped_expression(root_node, source_text) else {
        return false;
    };

    // refuse a node that is not allowed in its role
    let mut has_package_member = false;
    let mut unchecked_nodes = vec![(expression_node, GoNodeRole::Value)];
    while let Some((syntax_node, node_role)) = unchecked_nodes.pop() {
        if !is_allowed_node(syntax_node, node_role, source_text) {
            return false;
        }
        has_package_member |= is_package_member(syntax_node, source_text);

        // skip the parts of a text or a number, because the parts are no code
        if is_plain_literal(syntax_node) {
            continue;
        }

        // check the children next
        let mut child_cursor = syntax_node.walk();
        for (child_index, child_node) in (0..).zip(syntax_node.named_children(&mut child_cursor)) {
            let grammar_field_name = syntax_node.field_name_for_named_child(child_index);
            let child_role = to_child_node_role((syntax_node, node_role), grammar_field_name, child_node.kind());
            unchecked_nodes.push((child_node, child_role));
        }
    }

    // an expression that leaves the package out proves nothing about it
    has_package_member
}

/// Returns the expression between the wrapper's parentheses, or nothing if the expression closes the parentheses.
fn find_wrapped_expression<'tree>(root_node: Node<'tree>, source_text: &str) -> Option<Node<'tree>> {
    // require the package's name and one declaration
    let declaration_node = root_node.named_child(1)?;
    if root_node.named_child_count() != 2 || declaration_node.named_child_count() != 1 {
        return None;
    }

    // require one value that ends with the file's last parenthesis
    let value_list_node = declaration_node.named_child(0)?.child_by_field_name("value")?;
    let expression_node = value_list_node.named_child(0)?;
    let is_only_expression = value_list_node.named_child_count() == 1
        && expression_node.kind() == "parenthesized_expression"
        && expression_node.end_byte() == source_text.trim_end().len();
    is_only_expression.then_some(expression_node)
}

/// Checks a node without its children.
fn is_allowed_node(syntax_node: Node<'_>, node_role: GoNodeRole, source_text: &str) -> bool {
    match (node_role, syntax_node.kind()) {
        (GoNodeRole::CheckedName, _) | (GoNodeRole::LiteralKey, "literal_element") => true,
        (GoNodeRole::TypeExpression, "type_identifier") => {
            BASIC_TYPE_NAMES.contains(&to_text(syntax_node, source_text))
        }
        (GoNodeRole::TypeExpression, "qualified_type") => is_package_member(syntax_node, source_text),
        (GoNodeRole::TypeExpression, node_kind) => matches!(
            node_kind,
            "array_type"
                | "generic_type"
                | "map_type"
                | "parenthesized_type"
                | "pointer_type"
                | "slice_type"
                | "type_arguments"
                | "type_elem"
        ),
        (_, "identifier") => BASIC_TYPE_NAMES.contains(&to_text(syntax_node, source_text)),
        (_, "call_expression") => is_allowed_call(syntax_node, source_text),
        (_, "selector_expression") => is_allowed_selector(syntax_node, source_text),
        (_, "unary_expression") => is_allowed_unary_expression(syntax_node, source_text),
        (_, node_kind) => {
            is_plain_literal(syntax_node)
                || matches!(
                    node_kind,
                    "argument_list"
                        | "binary_expression"
                        | "composite_literal"
                        | "index_expression"
                        | "keyed_element"
                        | "literal_element"
                        | "literal_value"
                        | "parenthesized_expression"
                        | "slice_expression"
                        | "type_conversion_expression"
                        | "type_instantiation_expression"
                        | "variadic_argument"
                )
        }
    }
}

/// Checks for a text, a number or one of Go's own values.
fn is_plain_literal(syntax_node: Node<'_>) -> bool {
    matches!(
        syntax_node.kind(),
        "false"
            | "float_literal"
            | "imaginary_literal"
            | "int_literal"
            | "interpreted_string_literal"
            | "nil"
            | "raw_string_literal"
            | "rune_literal"
            | "true"
    )
}

/// Checks the name of a called function. A function with a longer expression has its own check.
fn is_allowed_call(call_node: Node<'_>, source_text: &str) -> bool {
    let Some(function_node) = call_node.child_by_field_name("function") else {
        return false;
    };

    // allow Go's functions, and the conversions to Go's types
    let function_name = to_text(function_node, source_text);
    function_node.kind() != "identifier"
        || ALLOWED_BUILT_IN_FUNCTIONS.contains(&function_name)
        || BASIC_TYPE_NAMES.contains(&function_name)
}

/// Checks the package in front of a name. A longer expression in front of a name has its own check.
fn is_allowed_selector(selector_node: Node<'_>, source_text: &str) -> bool {
    let (Some(operand_node), Some(selected_name_node)) = (
        selector_node.child_by_field_name("operand"),
        selector_node.child_by_field_name("field"),
    ) else {
        return false;
    };
    if operand_node.kind() != "identifier" {
        return true;
    }

    // allow the checked package, two functions of `context` and the constants of `time`
    let selected_name = to_text(selected_name_node, source_text);
    match to_text(operand_node, source_text) {
        PACKAGE_IMPORT_NAME => true,
        "context" => EMPTY_CONTEXT_FUNCTIONS.contains(&selected_name) && is_called_without_arguments(selector_node),
        "time" => DURATION_CONSTANTS.contains(&selected_name),
        _ => false,
    }
}

/// Checks that the parent node calls a function without an argument.
fn is_called_without_arguments(function_node: Node<'_>) -> bool {
    function_node.parent().is_some_and(|parent_node| {
        parent_node.child_by_field_name("function") == Some(function_node)
            && parent_node
                .child_by_field_name("arguments")
                .is_some_and(|argument_list_node| argument_list_node.named_child_count() == 0)
    })
}

/// Checks an operator with one operand. The operator `&` needs a composite literal as its operand.
fn is_allowed_unary_expression(unary_expression_node: Node<'_>, source_text: &str) -> bool {
    let (Some(operator_node), Some(operand_node)) = (
        unary_expression_node.child_by_field_name("operator"),
        unary_expression_node.child_by_field_name("operand"),
    ) else {
        return false;
    };
    let operator_text = to_text(operator_node, source_text);
    ALLOWED_UNARY_OPERATORS.contains(&operator_text)
        || (operator_text == "&" && operand_node.kind() == "composite_literal")
}

/// Checks for a member of the package, such as `pkg.NewClient` or the type `pkg.Options`.
fn is_package_member(syntax_node: Node<'_>, source_text: &str) -> bool {
    let package_name_node = match syntax_node.kind() {
        "qualified_type" => syntax_node.child_by_field_name("package"),
        "selector_expression" => syntax_node.child_by_field_name("operand"),
        _ => None,
    };
    package_name_node.is_some_and(|package_name_node| to_text(package_name_node, source_text) == PACKAGE_IMPORT_NAME)
}

/// Returns the role of a child node.
fn to_child_node_role(
    (parent_node, parent_role): (Node<'_>, GoNodeRole),
    grammar_field_name: Option<&str>,
    child_node_kind: &str,
) -> GoNodeRole {
    match (parent_node.kind(), grammar_field_name) {
        // the check of the parent node covers these names
        ("qualified_type", Some(_)) | ("selector_expression", Some("field")) => GoNodeRole::CheckedName,
        ("selector_expression", Some("operand")) | ("call_expression", Some("function"))
            if child_node_kind == "identifier" =>
        {
            GoNodeRole::CheckedName
        }
        ("literal_element", _) if parent_role == GoNodeRole::LiteralKey && child_node_kind == "identifier" => {
            GoNodeRole::CheckedName
        }

        // the key of a composite literal can be a field's name
        ("keyed_element", Some("key")) => GoNodeRole::LiteralKey,

        // the length of an array is a value, and every other part of a type is a type
        ("array_type", Some("length")) => GoNodeRole::Value,
        (_, Some("type" | "type_arguments")) => GoNodeRole::TypeExpression,
        _ if parent_role == GoNodeRole::TypeExpression || is_type_node_kind(child_node_kind) => {
            GoNodeRole::TypeExpression
        }
        _ => GoNodeRole::Value,
    }
}

/// Checks for a type among the arguments of `new` or the parts of an instantiation.
fn is_type_node_kind(node_kind: &str) -> bool {
    node_kind == "type_identifier" || node_kind.ends_with("_type")
}
