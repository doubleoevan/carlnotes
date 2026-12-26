//! Writes down the arrays that Ruby makes of other values by itself. `late + open` and `flat_map(&:bikes)` ask each value
//! for its array, and a relation runs its query there.

use tree_sitter::Node;

use super::RubyReader;
use super::open_nodes::{ChildReading, OpenNode};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, to_field};
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId};

/// Names the method by which Ruby asks a value for its array.
pub(crate) const ARRAY_METHOD: &str = "to_ary";

/// Lists the methods that join the arrays which their block returns.
const JOINING_METHODS: [&str; 2] = ["collect_concat", "flat_map"];

/// Lists the methods that return an array of what their block returns.
const COLLECTING_METHODS: [&str; 3] = ["collect", "filter_map", "map"];

/// Starts an argument that takes the pairs out of a hash.
const HASH_SPLAT_SIGN: &str = "**";

impl<'tree> RubyReader<'_, 'tree> {
    /// Returns a value as the array that Ruby makes of it. Only what a call returns can be a relation.
    pub(super) fn read_array_value(&mut self, given_value: FactId, value_node: Node<'tree>) -> FactId {
        let given_expression = self.fact_builder.file_facts.expression(given_value);
        if !self.loads_arrays || !matches!(given_expression, Expression::Call { .. }) {
            return given_value;
        }

        // write the call down at the line of the value
        let method_name = self.fact_builder.intern(ARRAY_METHOD);
        self.add_named_call(
            given_value,
            method_name,
            EMPTY_LIST,
            to_line_number(to_line(value_node)),
        )
    }

    /// Returns what `*rental.bikes` gives the list around it. `**options` gives a hash, which has no array.
    pub(super) fn read_splat(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let given_value = self.last_value(child_readings);
        let is_hash = self.node_text(open_node.node).starts_with(HASH_SPLAT_SIGN);
        let list_value = if is_hash {
            given_value
        } else {
            self.read_array_value(given_value, open_node.node)
        };

        // mark the items as a part of the outer list
        self.fact_builder
            .add_value_part(Expression::Spread(list_value), list_value)
    }

    /// Returns what a block gives the call around it. A call such as `flat_map` asks for the array of the value.
    pub(super) fn read_block_result(&mut self, returned_value: FactId, value_node: Node<'tree>) -> FactId {
        let outer_node = self.open_nodes.last();
        let method_node = outer_node.and_then(|call_node| to_field(call_node.node, RUBY_FIELDS.method));
        match method_node {
            Some(method_node) if JOINING_METHODS.contains(&self.node_text(method_node)) => {
                self.read_array_value(returned_value, value_node)
            }
            _ => returned_value,
        }
    }

    /// Asks for each array that `rentals.map(&:bikes).flatten` joins, in the block that returns it.
    pub(super) fn flatten_block_results(&mut self, collected_value: FactId, flatten_node: Node<'tree>) {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::Call {
            method_name,
            argument_list,
            ..
        } = file_facts.expression(collected_value)
        else {
            return;
        };

        // take what the block of `map` returns
        let last_argument = file_facts.list_values(argument_list).last();
        let block_value = last_argument.map(|argument_value| file_facts.expression(*argument_value));
        let Some(Expression::Closure(closure_id)) = block_value else {
            return;
        };

        // go on only if the method returns an array of these values
        let Some(block_context) = file_facts.contexts.get(closure_id as usize) else {
            return;
        };
        if !COLLECTING_METHODS.contains(&self.fact_builder.name_text(method_name)) {
            return;
        }

        // write the call down inside the block, which runs for each item
        let returned_value = block_context.returned_value;
        let outer_context = std::mem::replace(&mut self.fact_builder.current_context, closure_id);
        let array_value = self.read_array_value(returned_value, flatten_node);
        self.fact_builder.current_context = outer_context;
        self.fact_builder.set_closure_result(closure_id, array_value);
    }
}
