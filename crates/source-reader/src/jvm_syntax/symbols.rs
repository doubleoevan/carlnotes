//! Lists the symbols that a Java or Kotlin file declares, with their ranges.

use tree_sitter::Node;

use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::repository_map::leading_lines::LeadingLines;
use crate::shared_text::SharedText;
use crate::syntax_tree::{to_end_line, to_line, to_text};

/// Holds a file's top level or the members of one type until the walk lists their symbols.
struct WaitingBody<'tree> {
    /// Holds the node whose children are the declarations.
    body_node: Node<'tree>,
    /// Names the type that the declarations belong to.
    container_name: Option<String>,
    /// Marks declarations that no other file can use.
    is_private: bool,
}

/// Lists a file's symbols in line order. The walk keeps its own list of bodies, so nested types cost no stack.
pub fn list_jvm_symbols(root_node: Node<'_>, source_text: &str) -> Vec<SourceSymbol> {
    // start with the file's top level
    let mut source_symbols = Vec::new();
    let mut waiting_bodies = vec![WaitingBody {
        body_node: root_node,
        container_name: None,
        is_private: false,
    }];

    // list each body's declarations and wait for the bodies of the types among them
    while let Some(waiting_body) = waiting_bodies.pop() {
        let mut leading_lines = LeadingLines::default();
        let mut cursor = waiting_body.body_node.walk();
        for child_node in waiting_body.body_node.children(&mut cursor) {
            let start_line = leading_lines.pass(child_node);
            add_declaration(
                child_node,
                start_line,
                &waiting_body,
                source_text,
                &mut source_symbols,
                &mut waiting_bodies,
            );
        }
    }

    // put the symbols of every body in line order
    source_symbols.sort_by_key(|source_symbol| source_symbol.line);
    source_symbols
}

/// Adds the symbol of one declaration and waits for its members.
fn add_declaration<'tree>(
    declaration_node: Node<'tree>,
    start_line: usize,
    waiting_body: &WaitingBody<'tree>,
    source_text: &str,
    source_symbols: &mut Vec<SourceSymbol>,
    waiting_bodies: &mut Vec<WaitingBody<'tree>>,
) {
    // read a Java enum's members after its constants
    if declaration_node.kind() == "enum_body_declarations" {
        waiting_bodies.push(WaitingBody {
            body_node: declaration_node,
            container_name: waiting_body.container_name.clone(),
            is_private: waiting_body.is_private,
        });
        return;
    }

    // pass over a node that declares no symbol or has no name
    let container_name = waiting_body.container_name.as_deref();
    let Some(symbol_kind) = to_symbol_kind(declaration_node, source_text, container_name) else {
        return;
    };
    let Some(declared_name) = to_declared_name(declaration_node, source_text, container_name) else {
        return;
    };

    // count a member of a private type as private
    let is_private = waiting_body.is_private || has_modifier(declaration_node, source_text, "private");
    let line = to_declaration_line(declaration_node);
    source_symbols.push(SourceSymbol {
        name: declared_name.as_str().into(),
        kind: symbol_kind,
        container: container_name.map(SharedText::from),
        start_line: to_start_line(start_line, line),
        line: to_line_number(line),
        end_line: to_line_number(to_end_line(declaration_node)),
        exported: !is_private,
    });

    // wait for a type's members
    let is_type = matches!(
        symbol_kind,
        SymbolKind::Class | SymbolKind::Interface | SymbolKind::Enum
    );
    let type_body = is_type.then(|| to_type_body(declaration_node)).flatten();
    let Some(type_body) = type_body else {
        return;
    };

    // a companion's members name the class around the companion
    let container_name = if declaration_node.kind() == "companion_object" {
        waiting_body.container_name.clone()
    } else {
        Some(declared_name)
    };
    waiting_bodies.push(WaitingBody {
        body_node: type_body,
        container_name,
        is_private,
    });
}

/// Says what a declaration is, or nothing for a node that declares no symbol. A Kotlin function in a type is a
/// method, and a Kotlin property in a type is no symbol.
fn to_symbol_kind(declaration_node: Node<'_>, source_text: &str, container_name: Option<&str>) -> Option<SymbolKind> {
    let symbol_kind = match declaration_node.kind() {
        // tell a Kotlin interface and enum class from a class. Java gives each its own node
        "class_declaration" if first_child_of_kind(declaration_node, "interface").is_some() => SymbolKind::Interface,
        "class_declaration"
            if first_child_of_kind(declaration_node, "enum_class_body").is_some()
                || has_modifier(declaration_node, source_text, "enum") =>
        {
            SymbolKind::Enum
        }
        "class_declaration" | "record_declaration" | "object_declaration" | "companion_object" => SymbolKind::Class,
        "interface_declaration" | "annotation_type_declaration" => SymbolKind::Interface,
        "enum_declaration" => SymbolKind::Enum,
        "method_declaration"
        | "constructor_declaration"
        | "compact_constructor_declaration"
        | "secondary_constructor" => SymbolKind::Method,
        "function_declaration" if container_name.is_some() => SymbolKind::Method,
        "function_declaration" => SymbolKind::Function,
        "type_alias" => SymbolKind::Type,
        "property_declaration" if container_name.is_none() => SymbolKind::Variable,
        _ => return None,
    };
    Some(symbol_kind)
}

/// Reads the name that a declaration declares.
pub fn to_declared_name(declaration_node: Node<'_>, source_text: &str, container_name: Option<&str>) -> Option<String> {
    // read the name field that every Java declaration has
    if let Some(name_node) = declaration_node.child_by_field_name("name") {
        return Some(to_text(name_node, source_text).to_owned());
    }
    let name_node = match declaration_node.kind() {
        // name a Kotlin constructor after its class and a companion with no name by its default
        "secondary_constructor" => return container_name.map(str::to_owned),
        "companion_object" => {
            let companion_name = first_child_of_kind(declaration_node, "type_identifier")
                .map_or("Companion", |name_node| to_text(name_node, source_text));
            return Some(companion_name.to_owned());
        }
        "function_declaration" => first_child_of_kind(declaration_node, "simple_identifier"),
        "property_declaration" => first_child_of_kind(declaration_node, "variable_declaration")
            .and_then(|variable_node| first_child_of_kind(variable_node, "simple_identifier")),
        _ => first_child_of_kind(declaration_node, "type_identifier"),
    };
    name_node.map(|name_node| to_text(name_node, source_text).to_owned())
}

/// Returns the node that holds a type's members.
pub fn to_type_body(declaration_node: Node<'_>) -> Option<Node<'_>> {
    declaration_node
        .child_by_field_name("body")
        .or_else(|| first_child_of_kind(declaration_node, "class_body"))
        .or_else(|| first_child_of_kind(declaration_node, "enum_class_body"))
}

/// Says whether a declaration has a modifier, such as `private`.
pub fn has_modifier(declaration_node: Node<'_>, source_text: &str, modifier_text: &str) -> bool {
    let Some(modifiers_node) = first_child_of_kind(declaration_node, "modifiers") else {
        return false;
    };

    // compare the text of each modifier
    let mut cursor = modifiers_node.walk();
    modifiers_node
        .children(&mut cursor)
        .any(|modifier_node| to_text(modifier_node, source_text) == modifier_text)
}

/// Returns the line that a declaration itself starts on, after its annotations.
fn to_declaration_line(declaration_node: Node<'_>) -> usize {
    let mut cursor = declaration_node.walk();
    for child_node in declaration_node.children(&mut cursor) {
        // skip the comments between a declaration's parts
        if child_node.is_extra() {
            continue;
        }
        if child_node.kind() != "modifiers" {
            return to_line(child_node);
        }

        // start at the first modifier that is no annotation, such as `public`
        let mut modifier_cursor = child_node.walk();
        let first_keyword = child_node
            .children(&mut modifier_cursor)
            .find(|modifier_node| !is_annotation(*modifier_node) && !modifier_node.is_extra());
        if let Some(keyword_node) = first_keyword {
            return to_line(keyword_node);
        }
    }

    to_line(declaration_node)
}

/// Says whether a node is an annotation in either grammar.
pub fn is_annotation(node: Node<'_>) -> bool {
    matches!(node.kind(), "annotation" | "marker_annotation")
}

/// Returns a node's first child of one kind.
pub fn first_child_of_kind<'tree>(parent_node: Node<'tree>, node_kind: &str) -> Option<Node<'tree>> {
    let mut cursor = parent_node.walk();
    parent_node
        .children(&mut cursor)
        .find(|child_node| child_node.kind() == node_kind)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Lists a source's symbols as one line each, with the kind, the container, the name, the range and whether it is
    /// exported.
    fn list_symbol_lines(source_text: &str, language: SyntaxLanguage) -> Vec<String> {
        let syntax_root = parse_source(source_text, language, PARSE_TIME_LIMIT).ok().unwrap();
        list_jvm_symbols(to_tree(&syntax_root).root_node(), source_text)
            .iter()
            .map(|source_symbol| {
                format!(
                    "{:?} {}{} {}-{}-{}{}",
                    source_symbol.kind,
                    source_symbol
                        .container
                        .as_ref()
                        .map_or_else(String::new, |container| format!("{container}.")),
                    source_symbol.name,
                    source_symbol.start_line.map_or(source_symbol.line, u32::from),
                    source_symbol.line,
                    source_symbol.end_line,
                    if source_symbol.exported {
                        ""
                    } else {
                        " private"
                    },
                )
            })
            .collect()
    }

    #[test]
    fn lists_each_java_declaration_with_its_range() {
        let source_text = "package com.acme;\n\n/** Holds orders. */\n@Entity\n@Table(name = \"orders\")\npublic class Order {\n    Order() {}\n\n    // lists the items\n    @Transactional\n    public List<Item> items() {\n        return items;\n    }\n\n    private void hide() {}\n\n    record Money(long cents) {\n        Money {\n        }\n    }\n\n    enum Status { OPEN, CLOSED; void close() {} }\n\n    interface Audited { void audit(); }\n\n    @interface Marker {}\n\n    private static class Hidden { void run() {} }\n}\n\nclass PackagePrivate {}\n";
        assert_eq!(
            list_symbol_lines(source_text, SyntaxLanguage::Java),
            [
                "Class Order 3-6-29",
                "Method Order.Order 7-7-7",
                "Method Order.items 9-11-13",
                "Method Order.hide 15-15-15 private",
                "Class Order.Money 17-17-20",
                "Method Money.Money 18-18-19",
                "Enum Order.Status 22-22-22",
                "Method Status.close 22-22-22",
                "Interface Order.Audited 24-24-24",
                "Method Audited.audit 24-24-24",
                "Interface Order.Marker 26-26-26",
                "Class Order.Hidden 28-28-28 private",
                "Method Hidden.run 28-28-28 private",
                "Class PackagePrivate 31-31-31",
            ]
        );
    }

    #[test]
    fn lists_each_kotlin_declaration_with_its_range() {
        let source_text = "package com.acme\n\ntypealias Orders = List<Order>\n\nval clock: Clock = Clock.systemUTC()\n\n/** Holds a parcel. */\n@Entity\ninternal class Parcel(val name: String) {\n    constructor() : this(\"\")\n\n    companion object {\n        fun parse(text: String): Parcel = Parcel(text)\n    }\n\n    // sends the parcel\n    @Transactional\n    fun send() {\n    }\n\n    object Labels {\n        fun print() {}\n    }\n}\n\nobject Clock {\n    fun now() = 1\n}\n\ninterface Audited {\n    fun audit()\n}\n\nenum class Status {\n    OPEN;\n\n    fun close() {}\n}\n\nfun route(from: String): Route = planRoute(from)\n\nfun Order.toDto(): OrderDto = OrderDto(id)\n\nprivate fun hidden() {}\n\nprivate class Secret {\n    fun tell() {}\n}\n";
        assert_eq!(
            list_symbol_lines(source_text, SyntaxLanguage::Kotlin),
            [
                "Type Orders 3-3-3",
                "Variable clock 5-5-5",
                "Class Parcel 7-9-24",
                "Method Parcel.Parcel 10-10-10",
                "Class Parcel.Companion 12-12-14",
                "Method Parcel.parse 13-13-13",
                "Method Parcel.send 16-18-19",
                "Class Parcel.Labels 21-21-23",
                "Method Labels.print 22-22-22",
                "Class Clock 26-26-28",
                "Method Clock.now 27-27-27",
                "Interface Audited 30-30-32",
                "Method Audited.audit 31-31-31",
                "Enum Status 34-34-38",
                "Method Status.close 37-37-37",
                "Function route 40-40-40",
                "Function toDto 42-42-42",
                "Function hidden 44-44-44 private",
                "Class Secret 46-46-48 private",
                "Method Secret.tell 47-47-47 private",
            ]
        );
    }
}
