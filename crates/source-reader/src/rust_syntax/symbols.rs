//! Lists the symbols of a Rust file as the walk opens each item.
//! Opens and closes the scope of a module, a function, an `impl` block and a trait.

use tree_sitter::Node;

use super::Reader;
use super::scopes::Scope;
use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::shared_text::SharedText;
use crate::syntax_tree::{to_end_line, to_line, to_text};

/// Limits the text of a type that names an `impl` block. A longer type is cut.
const MAXIMUM_TYPE_NAME_BYTES: usize = 80;

impl Reader<'_> {
    /// Counts an item that is test code and returns the line of its first doc comment or attribute, or its own line.
    fn open_item(&mut self, node: Node<'_>) -> usize {
        let item_facts = self.item_facts_by_node_id.get(&node.id());
        let is_skipped_test = self.is_skipped_test(item_facts.is_some_and(|item_facts| item_facts.is_test));
        let start_line = item_facts.map_or_else(|| to_line(node), |item_facts| item_facts.start_line);
        self.skipped_test_depth += usize::from(is_skipped_test);
        start_line
    }

    /// Closes an item and forgets its facts.
    pub(super) fn leave_item(&mut self, node: Node<'_>) {
        let Some(item_facts) = self.item_facts_by_node_id.remove(&node.id()) else {
            return;
        };
        if self.is_skipped_test(item_facts.is_test) {
            self.skipped_test_depth = self.skipped_test_depth.saturating_sub(1);
        }
    }

    /// Opens an inline module: its own names, its folder and its items.
    pub(super) fn enter_module(&mut self, node: Node<'_>) {
        let (Some(name_node), Some(body_node)) = (node.child_by_field_name("name"), node.child_by_field_name("body"))
        else {
            self.item_facts_by_node_id.remove(&node.id());
            return;
        };

        // find the folder that holds the files of the module's own child modules
        let path_attribute = self
            .item_facts_by_node_id
            .get(&node.id())
            .and_then(|item_facts| item_facts.path_attribute.clone());
        self.open_item(node);
        let inline_module = self.to_inline_module(to_text(name_node, self.source_text), path_attribute.as_deref());

        // a path inside the module starts at the module's own names
        self.open_modules.push(inline_module);
        self.open_scope(Scope {
            is_module: true,
            ..Scope::default()
        });
        self.read_items(body_node, true);
    }

    /// Closes an inline module.
    pub(super) fn leave_module(&mut self, node: Node<'_>) {
        if node.child_by_field_name("name").is_none() || node.child_by_field_name("body").is_none() {
            return;
        }
        self.close_scope();
        self.open_modules.pop();
        self.leave_item(node);
    }

    /// Opens a function: lists its symbol, opens its scope and binds its parameters.
    pub(super) fn enter_function(&mut self, node: Node<'_>) {
        let start_line = self.open_item(node);

        // list a function of an `impl` block or of a trait as a method of its container
        let container_name = self.open_container_names.last().cloned().flatten();
        let symbol_kind = if container_name.is_some() {
            SymbolKind::Method
        } else {
            SymbolKind::Function
        };
        self.add_symbol(node, symbol_kind, container_name, start_line);
        self.open_container_names.push(None);

        // an async function runs on an executor. a sync function nested in one does not
        let mut cursor = node.walk();
        let is_async = node.children(&mut cursor).any(|child_node| {
            let is_modifier_list = child_node.kind() == "function_modifiers";
            is_modifier_list
                && to_text(child_node, self.source_text)
                    .split_whitespace()
                    .any(|modifier_word| modifier_word == "async")
        });

        // open the function's scope and bind its type parameters and its parameters
        self.open_scope(Scope {
            is_async,
            function_range: Some((node.start_byte(), node.end_byte())),
            ..Scope::default()
        });
        self.bind_type_parameters(node);
        if let Some(parameters_node) = node.child_by_field_name("parameters") {
            self.bind_parameters(parameters_node, None);
        }
    }

    /// Binds the type parameters of a function, an `impl` block or a trait. A path that starts with one is no
    /// import.
    fn bind_type_parameters(&mut self, node: Node<'_>) {
        let Some(parameters_node) = node.child_by_field_name("type_parameters") else {
            return;
        };

        // bind each type parameter and each const parameter. a lifetime starts no path
        let mut cursor = parameters_node.walk();
        for parameter_node in parameters_node.named_children(&mut cursor) {
            if matches!(parameter_node.kind(), "type_parameter" | "const_parameter") {
                self.bind_local_item(parameter_node);
            }
        }
    }

    /// Closes a function.
    pub(super) fn leave_function(&mut self, node: Node<'_>) {
        self.close_scope();
        self.open_container_names.pop();
        self.leave_item(node);
    }

    /// Opens an `impl` block or a trait: lists its symbol and names the container of its methods.
    pub(super) fn enter_container(&mut self, node: Node<'_>) {
        let start_line = self.open_item(node);
        let outer_container_name = self.open_container_names.last().cloned().flatten();
        let container_name = if node.kind() == "trait_item" {
            self.add_symbol(node, SymbolKind::Trait, outer_container_name, start_line);
            node.child_by_field_name("name")
                .map(|name_node| to_text(name_node, self.source_text).to_owned())
        } else {
            // an `impl` block is named by its type, and by its trait too if it implements one
            let type_name = node
                .child_by_field_name("type")
                .map(|type_node| self.to_type_name(type_node));
            let trait_name = node
                .child_by_field_name("trait")
                .map(|trait_node| self.to_type_name(trait_node));
            let symbol_name = match (&trait_name, &type_name) {
                (Some(trait_name), Some(type_name)) => format!("{trait_name} for {type_name}"),
                (_, type_name) => type_name.clone().unwrap_or_default(),
            };
            self.push_symbol(node, symbol_name, SymbolKind::Impl, outer_container_name, start_line);
            type_name
        };
        self.open_container_names.push(container_name);

        // the block's type parameters are names of every method in it
        self.open_scope(Scope::default());
        self.bind_type_parameters(node);
        if let Some(body_node) = node.child_by_field_name("body") {
            self.read_items(body_node, false);
        }
    }

    /// Closes an `impl` block or a trait.
    pub(super) fn leave_container(&mut self, node: Node<'_>) {
        self.close_scope();
        self.open_container_names.pop();
        self.leave_item(node);
    }

    /// Opens an item with no scope of its own and lists its symbol.
    pub(super) fn enter_plain_item(&mut self, node: Node<'_>) {
        let start_line = self.open_item(node);
        let container_name = self.open_container_names.last().cloned().flatten();
        let symbol_kind = match node.kind() {
            "struct_item" | "union_item" => SymbolKind::Struct,
            "enum_item" => SymbolKind::Enum,
            "type_item" => SymbolKind::Type,
            "const_item" | "static_item" => SymbolKind::Variable,
            _ if container_name.is_some() => SymbolKind::Method,
            _ => SymbolKind::Function,
        };
        self.add_symbol(node, symbol_kind, container_name, start_line);
    }

    /// Lists an item under the name that the item declares.
    fn add_symbol(
        &mut self,
        node: Node<'_>,
        symbol_kind: SymbolKind,
        container_name: Option<String>,
        start_line: usize,
    ) {
        if let Some(name_node) = node.child_by_field_name("name") {
            let symbol_name = to_text(name_node, self.source_text).to_owned();
            self.push_symbol(node, symbol_name, symbol_kind, container_name, start_line);
        }
    }

    /// Lists a symbol from its first doc comment or attribute to its closing line. Any `pub` exports it.
    fn push_symbol(
        &mut self,
        node: Node<'_>,
        symbol_name: String,
        symbol_kind: SymbolKind,
        container_name: Option<String>,
        start_line: usize,
    ) {
        let line = to_line(node);
        let mut cursor = node.walk();
        let has_visibility = node
            .children(&mut cursor)
            .any(|child_node| child_node.kind() == "visibility_modifier");
        self.file_reading.source_file.symbols.push(SourceSymbol {
            name: symbol_name.as_str().into(),
            kind: symbol_kind,
            container: container_name.as_deref().map(SharedText::from),
            start_line: to_start_line(start_line, line),
            line: to_line_number(line),
            end_line: to_line_number(to_end_line(node)),
            exported: has_visibility && symbol_kind != SymbolKind::Impl,
        });
    }

    /// Returns the name of a type without its path, its type arguments and its reference.
    fn to_type_name(&self, type_node: Node<'_>) -> String {
        let mut current_node = type_node;
        loop {
            let inner_node = match current_node.kind() {
                "generic_type" | "reference_type" => current_node.child_by_field_name("type"),
                "scoped_type_identifier" => current_node.child_by_field_name("name"),
                _ => None,
            };
            let Some(inner_node) = inner_node else {
                break;
            };
            current_node = inner_node;
        }

        // any other type, such as a tuple, is named by the start of its text
        let type_text = to_text(current_node, self.source_text);
        let name_end = (0..=type_text.len().min(MAXIMUM_TYPE_NAME_BYTES))
            .rev()
            .find(|name_end| type_text.is_char_boundary(*name_end))
            .unwrap_or_default();
        type_text[..name_end].to_owned()
    }
}
