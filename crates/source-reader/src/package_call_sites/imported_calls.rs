//! Lists the calls that a TypeScript or JavaScript file makes to its imports.
//!
//! A call counts only if its name refers to an import that nothing reassigns. A name declared again in an inner scope
//! is another name.

use std::collections::HashMap;

use tree_sitter::Node;

use crate::script_syntax::script_imports::{ImportedName, ScriptImports};
use crate::script_syntax::script_scopes::ScriptScopes;
use crate::syntax_tree::{SyntaxWalk, WalkStep, first_syntax_child, to_line, to_text, unwrap_parentheses};

/// Holds a parsed file with its names resolved.
pub struct ScriptSyntax<'tree, 'text> {
    /// Holds the file's repository path.
    pub path: &'text str,
    /// Holds the file's text.
    pub source_text: &'text str,
    /// Holds the tree's root.
    pub root: Node<'tree>,
    /// Holds each name's declaration.
    pub scopes: ScriptScopes<'tree>,
    /// Holds what each import binds.
    pub imports: ScriptImports,
}

impl<'tree, 'text> ScriptSyntax<'tree, 'text> {
    /// Resolves a parsed file's names and imports.
    pub fn read(path: &'text str, source_text: &'text str, root_node: Node<'tree>) -> Self {
        let scopes = ScriptScopes::read(root_node, source_text, path.ends_with(".svelte"));
        let imports = ScriptImports::read(root_node, source_text, &scopes);
        Self {
            path,
            source_text,
            root: root_node,
            scopes,
            imports,
        }
    }
}

/// Holds one call to an import.
#[derive(Debug)]
pub struct ImportedCall<'syntax, 'tree, 'text> {
    /// Holds the call's node.
    pub node: Node<'tree>,
    /// Says what the called name stands for.
    pub imported_name: &'syntax ImportedName,
    /// Holds the node of the name that the call goes through.
    pub symbol_node: Node<'tree>,
    /// Holds the local name that the call goes through.
    pub symbol_name: &'text str,
    /// Holds the line of the name that the call goes through.
    pub line: usize,
    /// Says which member of the name is called.
    pub member: CalledMember<'text>,
}

/// Says which member of a name a call goes to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CalledMember<'text> {
    /// Calls the name itself.
    Itself,
    /// Calls a member by a fixed name.
    Named(&'text str),
    /// Calls a member that the file picks at run time or assigns a value to. The member's api is unknown.
    Unknown,
}

/// Lists a file's calls to its imports in source order and counts the calls on each line.
pub fn list_imported_calls<'syntax, 'tree, 'text>(
    script_syntax: &'syntax ScriptSyntax<'tree, 'text>,
) -> (Vec<ImportedCall<'syntax, 'tree, 'text>>, HashMap<usize, usize>) {
    let mut imported_calls = Vec::new();
    let mut call_counts: HashMap<usize, usize> = HashMap::new();

    // find each call or constructor
    for walk_step in SyntaxWalk::new(script_syntax.root) {
        let WalkStep::Enter(node) = walk_step else {
            continue;
        };
        let Some(callee_node) = to_callee(node) else {
            continue;
        };

        // count the calls that start on each line
        let called_name = to_called_name(callee_node, script_syntax.source_text);
        let call_line = called_name.map_or_else(|| to_line(node), |(symbol_node, _)| to_line(symbol_node));
        *call_counts.entry(call_line).or_default() += 1;

        // skip a call whose name is not written out
        let Some((symbol_node, member)) = called_name else {
            continue;
        };

        // keep a call whose name is an import that nothing reassigns
        let resolved_import = script_syntax
            .scopes
            .to_binding(symbol_node)
            .filter(|binding| script_syntax.scopes.is_constant(*binding))
            .and_then(|binding| script_syntax.imports.to_import(binding));
        let Some((import_id, imported_name)) = resolved_import else {
            continue;
        };

        // a member that the file wrote to is no longer the package's
        let is_member_replaced = matches!(
            member,
            CalledMember::Named(member_name) if script_syntax.imports.is_replaced_member(import_id, member_name)
        );
        imported_calls.push(ImportedCall {
            node,
            imported_name,
            symbol_node,
            symbol_name: to_text(symbol_node, script_syntax.source_text),
            line: call_line,
            member: if is_member_replaced {
                CalledMember::Unknown
            } else {
                member
            },
        });
    }
    (imported_calls, call_counts)
}

/// Returns what a call or a constructor calls.
fn to_callee(node: Node<'_>) -> Option<Node<'_>> {
    match node.kind() {
        // a tagged template has a template where a call has arguments. a dynamic import is not a call
        "call_expression" => node
            .child_by_field_name("function")
            .filter(|function_node| function_node.kind() != "import" && has_arguments(node))
            .map(unwrap_operators),
        "new_expression" => node.child_by_field_name("constructor"),
        _ => None,
    }
}

/// Returns the function under the operators that the grammar puts inside a call with type arguments.
fn unwrap_operators(function_node: Node<'_>) -> Node<'_> {
    // `await read<Order>(id)` parses as a call of `await read`. a real call of an operator's result has parentheses
    let mut called_node = function_node;
    loop {
        let operand_node = match called_node.kind() {
            "await_expression" => first_syntax_child(called_node),
            "unary_expression" => called_node.child_by_field_name("argument"),
            "binary_expression" => called_node.child_by_field_name("right"),
            _ => None,
        };
        let Some(operand_node) = operand_node else {
            return called_node;
        };
        called_node = operand_node;
    }
}

/// Says whether a call has an argument list.
pub fn has_arguments(call_node: Node<'_>) -> bool {
    call_node
        .child_by_field_name("arguments")
        .is_some_and(|arguments_node| arguments_node.kind() == "arguments")
}

/// Returns the name that a call goes through and the member that it calls, if the name is written out.
fn to_called_name<'tree, 'text>(
    callee_node: Node<'tree>,
    source_text: &'text str,
) -> Option<(Node<'tree>, CalledMember<'text>)> {
    let callee_node = unwrap_parentheses(callee_node);
    let (symbol_node, member) = match callee_node.kind() {
        "identifier" => (callee_node, CalledMember::Itself),
        "member_expression" => {
            let property_node = callee_node.child_by_field_name("property")?;
            if property_node.kind() != "property_identifier" {
                return None;
            }
            (
                callee_node.child_by_field_name("object")?,
                CalledMember::Named(to_text(property_node, source_text)),
            )
        }
        "subscript_expression" => (callee_node.child_by_field_name("object")?, CalledMember::Unknown),
        _ => return None,
    };
    let symbol_node = unwrap_parentheses(symbol_node);
    (symbol_node.kind() == "identifier").then_some((symbol_node, member))
}
