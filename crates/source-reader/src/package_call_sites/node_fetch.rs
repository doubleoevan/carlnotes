//! Says which calls to `node-fetch` the platform's own fetch can replace.
//! Says whether a file uses `node-fetch` in a way that the file's calls do not show.

use tree_sitter::Node;

use crate::package_call_sites::imported_calls::{CalledMember, ImportedCall, ScriptSyntax};
use crate::script_syntax::script_imports::{ImportedExport, find_require_clause, has_type_keyword, to_fixed_text};
use crate::syntax_tree::{SyntaxWalk, WalkStep, first_syntax_child, list_syntax_children, to_text};

/// Names the package.
pub const NODE_FETCH: &str = "node-fetch";

/// Names the response methods that both implementations share.
const STANDARD_METHODS: [&str; 5] = ["json", "text", "arrayBuffer", "blob", "formData"];

/// Says whether the platform's fetch can replace a call with one address and a response read in a standard way.
pub fn is_simple_fetch(script_syntax: &ScriptSyntax<'_, '_>, imported_call: &ImportedCall<'_, '_, '_>) -> bool {
    let call_node = imported_call.node;
    let is_default_fetch = imported_call.imported_name.specifier == NODE_FETCH
        && !matches!(&imported_call.imported_name.export, ImportedExport::Named(name) if name != "default")
        && imported_call.member == CalledMember::Itself
        && call_node.kind() == "call_expression";

    // every other condition is about how the call is written
    is_default_fetch
        && has_one_plain_argument(call_node)
        && !is_inside_try(call_node)
        && has_standard_use(script_syntax, call_node)
}

/// Says whether a file uses the package in a way that its calls do not show.
pub fn has_unlisted_fetch_use(script_syntax: &ScriptSyntax<'_, '_>) -> bool {
    if !script_syntax.imports.specifiers.contains(NODE_FETCH) {
        return false;
    }

    // an export, a load or a read outside a call hides a use
    SyntaxWalk::new(script_syntax.root).any(|walk_step| {
        let WalkStep::Enter(node) = walk_step else {
            return false;
        };
        match node.kind() {
            "export_statement" => !has_type_keyword(node) && has_fetch_source(node, script_syntax.source_text),
            "import_statement" => !has_type_keyword(node) && has_require_clause(node, script_syntax.source_text),
            "call_expression" => is_unfollowed_fetch_load(node, script_syntax),
            "identifier" | "shorthand_property_identifier" | "type_identifier" => is_escaping_read(node, script_syntax),
            _ => false,
        }
    })
}

/// Says whether a call has one argument that is a string, a template or a name.
fn has_one_plain_argument(call_node: Node<'_>) -> bool {
    let Some(arguments_node) = call_node.child_by_field_name("arguments") else {
        return false;
    };

    // a comment between the arguments does not count as an argument
    let argument_nodes = list_syntax_children(arguments_node);
    matches!(argument_nodes.as_slice(), [argument_node] if matches!(argument_node.kind(), "string" | "template_string" | "identifier"))
}

/// Says whether a call sits inside a try statement. The statement's handler can read the package's own errors.
fn is_inside_try(call_node: Node<'_>) -> bool {
    std::iter::successors(call_node.parent(), |ancestor_node| ancestor_node.parent())
        .any(|ancestor_node| ancestor_node.kind() == "try_statement")
}

/// Says whether a call's response is dropped or is awaited and read only through standard methods.
fn has_standard_use(script_syntax: &ScriptSyntax<'_, '_>, call_node: Node<'_>) -> bool {
    // find the awaited response past any parentheses and the node that uses the response
    let parent_node = to_outer_expression(call_node).parent();
    let awaited_node = parent_node.filter(|parent_node| parent_node.kind() == "await_expression");
    let response_node = to_outer_expression(awaited_node.unwrap_or(call_node));
    let Some(use_node) = response_node.parent() else {
        return false;
    };

    // a call whose result nothing reads
    if use_node.kind() == "expression_statement" {
        return true;
    }
    if awaited_node.is_none() {
        return false;
    }

    // a response read in place or kept in a name that is only read in standard ways
    let response_name_node = use_node
        .child_by_field_name("name")
        .filter(|name_node| use_node.kind() == "variable_declarator" && name_node.kind() == "identifier");

    // a response read in place
    let Some(response_name_node) = response_name_node else {
        return reads_standard_method(response_node, script_syntax.source_text);
    };

    // a response kept in a constant
    let script_scopes = &script_syntax.scopes;
    script_scopes.to_binding(response_name_node).is_some_and(|binding| {
        script_scopes.is_constant(binding)
            && script_scopes
                .list_reads(binding)
                .iter()
                // one other read is enough to need the package's own response
                .all(|read_node| reads_standard_method(*read_node, script_syntax.source_text))
    })
}

/// Returns an expression with any parentheses around it.
fn to_outer_expression(node: Node<'_>) -> Node<'_> {
    let mut outer_node = node;

    // climb one parent node for each pair of parentheses
    while let Some(parent_node) = outer_node
        .parent()
        .filter(|parent_node| parent_node.kind() == "parenthesized_expression")
    {
        outer_node = parent_node;
    }
    outer_node
}

/// Says whether a response is read by calling a standard method on it.
fn reads_standard_method(response_node: Node<'_>, source_text: &str) -> bool {
    let Some(member_node) = response_node
        .parent()
        .filter(|parent_node| parent_node.kind() == "member_expression")
    else {
        return false;
    };

    // the response is what the method is called on
    let is_response = member_node.child_by_field_name("object") == Some(response_node);
    let is_standard_method = member_node
        .child_by_field_name("property")
        .is_some_and(|property_node| STANDARD_METHODS.contains(&to_text(property_node, source_text)));

    // and the method is called
    let is_called = member_node.parent().is_some_and(|call_node| {
        call_node.kind() == "call_expression" && call_node.child_by_field_name("function") == Some(member_node)
    });
    is_response && is_standard_method && is_called
}

/// Says whether a node's source names the package.
fn has_fetch_source(node: Node<'_>, source_text: &str) -> bool {
    node.child_by_field_name("source")
        .and_then(|source_node| to_fixed_text(source_node, source_text))
        == Some(NODE_FETCH)
}

/// Says whether an import statement loads the package with `import name = require(...)`.
fn has_require_clause(node: Node<'_>, source_text: &str) -> bool {
    find_require_clause(node).is_some_and(|clause_node| has_fetch_source(clause_node, source_text))
}

/// Says whether a call loads the package without binding it to a constant.
fn is_unfollowed_fetch_load(call_node: Node<'_>, script_syntax: &ScriptSyntax<'_, '_>) -> bool {
    let first_argument = call_node.child_by_field_name("arguments").and_then(first_syntax_child);
    let is_fetch_load = first_argument
        .and_then(|argument_node| to_fixed_text(argument_node, script_syntax.source_text))
        == Some(NODE_FETCH);

    // a load is a dynamic import or a `require`
    let Some(function_node) = call_node.child_by_field_name("function").filter(|_| is_fetch_load) else {
        return false;
    };
    if function_node.kind() == "import" {
        return true;
    }

    // any other function only receives the name
    if function_node.kind() != "identifier" || to_text(function_node, script_syntax.source_text) != "require" {
        return false;
    }

    // a template names the module in a way that no binding reads. a local `require` loads something else
    if first_argument.is_some_and(|argument_node| argument_node.kind() == "template_string") {
        return true;
    }
    if script_syntax.scopes.to_binding(function_node).is_some() {
        return false;
    }

    // only `const name = require("node-fetch")` is followed
    let is_constant_name = call_node.parent().is_some_and(|declarator_node| {
        // the call is the value of a declarator with a plain name
        declarator_node.kind() == "variable_declarator"
            && declarator_node
                .child_by_field_name("name")
                .is_some_and(|name_node| name_node.kind() == "identifier")
            // and that keyword is `const`
            && declarator_node
                .parent()
                .and_then(|declaration_node| declaration_node.child(0))
                .is_some_and(|keyword_node| keyword_node.kind() == "const")
    });
    !is_constant_name
}

/// Says whether a read passes the package's fetch on. Another function can give the passed fetch options.
fn is_escaping_read(name_node: Node<'_>, script_syntax: &ScriptSyntax<'_, '_>) -> bool {
    let Some(binding) = script_syntax.scopes.to_binding(name_node) else {
        return false;
    };

    // only reads of the package's own fetch matter
    let is_fetch_read = script_syntax
        .imports
        .to_import(binding)
        .is_some_and(|(_, imported_name)| imported_name.specifier == NODE_FETCH)
        && script_syntax.scopes.list_reads(binding).contains(&name_node);
    if !is_fetch_read {
        return false;
    }

    // a direct call is listed. a constant alias is followed
    let Some(parent_node) = name_node.parent() else {
        return true;
    };
    match parent_node.kind() {
        "call_expression" => parent_node.child_by_field_name("function") != Some(name_node),
        "variable_declarator" => {
            let is_followed_alias = parent_node
                .child_by_field_name("name")
                .and_then(|alias_node| script_syntax.scopes.to_binding(alias_node))
                .is_some_and(|alias| script_syntax.imports.to_import(alias).is_some());
            parent_node.child_by_field_name("value") != Some(name_node) || !is_followed_alias
        }
        _ => true,
    }
}
