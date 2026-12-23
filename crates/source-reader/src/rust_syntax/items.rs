//! Reads the items of a module, a block, an `impl` and a trait: the doc comments and the attributes before each item
//! and the name that the item declares.

use tree_sitter::Node;

use super::{Reader, is_plain_item};
use crate::syntax_tree::{to_line, to_text};

/// Holds what the doc comments and the attributes before one item say.
#[derive(Clone, Debug, Default)]
pub(super) struct ItemFacts {
    /// Holds the line of the first doc comment or attribute.
    pub start_line: usize,
    /// Marks an item that only a test build compiles.
    pub is_test: bool,
    /// Holds the file or the folder that a `path` attribute names.
    pub path_attribute: Option<String>,
}

/// Collects the doc comments and the attributes before one item.
#[derive(Default)]
pub(super) struct LeadingAttributes<'tree> {
    /// Holds the line of the first doc comment or attribute.
    pub start_line: Option<usize>,
    /// Marks an item that only a test build compiles.
    pub is_test: bool,
    /// Holds the file or the folder that a `path` attribute names.
    pub path_attribute: Option<String>,
    /// Lists the files that a `path` attribute names under a condition, as in `cfg_attr(unix, path = "unix.rs")`.
    pub conditional_paths: Vec<String>,
    /// Lists the attributes in source order.
    pub attribute_nodes: Vec<Node<'tree>>,
}

/// Holds an item whose attributes, value or fields are read once the container's `use` declarations are bound.
struct WaitingItem<'tree> {
    /// Holds the item.
    node: Node<'tree>,
    /// Lists the item's attributes.
    attribute_nodes: Vec<Node<'tree>>,
    /// Marks test code that the inspection kind does not read.
    is_skipped_test: bool,
}

impl Reader<'_> {
    /// Reads the doc comments and the attributes before each item of a container. A module and a block also bind the
    /// names that their items declare.
    pub(super) fn read_items(&mut self, container_node: Node<'_>, should_bind_names: bool) {
        let mut cursor = container_node.walk();
        let mut leading_attributes = LeadingAttributes::default();
        let mut use_nodes = Vec::new();
        let mut waiting_items = Vec::new();
        let is_file = container_node.kind() == "source_file";

        // collect what comes before each item and bind the modules and the local names
        for child_node in container_node.children(&mut cursor) {
            match child_node.kind() {
                "attribute_item" => {
                    leading_attributes.start_line.get_or_insert(to_line(child_node));
                    self.read_leading_attribute(child_node, &mut leading_attributes);
                    leading_attributes.attribute_nodes.push(child_node);
                }
                "line_comment" | "block_comment" => {
                    if is_doc_comment(to_text(child_node, self.source_text)) {
                        leading_attributes.start_line.get_or_insert(to_line(child_node));
                    }
                }
                // `#![cfg(test)]` at the top of a file makes the whole file test code
                "inner_attribute_item" if is_file => {
                    let mut file_attributes = LeadingAttributes::default();
                    self.read_leading_attribute(child_node, &mut file_attributes);
                    self.skipped_test_depth += usize::from(self.is_skipped_test(file_attributes.is_test));
                }
                // punctuation is no item
                _ if !child_node.is_named() => {}
                _ => {
                    let child_node = to_item_node(child_node);
                    let leading_attributes = std::mem::take(&mut leading_attributes);
                    let is_skipped_test = self.is_skipped_test(leading_attributes.is_test);

                    // keep the item's facts for the walk and bind the item's name
                    self.add_item_facts(child_node, &leading_attributes);
                    if should_bind_names {
                        self.bind_item_name(child_node, &leading_attributes, is_skipped_test);
                    }

                    // read an import, a value and an attribute once every name of the container is bound
                    let item_kind = child_node.kind();
                    let has_value_or_fields = matches!(item_kind, "struct_item" | "const_item" | "static_item");
                    if should_bind_names && item_kind == "use_declaration" {
                        use_nodes.push((child_node, is_skipped_test));
                    } else if (should_bind_names && has_value_or_fields)
                        || !leading_attributes.attribute_nodes.is_empty()
                    {
                        waiting_items.push(WaitingItem {
                            node: child_node,
                            attribute_nodes: leading_attributes.attribute_nodes,
                            is_skipped_test,
                        });
                    }
                }
            }
        }

        // bind the imports, then read what can name an imported type or macro
        self.bind_uses(&use_nodes);
        for waiting_item in waiting_items {
            self.read_waiting_item(&waiting_item, should_bind_names);
        }
    }

    /// Keeps an item's facts until the walk reaches the item.
    fn add_item_facts(&mut self, item_node: Node<'_>, leading_attributes: &LeadingAttributes<'_>) {
        let has_item_facts = leading_attributes.start_line.is_some()
            || leading_attributes.is_test
            || leading_attributes.path_attribute.is_some();
        let item_kind = item_node.kind();
        let is_read_by_walk = is_plain_item(item_kind)
            || matches!(
                item_kind,
                "mod_item"
                    | "function_item"
                    | "impl_item"
                    | "trait_item"
                    | "macro_invocation"
                    | "use_declaration"
                    | "extern_crate_declaration"
            );
        if has_item_facts && is_read_by_walk {
            let item_facts = ItemFacts {
                start_line: leading_attributes.start_line.unwrap_or_else(|| to_line(item_node)),
                is_test: leading_attributes.is_test,
                path_attribute: leading_attributes.path_attribute.clone(),
            };
            self.item_facts_by_node_id.insert(item_node.id(), item_facts);
        }
    }

    /// Binds the name that an item declares: a module, an external crate or an item of this file.
    fn bind_item_name(
        &mut self,
        item_node: Node<'_>,
        leading_attributes: &LeadingAttributes<'_>,
        is_skipped_test: bool,
    ) {
        self.skipped_test_depth += usize::from(is_skipped_test);
        match item_node.kind() {
            "mod_item" => self.bind_module(item_node, leading_attributes),
            "extern_crate_declaration" => self.bind_extern_crate(item_node),
            "foreign_mod_item" => self.bind_foreign_items(item_node),
            "macro_invocation" => self.declare_token_modules(item_node),
            "function_item" | "trait_item" | "macro_definition" => self.bind_local_item(item_node),
            item_kind if is_plain_item(item_kind) => self.bind_local_item(item_node),
            _ => {}
        }
        self.skipped_test_depth -= usize::from(is_skipped_test);
    }

    /// Reads an item's attributes, a constant's value and a struct's fields.
    fn read_waiting_item(&mut self, waiting_item: &WaitingItem<'_>, should_bind_names: bool) {
        self.skipped_test_depth += usize::from(waiting_item.is_skipped_test);
        let item_line = to_line(waiting_item.node);

        // read each attribute here. the walk skips it
        for attribute_item_node in &waiting_item.attribute_nodes {
            self.item_attributes.insert(attribute_item_node.id());
            self.read_attribute(*attribute_item_node, item_line);
        }
        match waiting_item.node.kind() {
            "const_item" | "static_item" if should_bind_names => self.bind_constant(waiting_item.node),
            "struct_item" if should_bind_names => self.read_fields(waiting_item.node),
            _ => {}
        }
        self.skipped_test_depth -= usize::from(waiting_item.is_skipped_test);
    }
}

/// Returns the macro call that a statement wraps, or the node itself.
fn to_item_node(node: Node<'_>) -> Node<'_> {
    let wrapped_node = (node.kind() == "expression_statement")
        .then(|| node.named_child(0))
        .flatten();
    wrapped_node
        .filter(|wrapped_node| wrapped_node.kind() == "macro_invocation")
        .unwrap_or(node)
}

/// Says whether a comment documents the item that follows it.
fn is_doc_comment(comment_text: &str) -> bool {
    let is_line_doc = comment_text.starts_with("///") && !comment_text.starts_with("////");
    let is_block_doc = comment_text.starts_with("/**") && !comment_text.starts_with("/***");
    is_line_doc || is_block_doc
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_a_doc_comment_from_a_plain_comment() {
        assert!(is_doc_comment("/// Finds a parcel."));
        assert!(is_doc_comment("/** Finds a parcel. */"));
        assert!(!is_doc_comment("// finds a parcel"));
        assert!(!is_doc_comment("//// a divider"));
    }
}
