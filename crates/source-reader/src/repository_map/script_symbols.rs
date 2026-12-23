//! Lists the symbols that a TypeScript or JavaScript file declares.
//!
//! Lists every declaration at the top level of the module or of a namespace.
//! Lists only functions, classes, types, the members of classes and the methods of object literals anywhere else.

use std::collections::HashSet;

use tree_sitter::Node;

use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::repository_map::leading_lines::{LeadingLines, to_declaration_line};
use crate::shared_text::SharedText;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_string_value, to_text};

/// Holds what a node's children need to know about their place in the tree.
struct OpenNode<'tree> {
    /// Holds the node's own kind.
    kind: &'tree str,
    /// Names the closest symbol or namespace around the children.
    container: Option<String>,
    /// Says whether the children are declared at the top level of the module or of a namespace.
    is_module_level: bool,
    /// Says whether an export statement wraps the children.
    is_exported: bool,
    /// Follows the comments and decorators among the children.
    leading_lines: LeadingLines,
}

/// Holds a symbol's name and kind before its lines are known.
struct DeclaredSymbol {
    /// Holds the declared name.
    name: String,
    /// Says what the symbol is.
    kind: SymbolKind,
}

/// Lists a file's symbols in source order.
pub fn list_script_symbols(root_node: Node<'_>, source_text: &str) -> Vec<SourceSymbol> {
    let mut symbols: Vec<SourceSymbol> = Vec::new();
    let mut open_nodes: Vec<OpenNode<'_>> = Vec::new();
    let mut exported_names = HashSet::new();

    // a node's parents are the nodes still open
    for walk_step in SyntaxWalk::new(root_node) {
        let WalkStep::Enter(node) = walk_step else {
            open_nodes.pop();
            continue;
        };

        // the root's children are the module's own statements
        let Some(parent_node) = open_nodes.last_mut() else {
            open_nodes.push(OpenNode {
                kind: node.kind(),
                container: None,
                is_module_level: true,
                is_exported: false,
                leading_lines: LeadingLines::default(),
            });
            continue;
        };

        // list the symbols that this node declares, with the comment lines that lead them
        let start_line = parent_node.leading_lines.pass(node);
        let declared_symbols = to_declared_symbols(node, source_text, parent_node);
        let line = to_declaration_line(node);
        for DeclaredSymbol { name, kind } in &declared_symbols {
            symbols.push(SourceSymbol {
                name: name.as_str().into(),
                kind: *kind,
                container: parent_node.container.as_deref().map(SharedText::from),
                start_line: to_start_line(start_line, line),
                line: to_line_number(line),
                end_line: to_line_number(to_end_line(node)),
                exported: parent_node.is_exported,
            });
        }
        if node.kind() == "export_statement" {
            exported_names.extend(list_exported_names(node, source_text));
        }

        // name the closest symbol or namespace around this node's children
        let container = to_container_name(node, source_text)
            .or_else(|| {
                declared_symbols
                    .into_iter()
                    .next()
                    .map(|declared_symbol| declared_symbol.name)
            })
            .or_else(|| parent_node.container.clone());

        // open the node. a wrapper's leading lines belong to the declaration inside the wrapper
        let mut open_node = to_open_node(node.kind(), parent_node, container);
        if is_wrapper(node.kind()) {
            open_node.leading_lines = LeadingLines::inside_wrapper(node, start_line);
        }
        open_nodes.push(open_node);
    }

    // mark the exported symbols. a list such as `export { listOrders }` exports names declared anywhere in the module
    for symbol in &mut symbols {
        symbol.exported |= symbol.container.is_none() && exported_names.contains(&*symbol.name);
    }
    symbols
}

/// Works out the place of a node's children from the place of the node.
fn to_open_node<'tree>(kind: &'tree str, parent_node: &OpenNode<'_>, container: Option<String>) -> OpenNode<'tree> {
    let is_namespace = matches!(kind, "internal_module" | "module");
    let is_namespace_body =
        kind == "statement_block" && matches!(parent_node.kind, "internal_module" | "module" | "ambient_declaration");
    OpenNode {
        kind,
        container,
        is_module_level: parent_node.is_module_level && (is_wrapper(kind) || is_namespace || is_namespace_body),
        is_exported: kind == "export_statement" || (parent_node.is_exported && is_wrapper(kind)),
        leading_lines: LeadingLines::default(),
    }
}

/// Says whether a node only wraps a declaration.
fn is_wrapper(kind: &str) -> bool {
    matches!(
        kind,
        "export_statement"
            | "lexical_declaration"
            | "variable_declaration"
            | "ambient_declaration"
            | "expression_statement"
    )
}

/// Lists the symbols that one node itself declares.
fn to_declared_symbols(node: Node<'_>, source_text: &str, parent_node: &OpenNode<'_>) -> Vec<DeclaredSymbol> {
    let symbol_kind = match node.kind() {
        "function_declaration" | "generator_function_declaration" | "function_signature" => SymbolKind::Function,
        "class_declaration" | "abstract_class_declaration" => SymbolKind::Class,
        "interface_declaration" => SymbolKind::Interface,
        "type_alias_declaration" => SymbolKind::Type,
        "enum_declaration" => SymbolKind::Enum,
        "method_definition" | "abstract_method_signature" => SymbolKind::Method,
        "method_signature" if parent_node.kind == "class_body" => SymbolKind::Method,
        "public_field_definition" | "field_definition" if is_function_value(node) => SymbolKind::Method,
        "public_field_definition" | "field_definition" => SymbolKind::Variable,
        "variable_declarator" if is_function_value(node) => SymbolKind::Function,
        "variable_declarator" if is_class_value(node) => SymbolKind::Class,
        "variable_declarator" if parent_node.is_module_level => SymbolKind::Variable,
        _ => return Vec::new(),
    };

    // a destructured declaration has one symbol for each name
    let Some(name_node) = node
        .child_by_field_name("name")
        .or_else(|| node.child_by_field_name("property"))
    else {
        return Vec::new();
    };

    // write a quoted name without its quotes
    list_pattern_names(name_node)
        .into_iter()
        .map(|pattern_node| DeclaredSymbol {
            name: to_string_value(pattern_node, source_text)
                .unwrap_or_else(|| to_text(pattern_node, source_text))
                .to_owned(),
            kind: symbol_kind,
        })
        .collect()
}

/// Says whether a declaration's value is a function.
fn is_function_value(node: Node<'_>) -> bool {
    node.child_by_field_name("value").is_some_and(|value_node| {
        matches!(
            value_node.kind(),
            "arrow_function" | "function_expression" | "generator_function"
        )
    })
}

/// Says whether a declaration's value is a class.
fn is_class_value(node: Node<'_>) -> bool {
    node.child_by_field_name("value")
        .is_some_and(|value_node| value_node.kind() == "class")
}

/// Names the namespace, class expression or declarator that holds the symbols declared inside.
fn to_container_name(node: Node<'_>, source_text: &str) -> Option<String> {
    let name_node = match node.kind() {
        "internal_module" | "module" | "variable_declarator" | "class" => node.child_by_field_name("name")?,
        _ => return None,
    };
    let name = to_string_value(name_node, source_text).unwrap_or_else(|| to_text(name_node, source_text));
    (!matches!(name_node.kind(), "object_pattern" | "array_pattern")).then(|| name.to_owned())
}

/// Lists the local names that an export list or a default export makes public.
fn list_exported_names(export_node: Node<'_>, source_text: &str) -> Vec<String> {
    // find the export list. a list with a source exports another file's names
    if export_node.child_by_field_name("source").is_some() {
        return Vec::new();
    }
    let mut cursor = export_node.walk();
    let export_clause = export_node
        .named_children(&mut cursor)
        .find(|child_node| child_node.kind() == "export_clause");

    // list the local names of the export list. a renamed export exports its local name
    let mut specifier_cursor = export_node.walk();
    let mut exported_names: Vec<String> = export_clause
        .into_iter()
        .flat_map(|clause_node| clause_node.named_children(&mut specifier_cursor).collect::<Vec<_>>())
        .filter_map(|specifier_node| specifier_node.child_by_field_name("name"))
        .map(|name_node| to_text(name_node, source_text).to_owned())
        .collect();

    // add the local name that a default export makes public
    let default_value = export_node
        .child_by_field_name("value")
        .filter(|value_node| value_node.kind() == "identifier");
    exported_names.extend(default_value.map(|value_node| to_text(value_node, source_text).to_owned()));
    exported_names
}

/// Lists the nodes that name a variable in a declaration's pattern.
pub fn list_pattern_names(pattern_node: Node<'_>) -> Vec<Node<'_>> {
    let mut name_nodes = Vec::new();
    let mut pending_pattern_nodes = vec![pattern_node];
    while let Some(node) = pending_pattern_nodes.pop() {
        match node.kind() {
            // leave out a default value and a computed or renamed key
            "assignment_pattern" | "object_assignment_pattern" => {
                pending_pattern_nodes.extend(node.child_by_field_name("left"));
            }
            "pair_pattern" => pending_pattern_nodes.extend(node.child_by_field_name("value")),
            "object_pattern" | "array_pattern" | "rest_pattern" => {
                let mut cursor = node.walk();
                let mut child_nodes: Vec<_> = node.named_children(&mut cursor).collect();
                child_nodes.reverse();
                pending_pattern_nodes.extend(child_nodes);
            }
            // every leaf that can be a name
            "identifier"
            | "type_identifier"
            | "property_identifier"
            | "private_property_identifier"
            | "shorthand_property_identifier_pattern"
            | "string"
            | "number" => name_nodes.push(node),
            _ => {}
        }
    }
    name_nodes
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Lists a TypeScript file's symbols.
    fn read_symbols(source_text: &str) -> Vec<SourceSymbol> {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Tsx, PARSE_TIME_LIMIT).unwrap();
        list_script_symbols(to_tree(&syntax_root).root_node(), source_text)
    }

    /// Writes a symbol on one line with its kind, its container and name, its lines and whether the symbol is exported.
    fn to_summary(symbol: &SourceSymbol) -> String {
        let container = symbol
            .container
            .as_ref()
            .map_or(String::new(), |name| format!("{name}."));

        // write the parts that a symbol can lack
        let start_line = symbol.start_line.map_or(String::new(), |line| format!("{line}<"));
        let exported_marker = if symbol.exported {
            " exported"
        } else {
            ""
        };
        format!(
            "{:?} {container}{} {start_line}{}-{}{exported_marker}",
            symbol.kind, symbol.name, symbol.line, symbol.end_line
        )
    }

    /// Checks a file's symbols against their summaries.
    fn assert_symbols(source_text: &str, expected_summaries: &[&str]) {
        assert_eq!(
            read_symbols(source_text).iter().map(to_summary).collect::<Vec<_>>(),
            expected_summaries
        );
    }

    #[test]
    fn lists_each_kind() {
        assert_symbols(
            "export function load() {}\nfunction* pages() {}\nexport class Store {}\nabstract class Base {}\n\
             export interface Order { id: string }\ntype OrderId = string\nexport enum State { Open }\n\
             const limit = 5\nexport const list = async () => {}\nlet first = 1, second = 2\ndeclare function open(): void",
            &[
                "Function load 1-1 exported",
                "Function pages 2-2",
                "Class Store 3-3 exported",
                "Class Base 4-4",
                "Interface Order 5-5 exported",
                "Type OrderId 6-6",
                "Enum State 7-7 exported",
                "Variable limit 8-8",
                "Function list 9-9 exported",
                "Variable first 10-10",
                "Variable second 10-10",
                "Function open 11-11",
            ],
        );
    }

    #[test]
    fn starts_a_decorated_method_at_its_doc_comment() {
        assert_symbols(
            "/** Serves orders. */\n@Injectable()\nexport class OrderService {\n  limit = 5\n\n  // a note\n\n  /**\n   \
             * Lists orders.\n   */\n  @Get()\n  async listOrders() {\n    return []\n  }\n  #reset = () => {}\n}",
            &[
                "Class OrderService 1<3-16 exported",
                "Variable OrderService.limit 4-4",
                "Method OrderService.listOrders 8<12-14",
                "Method OrderService.#reset 15-15",
            ],
        );
    }

    #[test]
    fn leaves_out_local_values_and_keeps_local_functions() {
        assert_symbols(
            "export const orders = {\n  async list() {\n    const rows = []\n    const toRow = () => rows\n    function \
             inner() {}\n  },\n}\nif (orders) { const hidden = 1 }",
            &[
                "Variable orders 1-7 exported",
                "Method orders.list 2-6",
                "Function list.toRow 4-4",
                "Function list.inner 5-5",
            ],
        );
    }

    #[test]
    fn reads_export_lists_patterns_and_namespaces() {
        assert_symbols(
            "const { GET, POST: post, ...rest } = handlers\nfunction run() {}\nexport { GET, run as start }\nexport default \
             post\nnamespace Orders {\n  export const limit = 5\n}\nexport { other } from './other'\nconst other = 1",
            &[
                "Variable GET 1-1 exported",
                "Variable post 1-1 exported",
                "Variable rest 1-1",
                "Function run 2-2 exported",
                "Variable Orders.limit 6-6 exported",
                "Variable other 9-9",
            ],
        );
    }

    #[test]
    fn ignores_a_comment_after_other_code() {
        assert_symbols(
            "const first = 1 // about the first\nconst second = 2\n// about the third\nconst third = 3",
            &["Variable first 1-1", "Variable second 2-2", "Variable third 3<4-4"],
        );
    }
}
