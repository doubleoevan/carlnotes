//! Reads the loops of a Java file, with the variable of a loop over a collection.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{LOOP_CONTEXT, declare_local, parent_of_kind};
use crate::jvm_syntax::java_reader::JavaReader;
use crate::typed_languages::facts::ContextFact;

impl<'tree> JavaReader<'_, 'tree> {
    /// Opens a loop. A counting loop up to a literal number has a literal source.
    pub(super) fn enter_loop(&mut self, loop_node: Node<'tree>) {
        let has_literal_source = loop_node
            .child_by_field_name("condition")
            .filter(|_| loop_node.kind() == "for_statement")
            .and_then(|condition_node| condition_node.child_by_field_name("right"))
            .is_some_and(|limit_node| limit_node.kind().ends_with("_literal"));
        let context_fact = ContextFact {
            has_literal_source,
            ..LOOP_CONTEXT
        };
        self.fact_builder.enter_context(loop_node, context_fact);
    }

    /// Declares the variable of a `for` loop over a collection, once the walk read the collection.
    pub(super) fn bind_loop_variable(&mut self, value_node: Node<'_>) {
        let Some(loop_node) = parent_of_kind(&self.open_ancestors, "enhanced_for_statement") else {
            return;
        };

        // skip every child of the loop but the collection
        let is_loop_value = loop_node
            .child_by_field_name("value")
            .is_some_and(|loop_value_node| loop_value_node.id() == value_node.id());
        let (true, Some(name_node)) = (is_loop_value, loop_node.child_by_field_name("name")) else {
            return;
        };

        // give the loop its collection. the collection runs once, before the loop
        let collection_id = self.value_of(value_node);
        self.fact_builder.set_context_receiver(collection_id);
        self.fact_builder.leave_loop_start();

        // take one element of the collection. a written type names the variable's type itself
        let element_id = self.fact_builder.element_of(collection_id);
        let written_type = self.read_optional_type(loop_node.child_by_field_name("type"));
        let variable_name = self.text(name_node);
        declare_local(&mut self.fact_builder, variable_name, written_type, element_id);
    }

    /// Moves what the first part of a counting loop reads out of the loop.
    pub(super) fn leave_loop_start(&mut self, left_node: Node<'_>) {
        let Some(loop_node) = parent_of_kind(&self.open_ancestors, "for_statement") else {
            return;
        };

        // leave the start once the walk leaves a node of the first part
        let mut cursor = loop_node.walk();
        let mut start_nodes = loop_node.children_by_field_name("init", &mut cursor);
        if start_nodes.any(|start_node| start_node.id() == left_node.id()) {
            self.fact_builder.leave_loop_start();
        }
    }
}
