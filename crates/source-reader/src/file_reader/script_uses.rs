//! Bind local value uses and top-level receivers during the existing script parse.

use std::collections::{BTreeSet, HashMap};

use tree_sitter::Node;

use crate::package_call_sites::imported_calls::ScriptSyntax;
use crate::read_result::ScriptUses;
use crate::script_syntax::script_scopes::is_function_kind;
use crate::syntax_tree::{SyntaxWalk, WalkStep, first_syntax_child, to_end_line, to_line, to_text};

/// Keep runtime references separate from type-only imports and the discovery map.
pub(super) fn script_uses(
    script: &ScriptSyntax<'_, '_>,
    imported_files: &HashMap<String, String>,
) -> Option<Box<ScriptUses>> {
    let mut helpers = BTreeSet::new();
    let mut handled = BTreeSet::new();
    let mut receivers = Vec::new();
    let mut ancestors = Vec::new();
    // Follow aliases through the same lexical scope table as package calls.
    for step in SyntaxWalk::new(script.root) {
        let WalkStep::Enter(node) = step else {
            ancestors.pop();
            continue;
        };
        // Carry the nearest applicable handler through one walk.
        let context = UseContext::enter(node, ancestors.last());
        if let Some(path) = local_value(&context, script, imported_files) {
            helpers.insert(path.clone());
            // Include the caller where it handles a helper's failure.
            if context.caught && context.invoked {
                handled.insert(path.clone());
            }
        }
        // Capture the actual statement extent even when its registration spans several lines.
        if ancestors.last().is_some_and(|parent| parent.node.kind() == "program")
            && let Some(receiver) = top_level_receiver(node)
        {
            receivers.push((
                to_text(receiver, script.source_text).to_owned(),
                to_line(node),
                to_end_line(node),
            ));
        }
        ancestors.push(context);
    }
    // Omit unused evidence from ordinary files.
    if helpers.is_empty() && receivers.is_empty() {
        return None;
    }
    Some(Box::new(ScriptUses {
        helpers: helpers.into_iter().collect(),
        handled: handled.into_iter().collect(),
        receivers,
    }))
}

/// Keep the handler and invocation context of a node until its children have been read.
struct UseContext<'tree> {
    /// Hold the syntax node for field checks on its immediate children.
    node: Node<'tree>,
    /// Track whether a synchronous failure here reaches a catch in the same function.
    caught: bool,
    /// Track an immediate invocation through a method receiver or constructor.
    invoked: bool,
    /// Include a callback or value reference even when its caller controls invocation.
    used: bool,
}

impl<'tree> UseContext<'tree> {
    /// Derive this node's call and handler state from its parent in constant space.
    fn enter(node: Node<'tree>, parent: Option<&Self>) -> Self {
        let Some(outer) = parent else {
            return Self {
                node,
                caught: false,
                invoked: false,
                used: false,
            };
        };
        // Reset the handler at every function boundary and inherit it through a nested finally.
        let container = outer.node;
        let caught = !is_function_kind(node.kind())
            && (outer.caught
                || (container.kind() == "try_statement"
                    && container.child_by_field_name("body") == Some(node)
                    && container.child_by_field_name("handler").is_some()));
        // Distinguish invoking a method from passing its receiver or callback to another function.
        let (used, invoked) = match container.kind() {
            "arguments" => (true, false),
            "call_expression" if container.child_by_field_name("function") == Some(node) => (true, true),
            "new_expression" if container.child_by_field_name("constructor") == Some(node) => (true, true),
            "member_expression" | "subscript_expression" if container.child_by_field_name("object") == Some(node) => {
                (true, outer.invoked)
            }
            _ => (false, false),
        };
        Self {
            node,
            caught,
            invoked,
            used,
        }
    }
}

/// Select local names used as callees, callbacks, constructors or receivers.
fn local_value<'a>(
    context: &UseContext<'_>,
    script: &ScriptSyntax<'_, '_>,
    imported_files: &'a HashMap<String, String>,
) -> Option<&'a String> {
    if !context.used || context.node.kind() != "identifier" {
        return None;
    }
    // Reject a local shadow or mutable alias.
    let binding = script.scopes.to_binding(context.node)?;
    if !script.scopes.is_constant(binding) {
        return None;
    }
    let (_, import) = script.imports.to_import(binding)?;
    imported_files.get(&import.specifier)
}

/// Require a direct method call at module scope.
fn top_level_receiver(statement: Node<'_>) -> Option<Node<'_>> {
    if statement.kind() != "expression_statement" {
        return None;
    }
    // Bind the method receiver to this exact statement.
    let call = first_syntax_child(statement)?;
    let member = call.child_by_field_name("function")?;
    let receiver = member.child_by_field_name("object")?;
    (call.kind() == "call_expression" && member.kind() == "member_expression" && receiver.kind() == "identifier")
        .then_some(receiver)
}
