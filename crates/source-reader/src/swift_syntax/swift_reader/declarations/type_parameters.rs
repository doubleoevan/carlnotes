//! Read aliases, associated types and their generic constraints.

use super::list_children_with_fields;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::open_nodes::TypeParameter;
use crate::typed_languages::facts::{NO_FACT, TypeAliasFact, TypeFact};
use tree_sitter::Node;

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Adds another name for a type. One inside a type has the name of that type before its own.
    pub(in crate::swift_syntax::swift_reader) fn read_type_alias(&mut self, alias_node: Node<'tree>) {
        let declaration_words = self.read_declaration_words(alias_node);
        let mut alias_name = String::new();
        let mut written_type = NO_FACT;
        let mut joined_protocols = Vec::new();
        let mut node_cursor = alias_node.walk();
        for (child_node, field_number) in list_children_with_fields(&mut node_cursor) {
            match to_swift_kind(child_node) {
                SwiftKind::TypeParameters => self.read_type_parameters(child_node),
                SwiftKind::WrittenType => {
                    written_type = self.read_written_type(child_node);
                    joined_protocols = self.list_joined_protocols(child_node);
                }
                _ if field_number == SWIFT_FIELDS.name => alias_name = self.to_dotted_name(child_node),
                _ => {}
            }
        }

        // the name of an alias inside code counts only there
        if alias_name.is_empty() || !self.is_in_type_or_file() {
            return;
        }

        // a name for several protocols has the members of all of them
        if joined_protocols.len() > 1 {
            let type_fact = TypeFact {
                name: self.fact_builder.intern(&alias_name),
                container: self.fact_builder.current_type,
                package_name: NO_FACT,
                supertypes: joined_protocols,
                annotations: Vec::new(),
                is_private: declaration_words.is_private,
                is_companion: false,
                is_partial: false,
                is_constrained: false,
            };
            self.fact_builder.file_facts.types.push(type_fact);
            return;
        }
        let full_name = match self.outer_types.last() {
            Some(outer_name) => format!("{outer_name}.{alias_name}"),
            None => alias_name,
        };
        let type_alias = TypeAliasFact {
            name: self.fact_builder.intern(&full_name),
            written_type,
            is_private: declaration_words.is_private,
            is_inside_namespace: false,
        };
        self.fact_builder.file_facts.type_aliases.push(type_alias);
    }

    /// Reads a type that each type of a protocol chooses. Inside the protocol it counts as a type parameter.
    pub(in crate::swift_syntax::swift_reader) fn read_associated_type(&mut self, declaration_node: Node<'tree>) {
        let mut type_name = "";
        let mut constraint_type = NO_FACT;
        let mut node_cursor = declaration_node.walk();
        for child_node in declaration_node.named_children(&mut node_cursor) {
            match to_swift_kind(child_node) {
                SwiftKind::WrittenType => constraint_type = self.read_written_type(child_node),
                SwiftKind::Leaf if type_name.is_empty() => type_name = self.node_text(child_node),
                _ => {}
            }
        }
        self.type_parameters.push(TypeParameter {
            name: type_name,
            constraint_type,
        });
    }

    /// Reads the type parameters of a declaration.
    pub(in crate::swift_syntax::swift_reader) fn read_type_parameters(&mut self, parameters_node: Node<'tree>) {
        let mut node_cursor = parameters_node.walk();
        for parameter_node in parameters_node.named_children(&mut node_cursor) {
            // read the name and the type that it must extend
            let mut parameter_name = "";
            let mut constraint_type = NO_FACT;
            let mut parameter_cursor = parameter_node.walk();
            for child_node in parameter_node.named_children(&mut parameter_cursor) {
                match to_swift_kind(child_node) {
                    SwiftKind::WrittenType => constraint_type = self.read_written_type(child_node),
                    SwiftKind::Leaf if parameter_name.is_empty() => parameter_name = self.node_text(child_node),
                    _ => {}
                }
            }
            if !parameter_name.is_empty() {
                self.type_parameters.push(TypeParameter {
                    name: parameter_name,
                    constraint_type,
                });
            }
        }
    }
}
