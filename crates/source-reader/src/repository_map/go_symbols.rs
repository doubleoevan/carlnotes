//! Lists the symbols that a Go file declares at its package's level, with their ranges.

use tree_sitter::Node;

use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::repository_map::leading_lines::LeadingLines;
use crate::shared_text::SharedText;
use crate::syntax_tree::{first_syntax_child, to_end_line, to_line, to_text};

/// Lists a file's symbols in source order.
pub fn list_go_symbols(root_node: Node<'_>, source_text: &str) -> Vec<SourceSymbol> {
    let mut symbols = Vec::new();
    let mut leading_lines = LeadingLines::default();
    let mut cursor = root_node.walk();
    for node in root_node.children(&mut cursor) {
        let start_line = leading_lines.pass(node);
        match node.kind() {
            "function_declaration" | "method_declaration" => {
                symbols.extend(to_function_symbol(node, source_text, start_line));
            }
            "type_declaration" | "const_declaration" | "var_declaration" => {
                add_group_symbols(node, source_text, start_line, &mut symbols);
            }
            _ => {}
        }
    }
    symbols
}

/// Says whether other packages can use a name.
pub fn is_exported_name(name: &str) -> bool {
    name.chars().next().is_some_and(char::is_uppercase)
}

/// Reads a function, or a method with its receiver's type as its container.
fn to_function_symbol(node: Node<'_>, source_text: &str, start_line: usize) -> Option<SourceSymbol> {
    let function_name = to_text(node.child_by_field_name("name")?, source_text);
    let container = node
        .child_by_field_name("receiver")
        .and_then(|receiver_node| to_receiver_type(receiver_node, source_text));

    // tell a method from a function. only a method has a receiver
    let symbol_kind = if node.kind() == "method_declaration" {
        SymbolKind::Method
    } else {
        SymbolKind::Function
    };
    Some(to_symbol(node, start_line, function_name, symbol_kind, container))
}

/// Names the type that a method belongs to, without its pointer and its type parameters.
fn to_receiver_type(receiver_node: Node<'_>, source_text: &str) -> Option<String> {
    let mut type_node = first_syntax_child(receiver_node)?.child_by_field_name("type")?;

    // unwrap the pointer, the parentheses and the type parameters around the type's name
    while matches!(type_node.kind(), "pointer_type" | "parenthesized_type" | "generic_type") {
        type_node = first_syntax_child(type_node)?;
    }
    Some(to_text(type_node, source_text).to_owned())
}

/// Adds the symbols of a declaration. A declaration can hold several symbols in parentheses.
fn add_group_symbols(group_node: Node<'_>, source_text: &str, start_line: usize, symbols: &mut Vec<SourceSymbol>) {
    // give the comment above a declaration to its first symbol unless the symbols are in parentheses
    let mut leading_lines = LeadingLines::inside_wrapper(group_node, start_line);
    let mut cursor = group_node.walk();
    for node in group_node.children(&mut cursor) {
        let start_line = leading_lines.pass(node);
        let symbol_kind = match node.kind() {
            "type_spec" => to_type_kind(node),
            "type_alias" => SymbolKind::Type,
            "const_spec" | "var_spec" => SymbolKind::Variable,
            "var_spec_list" => {
                add_group_symbols(node, source_text, start_line, symbols);
                continue;
            }
            _ => continue,
        };

        // list every name of the line. one line can declare several names
        let mut name_cursor = node.walk();
        let declared_names = node
            .children_by_field_name("name", &mut name_cursor)
            .filter(Node::is_named)
            .map(|name_node| to_text(name_node, source_text))
            .filter(|name| *name != "_");

        // give each name the lines of its declaration
        symbols.extend(declared_names.map(|name| to_symbol(node, start_line, name, symbol_kind, None)));
    }
}

/// Says what a declared type is.
fn to_type_kind(type_node: Node<'_>) -> SymbolKind {
    match type_node.child_by_field_name("type").map(|node| node.kind()) {
        Some("struct_type") => SymbolKind::Struct,
        Some("interface_type") => SymbolKind::Interface,
        _ => SymbolKind::Type,
    }
}

/// Builds the symbol that a node declares.
fn to_symbol(
    node: Node<'_>,
    start_line: usize,
    name: &str,
    kind: SymbolKind,
    container: Option<String>,
) -> SourceSymbol {
    let line = to_line(node);
    SourceSymbol {
        name: name.into(),
        kind,
        container: container.as_deref().map(SharedText::from),
        start_line: to_start_line(start_line, line),
        line: to_line_number(line),
        end_line: to_line_number(to_end_line(node)),
        exported: is_exported_name(name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Writes each symbol of a file as its kind, its name and its lines.
    fn to_symbol_lines(source_text: &str) -> Vec<String> {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();
        list_go_symbols(to_tree(&syntax_root).root_node(), source_text)
            .into_iter()
            .map(|symbol| {
                let container = symbol
                    .container
                    .map_or(String::new(), |container| format!("{container}."));

                // mark the names that other packages can use
                let exported_marker = if symbol.exported {
                    " exported"
                } else {
                    ""
                };
                format!(
                    "{:?} {container}{} {}-{}{exported_marker}",
                    symbol.kind,
                    symbol.name,
                    symbol.start_line.map_or(symbol.line, u32::from),
                    symbol.end_line
                )
            })
            .collect()
    }

    #[test]
    fn lists_functions() {
        let source_text = "package store\n\n// Open connects.\n//\n// It retries.\nfunc Open[Row any](name string) {\n\
                           \tclose := func() {}\n\tclose()\n}\n\n// apart\n\nfunc init() {}\n";
        assert_eq!(
            to_symbol_lines(source_text),
            ["Function Open 3-9 exported", "Function init 13-13"]
        );
    }

    #[test]
    fn lists_methods_with_their_receiver() {
        let source_text = "package store\n// Find reads one.\nfunc (store *Store) Find() {\n}\nfunc (Store) close() {}\n\
                           func (cache *Cache[Key, Value]) Get() {}\n";
        assert_eq!(
            to_symbol_lines(source_text),
            [
                "Method Store.Find 2-4 exported",
                "Method Store.close 5-5",
                "Method Cache.Get 6-6 exported"
            ]
        );
    }

    #[test]
    fn lists_types() {
        let source_text = "package store\n// Store holds a pool.\ntype Store struct {\n\tpool int\n}\ntype Finder interface{ Find() }\n\
                           type (\n\t// Key is a name.\n\tKey string\n\talias = int\n)\n";
        assert_eq!(
            to_symbol_lines(source_text),
            [
                "Struct Store 2-5 exported",
                "Interface Finder 6-6 exported",
                "Type Key 8-9 exported",
                "Type alias 10-10"
            ]
        );
    }

    #[test]
    fn lists_constants_and_variables() {
        let source_text = "package store\n// Limit is the most rows.\nconst Limit = 5\n// the retries\nconst (\n\tfirst = iota // zero\n\
                           \tsecond\n)\nvar (\n\t// ErrMissing says so.\n\tErrMissing, errOther = open()\n\t_ Finder = nil\n)\n";
        assert_eq!(
            to_symbol_lines(source_text),
            [
                "Variable Limit 2-3 exported",
                "Variable first 6-6",
                "Variable second 7-7",
                "Variable ErrMissing 10-11 exported",
                "Variable errOther 10-11"
            ]
        );
    }
}
