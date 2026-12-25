//! Reads the types that a Java file writes and the annotations of its declarations.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::parent_of_kind;
use crate::jvm_syntax::java_reader::JavaReader;
use crate::jvm_syntax::symbols::{first_child_of_kind, is_annotation};
use crate::jvm_syntax::to_annotation;
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, AnnotationFact, FactId, NO_FACT};
use crate::typed_languages::{MAXIMUM_TYPE_DEPTH, strip_whitespace};

impl JavaReader<'_, '_> {
    /// Lists a written type's name, once for a name with its qualifying names.
    pub(super) fn add_type_use(&mut self, type_node: Node<'_>) {
        let is_part_of_name = parent_of_kind(&self.open_ancestors, "scoped_type_identifier").is_some();
        let type_name = strip_whitespace(self.text(type_node));
        if !is_part_of_name && type_name != "var" {
            self.fact_builder.add_type_use(&type_name, type_node);
        }
    }

    /// Lists the type that an annotation or a method reference names first.
    pub(super) fn add_named_type_use(&mut self, naming_node: Node<'_>) {
        let name_node = naming_node
            .child_by_field_name("name")
            .or_else(|| list_syntax_children(naming_node).into_iter().next());
        let Some(name_node) = name_node else {
            return;
        };

        // skip a method reference on a value, such as `this::close`
        let type_name = strip_whitespace(self.text(name_node));
        let is_name = matches!(name_node.kind(), "identifier" | "scoped_identifier");
        if is_name && (is_annotation(naming_node) || starts_with_uppercase(&type_name)) {
            self.fact_builder.add_type_use(&type_name, naming_node);
        }
    }

    /// Reads a written type if a node has one. Returns nothing for a node with no written type.
    pub(super) fn read_optional_type(&mut self, type_node: Option<Node<'_>>) -> FactId {
        type_node.map_or(NO_FACT, |type_node| self.read_written_type(type_node, 0))
    }

    /// Reads a type as the file writes it. Returns nothing for a primitive, for `var` and for a type nested too deep.
    pub(super) fn read_written_type(&mut self, type_node: Node<'_>, type_depth: usize) -> FactId {
        if type_depth > MAXIMUM_TYPE_DEPTH {
            return NO_FACT;
        }
        match type_node.kind() {
            "type_identifier" if self.text(type_node) == "var" => NO_FACT,
            "type_identifier" | "scoped_type_identifier" => {
                let type_name = strip_whitespace(self.text(type_node));
                self.fact_builder.add_written_type(&type_name, Vec::new())
            }
            "generic_type" => self.read_generic_type(type_node, type_depth),
            // read an array as a type of the array's own name with one argument, the element's type
            "array_type" => {
                let element_type = type_node
                    .child_by_field_name("element")
                    .map_or(NO_FACT, |element_node| {
                        self.read_written_type(element_node, type_depth + 1)
                    });
                self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![element_type])
            }
            // read an annotated type as the type that follows its annotations
            "annotated_type" => list_syntax_children(type_node)
                .into_iter()
                .last()
                .map_or(NO_FACT, |inner_node| self.read_written_type(inner_node, type_depth + 1)),
            _ => NO_FACT,
        }
    }

    /// Reads a type with arguments as its name and the written type of each argument.
    fn read_generic_type(&mut self, type_node: Node<'_>, type_depth: usize) -> FactId {
        let mut type_name = String::new();
        let mut type_arguments = Vec::new();
        for part_node in list_syntax_children(type_node) {
            if part_node.kind() != "type_arguments" {
                type_name = strip_whitespace(self.text(part_node));
                continue;
            }

            // read each argument. a wildcard stands for the type that limits it
            for argument_node in list_syntax_children(part_node) {
                let argument_node = match argument_node.kind() {
                    "wildcard" => list_syntax_children(argument_node).into_iter().last(),
                    _ => Some(argument_node),
                };
                type_arguments.push(argument_node.map_or(NO_FACT, |argument_node| {
                    self.read_written_type(argument_node, type_depth + 1)
                }));
            }
        }
        self.fact_builder.add_written_type(&type_name, type_arguments)
    }

    /// Lists the annotations of a declaration.
    pub(super) fn list_annotations(&mut self, declaration_node: Node<'_>) -> Vec<AnnotationFact> {
        let Some(modifiers_node) = first_child_of_kind(declaration_node, "modifiers") else {
            return Vec::new();
        };

        // read each annotation among the modifiers, with its name and its arguments
        let mut annotation_facts = Vec::new();
        for annotation_node in list_syntax_children(modifiers_node) {
            let name_node = annotation_node.child_by_field_name("name");
            let (true, Some(name_node)) = (is_annotation(annotation_node), name_node) else {
                continue;
            };
            let annotation_name = self.text(name_node);
            annotation_facts.push(to_annotation(
                &mut self.fact_builder,
                annotation_node,
                annotation_name,
                annotation_node.child_by_field_name("arguments"),
                self.source_text,
            ));
        }
        annotation_facts
    }
}
