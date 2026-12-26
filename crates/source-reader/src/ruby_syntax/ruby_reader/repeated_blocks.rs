//! Finds the methods of a Ruby file that run the block that they get inside a loop.

use super::{OpenNode, RubyReader};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::RubyKind;
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, Expression, NO_FACT};

/// Names the attribute of a method that runs its block inside the block of another call.
pub(in crate::ruby_syntax) const REPEATED_BLOCK: &str = "yield";

/// Names the method that goes through a list as `for` does.
pub(super) const LOOP_METHOD: &str = "each";

/// Starts the names of the methods that go through the rows of a model.
const ROW_LOOP_START: &str = "find_";

/// Limits the nodes that the search between a `yield` and its method visits.
const MAXIMUM_NODE_DEPTH: usize = 64;

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Keeps the names of the calls whose blocks hold a `yield`. The link step knows which of them repeat their block.
    /// `each(&block)` passes the method's block on to the call itself. ponytail: a `yield` in a `while` is left out, and
    /// the class of what the method yields stays unknown.
    pub(super) fn keep_repeated_block(&mut self, yield_node: &OpenNode<'tree>) {
        let function_id = self.fact_builder.current_function;
        if function_id == NO_FACT {
            return;
        }

        // go up to the method, and take each call whose block is on the way
        let mut call_names = Vec::new();
        let mut is_block_part = yield_node.kind == RubyKind::BlockArgument;
        for (node_distance, open_node) in (1..).zip(self.open_nodes.iter().rev().take(MAXIMUM_NODE_DEPTH)) {
            match open_node.kind {
                RubyKind::Method | RubyKind::SingletonMethod => break,
                RubyKind::For => call_names.push(LOOP_METHOD),
                RubyKind::Call if is_block_part => call_names.extend(self.find_repeating_name(node_distance)),
                _ => {}
            }
            is_block_part = open_node.kind == RubyKind::Block;
        }
        if call_names.is_empty() {
            return;
        }

        // write the names down as an attribute of the method
        let mut name_values = Vec::new();
        for call_name in call_names {
            let name_expression = Expression::Text(self.fact_builder.intern(call_name));
            name_values.push(self.fact_builder.share_expression(name_expression));
        }
        let argument_list = self.fact_builder.file_facts.add_list(&name_values);
        let class_name = self.fact_builder.intern(REPEATED_BLOCK);
        self.fact_builder.file_facts.attributes.push(AttributeFact {
            class_name,
            argument_list,
            target: AttributeTarget::Function(function_id),
            line: to_line_number(to_line(yield_node.node)),
        });
    }

    /// Returns the name of a call that can repeat its block, by its distance. The innermost open node has the distance
    /// one. A list that the code writes, a number and a constant with a list repeat a block only a few times.
    fn find_repeating_name(&self, call_distance: usize) -> Option<&'source str> {
        let block_call = self.find_block_call(call_distance)?;
        let call_receiver = block_call.receiver?;
        let is_written_list = match self.fact_builder.file_facts.expression(call_receiver.value) {
            _ if call_receiver.kind == RubyKind::Literal => true,
            Expression::Array(_) => true,
            Expression::ConstantName { .. } => !block_call.method_name.starts_with(ROW_LOOP_START),
            _ => false,
        };
        (!is_written_list).then_some(block_call.method_name)
    }
}
