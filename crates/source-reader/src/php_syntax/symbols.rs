//! Lists the symbols that a PHP file declares, with their ranges.

use tree_sitter::Node;

use crate::php_syntax::leading_comments::LeadingComments;
use crate::read_result::{SourceSymbol, SymbolKind, to_container_text, to_line_number, to_start_line};
use crate::syntax_tree::{to_end_line, to_line, to_text};

/// Returns the symbol of a class, an interface, a trait, an enum, a function or a method. A declaration with no name
/// has none.
pub(super) fn to_symbol(
    declaration_node: Node<'_>,
    symbol_kind: SymbolKind,
    container_name: Option<&str>,
    leading_comments: &LeadingComments,
    source_text: &str,
) -> Option<SourceSymbol> {
    let mut declaration_line = None;
    let mut is_private_symbol = false;

    // read the words before the name. the declaration's own line follows its attributes
    let mut tree_cursor = declaration_node.walk();
    for child_node in declaration_node.children(&mut tree_cursor) {
        let child_kind = child_node.kind();
        if child_node.is_extra() || child_kind == "attribute_list" {
            continue;
        }
        let child_line = *declaration_line.get_or_insert_with(|| to_line(child_node));

        // list the symbol at its name
        let child_text = to_text(child_node, source_text);
        match child_kind {
            "visibility_modifier" => is_private_symbol = child_text.eq_ignore_ascii_case("private"),
            "name" => {
                return Some(SourceSymbol {
                    name: child_text.into(),
                    kind: symbol_kind,
                    container: to_container_text(container_name),
                    start_line: to_start_line(leading_comments.to_start_line(declaration_node), child_line),
                    line: to_line_number(child_line),
                    end_line: to_line_number(to_end_line(declaration_node)),
                    exported: !is_private_symbol,
                });
            }
            _ => {}
        }
    }
    None
}
