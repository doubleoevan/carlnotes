//! Reads the namespaces, the usings and the types of a C# file.

use tree_sitter::Node;

use super::written_types::is_type_kind;
use super::{CSharpReader, ChildReading, OpenNode, TypeParameter};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber, to_csharp_kind, to_field};
use crate::read_result::{SourceSymbol, SymbolKind, to_container_text, to_line_number, to_start_line};
use crate::shared_text::SharedText;
use crate::syntax_tree::{to_end_line, to_line};
use crate::typed_languages::facts::{ImportFact, NO_FACT, TypeAliasFact, TypeFact, to_fact_id};
use crate::typed_languages::strip_whitespace;
use crate::typed_languages::to_line_id;

/// Names the symbol of the statements outside every type. The compiler puts them into a class of this name.
const PROGRAM_NAME: &str = "Program";

/// Names the type of .NET that every enum extends.
const ENUM_TYPE_NAME: &str = "System.Enum";

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Enters a namespace. The first namespace is the file's own.
    pub(super) fn enter_namespace(&mut self, namespace_node: Node<'tree>) {
        let own_name = to_field(namespace_node, CSHARP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        let name_id = self
            .open_namespaces
            .open_namespace(own_name, |full_name| self.fact_builder.intern(full_name));

        // keep the first name for the file
        if self.fact_builder.file_facts.package_name == NO_FACT {
            self.fact_builder.file_facts.package_name = name_id;
        }
    }

    /// Leaves a namespace.
    pub(super) fn leave_namespace(&mut self) {
        self.open_namespaces.close_namespace();
    }

    /// Reads a `using` line: a namespace, the static members of a type, or another name for either.
    pub(super) fn read_using(&mut self, using_node: Node<'tree>) {
        let mut is_static = false;
        let mut is_global = false;
        let mut alias_name = None;
        let mut used_name_node = None;

        // the alias has a field. the used name is the only other node with a name
        let mut tree_cursor = using_node.walk();
        for (child_index, child_node) in using_node.children(&mut tree_cursor).enumerate() {
            let field_name = using_node.field_name_for_child(u32::try_from(child_index).unwrap_or(u32::MAX));
            match child_node.kind() {
                "static" => is_static = true,
                "global" => is_global = true,
                _ if field_name == Some("name") => alias_name = Some(self.node_text(child_node)),
                _ if is_type_kind(to_csharp_kind(child_node)) => used_name_node = Some(child_node),
                _ => {}
            }
        }

        // a line that the parser could not read names nothing
        let Some(used_name_node) = used_name_node else {
            return;
        };

        // an alias stands for a type or for a namespace
        if let Some(alias_name) = alias_name {
            let type_alias = TypeAliasFact {
                name: self.fact_builder.intern(alias_name),
                written_type: self.read_type(used_name_node),
                is_private: !is_global,
                is_inside_namespace: !self.open_namespaces.is_empty(),
            };
            self.fact_builder.file_facts.type_aliases.push(type_alias);
            return;
        }

        // any other line names a namespace or the type of static members
        let used_name = strip_whitespace(self.node_text(used_name_node));
        let import_fact = ImportFact {
            name: self.fact_builder.intern(&used_name),
            alias: NO_FACT,
            is_wildcard: true,
            is_static,
            is_global,
            is_inside_namespace: !self.open_namespaces.is_empty(),
            line: to_line_id(using_node),
        };
        self.fact_builder.file_facts.imports.push(import_fact);
    }

    /// Enters a type. Its base types and its marks follow as the walk reads them.
    pub(super) fn enter_type(&mut self, type_node: Node<'tree>, type_kind: CSharpKind) {
        let type_name = to_field(type_node, CSHARP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        let supertype_names = if type_kind == CSharpKind::Enum {
            vec![self.fact_builder.add_written_type(ENUM_TYPE_NAME, Vec::new())]
        } else {
            Vec::new()
        };
        let type_fact = TypeFact {
            name: self.fact_builder.intern(type_name),
            container: self.fact_builder.current_type,
            package_name: self.open_namespaces.to_full_name_id(),
            supertypes: supertype_names,
            annotations: Vec::new(),
            is_private: false,
            is_companion: false,
            is_partial: false,
            is_constrained: false,
        };

        // open the type outside every function and every loop
        self.fact_builder.current_type = to_fact_id(self.fact_builder.file_facts.types.len());
        self.fact_builder.current_function = NO_FACT;
        self.fact_builder.current_context = NO_FACT;
        self.fact_builder.file_facts.types.push(type_fact);

        // a member names the type around it, as it does in Java and Kotlin
        self.open_types.push(to_container_text(Some(type_name)));
    }

    /// Reads a modifier. A `partial` type goes on in other files.
    pub(super) fn read_modifier(&mut self, modifier_node: Node<'tree>) {
        let is_type_modifier = self
            .open_nodes
            .last()
            .is_some_and(|open_node| is_type_declaration(open_node.kind));
        if !is_type_modifier || self.node_text(modifier_node) != "partial" {
            return;
        }

        // mark the type around the word
        let type_index = self.fact_builder.current_type as usize;
        if let Some(type_fact) = self.fact_builder.file_facts.types.get_mut(type_index) {
            type_fact.is_partial = true;
        }
    }

    /// Leaves a type and lists its symbol.
    pub(super) fn leave_type(&mut self, open_node: &OpenNode<'tree>) {
        self.open_types.pop();

        // only a type at the top of a file can belong to the file alone
        let is_file_local_type = self.has_modifier(open_node, "file");
        let type_index = self.fact_builder.current_type as usize;
        if let Some(type_fact) = self.fact_builder.file_facts.types.get_mut(type_index) {
            type_fact.is_private = is_file_local_type;
        }

        // a delegate returns a type, and the values of a union have types of their own
        if open_node.kind == CSharpKind::Delegate {
            self.read_return_type(open_node);
        }
        if open_node.kind == CSharpKind::Union {
            // the name of the union is a child too
            for child_index in open_node.first_child..self.child_readings.len() {
                let union_child = self.child_readings[child_index];
                if union_child.field != CSHARP_FIELDS.name {
                    self.read_type_child(union_child);
                }
            }
        }

        // list the symbol
        let symbol_kind = match open_node.kind {
            CSharpKind::Struct => SymbolKind::Struct,
            CSharpKind::Record if self.is_record_struct(open_node.node) => SymbolKind::Struct,
            CSharpKind::Interface => SymbolKind::Interface,
            CSharpKind::Enum => SymbolKind::Enum,
            CSharpKind::Delegate => SymbolKind::Type,
            _ => SymbolKind::Class,
        };
        let is_exported = if self.open_types.is_empty() {
            !is_file_local_type
        } else {
            self.is_member_exported(open_node)
        };
        self.add_symbol(open_node, symbol_kind, is_exported);
    }

    /// Says whether a record is a struct.
    fn is_record_struct(&self, record_node: Node<'tree>) -> bool {
        let mut tree_cursor = record_node.walk();
        record_node
            .children(&mut tree_cursor)
            .any(|child_node| child_node.kind() == "struct")
    }

    /// Lists the symbol of a declaration with a name.
    pub(super) fn add_symbol(&mut self, open_node: &OpenNode<'tree>, symbol_kind: SymbolKind, is_exported: bool) {
        let symbol_name = self
            .find_child(open_node, CSHARP_FIELDS.name)
            .map(|name_child| SharedText::from(self.node_text(name_child.node)));
        if let Some(symbol_name) = symbol_name.filter(|symbol_name| !symbol_name.is_empty()) {
            self.add_named_symbol(open_node, symbol_name, symbol_kind, is_exported);
        }
    }

    /// Lists the symbol of a declaration under a name.
    pub(super) fn add_named_symbol(
        &mut self,
        open_node: &OpenNode<'tree>,
        symbol_name: SharedText,
        symbol_kind: SymbolKind,
        is_exported: bool,
    ) {
        // the declaration's own line follows its attributes
        let symbol_line = if open_node.declaration_line == 0 {
            to_line(open_node.node)
        } else {
            open_node.declaration_line
        };
        self.symbols.push(SourceSymbol {
            name: symbol_name,
            kind: symbol_kind,
            container: self.open_types.last().cloned().flatten(),
            start_line: to_start_line(open_node.start_line, symbol_line),
            line: to_line_number(symbol_line),
            end_line: to_line_number(to_end_line(open_node.node)),
            exported: is_exported,
        });
    }

    /// Says whether code outside a type can name one of its members. An interface hides only a private member. Any
    /// other type also hides a member with no word for who can see it.
    pub(super) fn is_member_exported(&self, open_node: &OpenNode<'tree>) -> bool {
        let outer_type_node = self
            .open_nodes
            .iter()
            .rev()
            .find(|outer_node| is_type_declaration(outer_node.kind));

        // an interface hides only a member that it calls private
        if outer_type_node.is_some_and(|outer_node| outer_node.kind == CSharpKind::Interface) {
            return !self.has_modifier(open_node, "private");
        }
        let is_visible_member = ["public", "internal", "protected"]
            .into_iter()
            .any(|modifier_text| self.has_modifier(open_node, modifier_text));
        is_visible_member && !self.has_modifier(open_node, "private")
    }

    /// Reads the base type and the interfaces of the type around the walk's position.
    pub(super) fn read_base_types(&mut self, open_node: &OpenNode<'tree>) {
        for child_index in open_node.first_child..self.child_readings.len() {
            let base_child = self.child_readings[child_index];
            let base_type = self.read_type_child(base_child);

            // add it to the type around the walk's position
            let type_index = self.fact_builder.current_type as usize;
            if let Some(type_fact) = self.fact_builder.file_facts.types.get_mut(type_index)
                && base_type != NO_FACT
            {
                type_fact.supertypes.push(base_type);
            }
        }
    }

    /// Reads one type parameter, such as `T`. The code after it can name it until the declaration ends.
    pub(super) fn read_type_parameter(&mut self, open_node: &mut OpenNode<'tree>) {
        if let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) {
            self.type_parameters.push(TypeParameter {
                name: self.node_text(name_child.node),
                start_byte: name_child.node.start_byte(),
                constraint_type: NO_FACT,
            });
        }
        open_node.next_type_parameter_count = self.type_parameters.len();
    }

    /// Reads the type parameters of a declaration. A type is known by its name and their number, such as ``Page`1``.
    pub(super) fn read_type_parameters(&mut self, open_node: &mut OpenNode<'tree>) {
        let first_parameter = open_node.next_type_parameter_count;
        open_node.next_type_parameter_count = self.type_parameters.len();
        if let Some(declaration_node) = self.open_nodes.last().map(|outer_node| outer_node.node) {
            self.read_constraints(declaration_node, first_parameter);
        }

        // only a type has the number in its name
        let type_node = self
            .open_nodes
            .last()
            .filter(|outer_node| is_type_declaration(outer_node.kind))
            .map(|outer_node| outer_node.node);
        let Some(name_node) = type_node.and_then(|type_node| to_field(type_node, CSHARP_FIELDS.name)) else {
            return;
        };

        // add the number to the name of the type
        let type_name = self.node_text(name_node);
        let parameter_count = self.child_readings.len() - open_node.first_child;
        let name_with_type_count = self.fact_builder.intern(&format!("{type_name}`{parameter_count}"));
        let type_index = self.fact_builder.current_type as usize;
        if let Some(type_fact) = self.fact_builder.file_facts.types.get_mut(type_index) {
            type_fact.name = name_with_type_count;
        }
    }

    /// Adds the lines of a statement outside every type to the lines of the program.
    pub(super) fn read_global_statement(&mut self, open_node: &OpenNode<'tree>) {
        let first_line = self
            .program_lines
            .as_ref()
            .map_or_else(|| to_line(open_node.node), |program_lines| program_lines.start);
        self.program_lines = Some(first_line..to_end_line(open_node.node));
    }

    /// Lists the program that the statements outside every type make.
    pub(super) fn add_program_symbol(&mut self) {
        let Some(program_lines) = self.program_lines.take() else {
            return;
        };
        self.symbols.push(SourceSymbol {
            name: SharedText::from(PROGRAM_NAME),
            kind: SymbolKind::Function,
            container: None,
            start_line: None,
            line: to_line_number(program_lines.start),
            end_line: to_line_number(program_lines.end),
            exported: false,
        });
    }

    /// Says whether a declaration has a modifier.
    pub(super) fn has_modifier(&self, open_node: &OpenNode<'tree>, modifier_text: &str) -> bool {
        self.child_readings[open_node.first_child..]
            .iter()
            .any(|child_reading| {
                child_reading.kind == CSharpKind::Modifier && self.node_text(child_reading.node) == modifier_text
            })
    }

    /// Returns the first child of a node in a field.
    pub(super) fn find_child(
        &self,
        open_node: &OpenNode<'tree>,
        field_number: FieldNumber,
    ) -> Option<ChildReading<'tree>> {
        self.find_child_index(open_node, field_number)
            .map(|child_index| self.child_readings[child_index])
    }

    /// Returns the index of a node's first child in a field among the read children.
    pub(super) fn find_child_index(&self, open_node: &OpenNode<'tree>, field_number: FieldNumber) -> Option<usize> {
        let own_children = &self.child_readings[open_node.first_child..];
        own_children
            .iter()
            .position(|child_reading| child_reading.field == field_number)
            .map(|child_index| open_node.first_child + child_index)
    }

    /// Returns the last child of a node.
    pub(super) fn last_child(&self, open_node: &OpenNode<'tree>) -> Option<ChildReading<'tree>> {
        self.child_readings[open_node.first_child..].last().copied()
    }
}

/// Says whether a node declares a type.
pub(super) fn is_type_declaration(node_kind: CSharpKind) -> bool {
    matches!(
        node_kind,
        CSharpKind::Class
            | CSharpKind::Struct
            | CSharpKind::Record
            | CSharpKind::Interface
            | CSharpKind::Enum
            | CSharpKind::Union
            | CSharpKind::Delegate
    )
}
