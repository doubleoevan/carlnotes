//! Finds page requests that wait for an earlier one whose result they do not use.

use std::collections::HashSet;

use tree_sitter::Node;

use super::{execution_scope, page_candidate};
use crate::component_syntax::nested_walk::NestedWalk;
use crate::file_reading::FileReading;
use crate::repository_map::script_symbols::list_pattern_names;
use crate::syntax_tree::{MAXIMUM_LINKS, SyntaxWalk, WalkStep, to_line, to_text};

/// Parts of a request that signs in, checks or writes. Such a request keeps its place in the order.
const ORDER_SENSITIVE_PATTERNS: [&str; 10] = [
    "login",
    "signin",
    "session",
    "permission",
    "method:",
    ".post(",
    ".put(",
    ".delete(",
    ".patch(",
    "promise.",
];

/// Holds a request that the page waits for.
struct AwaitedRequest<'text> {
    /// Names every value that depends on the request.
    result_names: HashSet<&'text str>,
    /// Holds the line of the wait.
    request_line: usize,
}

/// Reports each request that a page starts only after an earlier one, although it uses nothing of the earlier result.
pub fn check_request_order(
    root: Node<'_>,
    code: &str,
    reading: &mut FileReading,
    request_lines: &HashSet<usize>,
    is_component: bool,
) {
    let mut remaining_bytes = code.len().saturating_mul(4);

    // look at each block that runs while a page starts
    let mut tree_walk = NestedWalk::new(root);
    while let Some(block) = tree_walk.next_node() {
        if !matches!(block.kind(), "program" | "statement_block") {
            continue;
        }
        // the block itself counts, because a script's own statements have only the program around them
        let block_and_ancestors = tree_walk.open_nodes().iter().rev().take(MAXIMUM_LINKS).copied();
        if !is_page_start(
            execution_scope(block_and_ancestors, code).unwrap_or_default(),
            is_component,
        ) {
            continue;
        }

        // read the statements of one block in their order
        let mut previous_request: Option<AwaitedRequest<'_>> = None;
        let mut cursor = block.walk();
        for statement in block.named_children(&mut cursor) {
            // a deeply nested block costs its text once for each block around it
            let Some(bytes_left) = remaining_bytes.checked_sub(statement.byte_range().len()) else {
                return;
            };
            remaining_bytes = bytes_left;
            if can_skip_statement(statement) {
                continue;
            }

            // any other statement, such as a branch or a call, can need the result before it
            let Some((target, value)) = find_assignment(statement) else {
                previous_request = None;
                continue;
            };
            let value_text = to_text(value, code);
            let uses_previous_result =
                |earlier_request: &AwaitedRequest<'_>| uses_result_name(value, &earlier_request.result_names, code);

            // a value of the earlier result depends on the same request
            if !is_awaited_request(value, request_lines) {
                match &mut previous_request {
                    Some(earlier_request) if uses_previous_result(earlier_request) => {
                        earlier_request.result_names.extend(list_assigned_names(target, code))
                    }
                    Some(_) if value_text.contains("await") => previous_request = None,
                    _ => {}
                }
                continue;
            }
            if should_keep_request_order(value_text) {
                previous_request = None;
                continue;
            }

            let request_line = to_line(value);
            if let Some(earlier_request) = previous_request
                .as_ref()
                .filter(|earlier_request| !uses_previous_result(earlier_request))
            {
                let observation = format!(
                    "Independent page requests at lines {} and {request_line}",
                    earlier_request.request_line
                );
                let path = &reading.source_file.path;
                let candidate = page_candidate(path, request_line, "blockingRequest", &observation);
                reading.candidates.push(candidate);
            }
            previous_request = Some(AwaitedRequest {
                result_names: list_assigned_names(target, code).collect(),
                request_line,
            });
        }
    }
}

/// Says whether a statement only declares something, so that nothing runs at its place.
fn can_skip_statement(statement: Node<'_>) -> bool {
    matches!(
        statement.kind(),
        "comment"
            | "empty_statement"
            | "import_statement"
            | "function_declaration"
            | "class_declaration"
            | "interface_declaration"
            | "type_alias_declaration"
    )
}

/// Finds the name and the value of a statement that keeps one value, such as `const orders = …` or `orders.value = …`.
fn find_assignment(statement: Node<'_>) -> Option<(Node<'_>, Node<'_>)> {
    let first_child = statement.named_child(0)?;
    match (statement.kind(), first_child.kind()) {
        ("lexical_declaration" | "variable_declaration", "variable_declarator")
            if statement.named_child_count() == 1 =>
        {
            Some((
                first_child.child_by_field_name("name")?,
                first_child.child_by_field_name("value")?,
            ))
        }
        ("expression_statement", "assignment_expression") => Some((
            first_child.child_by_field_name("left")?,
            first_child.child_by_field_name("right")?,
        )),
        _ => None,
    }
}

/// Says whether a value waits for a request of its line.
fn is_awaited_request(value: Node<'_>, request_lines: &HashSet<usize>) -> bool {
    // TypeScript puts the wait on the function when the call has type arguments
    let is_awaited_generic_call = value.kind() == "call_expression"
        && value.child_by_field_name("type_arguments").is_some()
        && value
            .child_by_field_name("function")
            .is_some_and(|callee| callee.kind() == "await_expression");
    (value.kind() == "await_expression" || is_awaited_generic_call) && request_lines.contains(&to_line(value))
}

/// Says whether a page waits for the code of a function.
fn is_page_start(scope: &str, is_component: bool) -> bool {
    match scope {
        // these names mean a start only in a component
        "module" | "setup" | "created" | "mounted" | "asyncData" => is_component,
        "onMounted" | "onMount" | "load" | "useAsyncData" => true,
        _ => false,
    }
}

/// Says whether a request signs in, checks, writes or starts with others at once.
fn should_keep_request_order(request_text: &str) -> bool {
    let request_text = request_text.to_ascii_lowercase();
    let mut request_words = request_text.split(|letter: char| !letter.is_alphanumeric());
    ORDER_SENSITIVE_PATTERNS.iter().any(|part| request_text.contains(part))
        || request_words.any(|word| matches!(word, "auth" | "oauth" | "authenticate" | "authorize"))
}

/// Lists the names that a statement gives to its value. `this.orders` and `orders.value` give the name `orders`.
fn list_assigned_names<'text>(target: Node<'_>, code: &'text str) -> impl Iterator<Item = &'text str> {
    let member_text = (target.kind() == "member_expression").then(|| to_text(target, code));
    let member_words = member_text.into_iter().flat_map(|text| text.split('.'));
    let pattern_names = list_pattern_names(target).into_iter().map(|name| to_text(name, code));
    pattern_names.chain(member_words.filter(|word| !matches!(*word, "this" | "value")))
}

/// Says whether a value uses one of the names.
fn uses_result_name(value: Node<'_>, result_names: &HashSet<&str>, code: &str) -> bool {
    SyntaxWalk::new(value).any(|step| {
        let WalkStep::Enter(node) = step else {
            return false;
        };
        let referenced_name = match node.kind() {
            "identifier" | "shorthand_property_identifier" => Some(node),
            // `this.orders`, but no property of another value
            "member_expression" => {
                let object = node.child_by_field_name("object");
                let property = node.child_by_field_name("property");
                property.filter(|_| object.is_some_and(|object| object.kind() == "this"))
            }
            _ => None,
        };
        referenced_name.is_some_and(|name| result_names.contains(to_text(name, code)))
    })
}
