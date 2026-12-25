//! Give reactive registrations and legacy assignments their original ranges.
use super::nested_walk::NestedWalk;
use crate::read_result::{SourceSymbol, SymbolKind, to_line_number};
use crate::syntax_tree::{to_end_line, to_text};
use tree_sitter::Node;

/// Add symbols for registrations outside ordinary declarations.
pub fn add_reactive_symbols(root: Node<'_>, source_text: &str, symbols: &mut Vec<SourceSymbol>) {
    let mut tree_walk = NestedWalk::new(root);
    while let Some(node) = tree_walk.next_node() {
        // the options that hold a property stand two nodes around it
        let Some((symbol_name, symbol_kind)) = find_registration(node, tree_walk.find_ancestor(2), source_text) else {
            continue;
        };

        // Name an options watcher for its watched property instead of its anonymous handler.
        symbols.push(SourceSymbol {
            name: symbol_name.into(),
            kind: symbol_kind,
            container: None,
            line: to_line_number(node.start_position().row + 1),
            end_line: to_line_number(to_end_line(node)),
            start_line: None,
            exported: false,
        });
    }
    symbols.sort_by_key(|symbol| symbol.line);
}

/// Find the name that a registration or assignment declares.
fn find_registration<'text>(
    node: Node<'_>,
    options: Option<Node<'_>>,
    source_text: &'text str,
) -> Option<(&'text str, SymbolKind)> {
    match node.kind() {
        "call_expression" => {
            let call_name = to_text(node.child_by_field_name("function")?, source_text);
            matches!(
                call_name,
                "watch"
                    | "watchEffect"
                    | "watchPostEffect"
                    | "watchSyncEffect"
                    | "onMounted"
                    | "onMount"
                    | "onBeforeMount"
                    | "onUnmounted"
                    | "onBeforeUnmount"
                    | "onBeforeUpdate"
                    | "onUpdated"
                    | "onActivated"
                    | "onDeactivated"
                    | "onServerPrefetch"
                    | "onErrorCaptured"
                    | "onDestroy"
                    | "beforeUpdate"
                    | "afterUpdate"
                    | "$effect"
                    | "$effect.pre"
            )
            .then_some((call_name, SymbolKind::Function))
        }
        "pair" => {
            let options_key = options?.child_by_field_name("key")?;
            // Name an options watcher after its property.
            let field_name = to_text(node.child_by_field_name("key")?, source_text);
            matches!(to_text(options_key, source_text), "watch" | "computed")
                .then_some((field_name.trim_matches(['\'', '"']), SymbolKind::Method))
        }
        "labeled_statement" if to_text(node.child_by_field_name("label")?, source_text) == "$" => {
            // Read the assigned binding of a reactive statement.
            let left_side = node
                .child_by_field_name("body")?
                .named_child(0)?
                .child_by_field_name("left")?;
            (left_side.kind() == "identifier").then(|| (to_text(left_side, source_text), SymbolKind::Variable))
        }
        _ => None,
    }
}
