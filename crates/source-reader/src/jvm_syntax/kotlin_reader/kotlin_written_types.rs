//! Reads the types that a Kotlin file writes and the annotations of its declarations.

use tree_sitter::Node;

use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::symbols::first_child_of_kind;
use crate::jvm_syntax::to_annotation;
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::MAXIMUM_TYPE_DEPTH;
use crate::typed_languages::facts::{AnnotationFact, FactId, NO_FACT};

/// Says whether a node is a type as a file writes it.
pub(super) fn is_type_node(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "user_type" | "nullable_type" | "parenthesized_type" | "not_nullable_type" | "function_type"
    )
}

/// Returns a node's first child that is a written type.
pub(super) fn first_type_child(parent_node: Node<'_>) -> Option<Node<'_>> {
    list_syntax_children(parent_node)
        .into_iter()
        .find(|child_node| is_type_node(*child_node))
}

impl KotlinReader<'_, '_> {
    /// Lists the name of a written type with its qualifying names.
    pub(super) fn add_type_use(&mut self, type_node: Node<'_>) {
        let type_name = self.to_type_name(type_node);
        self.fact_builder.add_type_use(&type_name, type_node);
    }

    /// Reads a written type if a node has one. Returns nothing for a node with no written type.
    pub(super) fn read_optional_type(&mut self, type_node: Option<Node<'_>>) -> FactId {
        type_node.map_or(NO_FACT, |type_node| self.read_written_type(type_node, 0))
    }

    /// Reads the type that an extension property or an extension function extends.
    pub(super) fn read_extension_receiver(&mut self, declaration_node: Node<'_>) -> FactId {
        let type_node = declaration_node
            .child_by_field_name("receiver")
            .and_then(first_type_child);
        self.read_optional_type(type_node)
    }

    /// Reads a type as the file writes it. Returns nothing for a function type and for a type nested too deep.
    pub(super) fn read_written_type(&mut self, type_node: Node<'_>, type_depth: usize) -> FactId {
        if type_depth > MAXIMUM_TYPE_DEPTH {
            return NO_FACT;
        }
        match type_node.kind() {
            "user_type" => self.read_user_type(type_node, type_depth),
            "nullable_type" | "parenthesized_type" | "not_nullable_type" | "type_projection" => {
                first_type_child(type_node)
                    .map_or(NO_FACT, |inner_node| self.read_written_type(inner_node, type_depth + 1))
            }
            _ => NO_FACT,
        }
    }

    /// Reads a named type as its dotted name and the written type of each argument.
    fn read_user_type(&mut self, type_node: Node<'_>, type_depth: usize) -> FactId {
        let type_name = self.to_type_name(type_node);
        let arguments_node = list_syntax_children(type_node)
            .into_iter()
            .rev()
            .find(|part_node| part_node.kind() == "type_arguments");
        let mut type_arguments = Vec::new();

        // read each argument. a star stands for no type
        for projection_node in arguments_node.map(list_syntax_children).unwrap_or_default() {
            let argument_node = list_syntax_children(projection_node).into_iter().last();
            type_arguments.push(argument_node.map_or(NO_FACT, |argument_node| {
                self.read_written_type(argument_node, type_depth + 1)
            }));
        }
        self.fact_builder.add_written_type(&type_name, type_arguments)
    }

    /// Returns the dotted name of a written type, without its type arguments.
    fn to_type_name(&self, user_type_node: Node<'_>) -> String {
        let type_name_parts: Vec<&str> = list_syntax_children(user_type_node)
            .into_iter()
            .filter(|part_node| part_node.kind() == "type_identifier")
            .map(|part_node| self.text(part_node))
            .collect();
        type_name_parts.join(".")
    }

    /// Lists the annotations of a declaration, with or without a use-site such as `@field:`.
    pub(super) fn list_annotations(&mut self, declaration_node: Node<'_>) -> Vec<AnnotationFact> {
        let Some(modifiers_node) = first_child_of_kind(declaration_node, "modifiers") else {
            return Vec::new();
        };

        // read each annotation among the modifiers
        let mut annotation_facts = Vec::new();
        for annotation_node in list_syntax_children(modifiers_node) {
            if annotation_node.kind() != "annotation" {
                continue;
            }

            // read the name and the arguments. an annotation with arguments is a call of its constructor
            let call_node = first_child_of_kind(annotation_node, "constructor_invocation");
            let name_node = first_child_of_kind(call_node.unwrap_or(annotation_node), "user_type");
            let Some(name_node) = name_node else {
                continue;
            };
            let annotation_name = self.to_type_name(name_node);
            annotation_facts.push(to_annotation(
                &mut self.fact_builder,
                annotation_node,
                &annotation_name,
                call_node.and_then(|call_node| first_child_of_kind(call_node, "value_arguments")),
                self.source_text,
            ));
        }
        annotation_facts
    }
}
