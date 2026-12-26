//! Gives each target of an assignment such as `rental, total = row` its part of the value.

use tree_sitter::Node;

use super::RubyReader;
use crate::ruby_syntax::node_kinds::{RubyKind, to_ruby_kind};
use crate::syntax_tree::list_syntax_children;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, UNKNOWN_EXPRESSION};

/// Names the call that limits a query.
const LIMIT_METHOD: &str = "limit";

/// Names the method of Pagy that returns a page and its rows. Older versions have others with a longer name.
const PAGING_METHOD: &str = "pagy";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Gives each target of `rental, total = row` its part of the value.
    pub(super) fn assign_targets(&mut self, first_targets: Node<'tree>, first_value: FactId) {
        let mut waiting_targets = vec![(first_targets, first_value)];
        while let Some((targets_node, assigned_value)) = waiting_targets.pop() {
            let target_nodes = list_syntax_children(targets_node);
            let part_values = self.list_assigned_values(assigned_value, target_nodes.len());

            // assign each part to its target. targets in brackets wait for their turn
            for (target_node, part_value) in target_nodes.into_iter().zip(part_values) {
                match to_ruby_kind(target_node) {
                    RubyKind::Identifier => self.assign_variable(self.node_text(target_node), part_value),
                    RubyKind::InstanceVariable => self.assign_instance_variable(target_node, part_value),
                    RubyKind::AssignmentTargets => waiting_targets.push((target_node, part_value)),
                    _ => {}
                }
            }
        }
    }

    /// Lists the parts of a value for several targets: the items of a written list of the same length, or elements of
    /// the value.
    fn list_assigned_values(&mut self, assigned_value: FactId, target_count: usize) -> Vec<FactId> {
        if let Expression::Array(item_list) = self.fact_builder.file_facts.expression(assigned_value) {
            let (item_pairs, _) = self.fact_builder.file_facts.list_values(item_list).as_chunks::<2>();
            if item_pairs.len() == target_count {
                return item_pairs.iter().map(|[_, item_value]| *item_value).collect();
            }
        }

        // take the second part of `pagy(rentals)` for the page of rows
        if let Some(paged_query) = self.read_paged_query(assigned_value) {
            return vec![UNKNOWN_EXPRESSION, paged_query];
        }

        // take any element for each target
        let add_element_value = |_| {
            self.fact_builder
                .add_value_part(Expression::Element(assigned_value), assigned_value)
        };
        (0..target_count).map(add_element_value).collect()
    }

    /// Returns the query of `pagy(rentals, limit: 20)` with a limit. Pagy returns its page first and the rows of the
    /// query second.
    fn read_paged_query(&mut self, assigned_value: FactId) -> Option<FactId> {
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = self.fact_builder.file_facts.expression(assigned_value)
        else {
            return None;
        };

        // expect a call of the own object
        let calls_own_object = matches!(
            self.fact_builder.file_facts.expression(object_value),
            Expression::OwnObject(_)
        );
        if !calls_own_object || !self.fact_builder.name_text(method_name).starts_with(PAGING_METHOD) {
            return None;
        }

        // take the last argument that is no option and no name of a kind of page
        let file_facts = &self.fact_builder.file_facts;
        let mut last_arguments = file_facts.list_values(argument_list).iter().rev();
        let is_page_option =
            |argument_value| matches!(argument_value, Expression::NamedArgument { .. } | Expression::Text(_));
        let paged_query =
            last_arguments.find(|argument_value| !is_page_option(file_facts.expression(**argument_value)));

        // limit the query without a call of its own in the code
        let limited_query = Expression::Call {
            object_value: *paged_query?,
            method_name: self.fact_builder.intern(LIMIT_METHOD),
            argument_list: EMPTY_LIST,
        };
        Some(self.fact_builder.add_expression(limited_query))
    }
}
