//! Reads the loops of a Kotlin file, with the variables of a `for` loop.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{LOOP_CONTEXT, declare_local, parent_of_kind};
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_properties::list_declared_names;
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::UNKNOWN_EXPRESSION;

impl<'tree> KotlinReader<'_, 'tree> {
    /// Opens a loop.
    pub(super) fn enter_loop(&mut self, loop_node: Node<'tree>) {
        self.fact_builder.enter_context(loop_node, LOOP_CONTEXT);
    }

    /// Declares the variable of a `for` loop, once the walk read what the loop walks.
    pub(super) fn bind_loop_variable(&mut self, value_node: Node<'_>) {
        let Some(loop_node) = parent_of_kind(&self.open_ancestors, "for_statement") else {
            return;
        };

        // skip every child of the loop but the collection
        let loop_value_node = list_syntax_children(loop_node).into_iter().find(|child_node| {
            !matches!(
                child_node.kind(),
                "variable_declaration" | "multi_variable_declaration" | "annotation"
            )
        });
        if loop_value_node.is_none_or(|loop_value_node| loop_value_node.id() != value_node.id()) {
            return;
        }

        // mark a range between two literal numbers as a literal source
        let bound_nodes = list_syntax_children(value_node);
        if value_node.kind() == "range_expression"
            && bound_nodes
                .iter()
                .all(|bound_node| bound_node.kind() == "integer_literal")
        {
            self.fact_builder.set_literal_source();
        }

        // give the loop its collection. the collection runs once, before the loop
        let collection_id = self.value_of(value_node);
        self.fact_builder.set_context_receiver(collection_id);
        self.fact_builder.leave_loop_start();

        // declare the variables of the loop
        let declared_names = list_declared_names(loop_node);
        let variable_count = declared_names.len();
        for (name_node, type_node) in declared_names {
            let variable_name = self.text(name_node);
            let written_type = self.read_optional_type(type_node);

            // take one element of the collection for one variable. several variables take the element apart
            let element_id = match variable_count {
                1 => self.fact_builder.element_of(collection_id),
                _ => UNKNOWN_EXPRESSION,
            };
            declare_local(&mut self.fact_builder, variable_name, written_type, element_id);
        }
    }
}
