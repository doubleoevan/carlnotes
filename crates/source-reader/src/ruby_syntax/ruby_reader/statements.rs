//! Reads the statements of a Ruby file: loops, branches and returned values.

use tree_sitter::Node;

use super::assignments::KEEPING_OPERATOR;
use super::condition_checks::MAXIMUM_CONDITION_DEPTH;
use super::repeated_blocks::LOOP_METHOD;
use super::{ChildReading, OpenNode, RubyReader, find_child};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{list_syntax_children, to_line};
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, ContextKind, EMPTY_LIST, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION,
};

/// Marks a condition that holds in few rounds of a loop, as `count % 100 == 0` does.
const COUNTING_SIGN: &str = "%";

/// Ends the name of a column that counts the rows of a relation.
const COUNT_ENDING: &str = "_count";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Opens the loop or the branch that a node is the code of.
    pub(super) fn enter_code_part(&mut self, open_node: &OpenNode<'tree>) {
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };
        let field_number = open_node.field;
        self.enter_checked_code(&outer_node, field_number);

        // open the branch of a condition
        match outer_node.kind {
            RubyKind::If | RubyKind::IfModifier => {
                if field_number == RUBY_FIELDS.condition {
                    return;
                }

                // an `else` opens its own branch
                if open_node.kind != RubyKind::Else {
                    self.scoped_variables.open_block();
                }
                if field_number != RUBY_FIELDS.alternative && self.has_counting_condition(outer_node.node) {
                    self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
                }
            }

            // open the code of a loop
            RubyKind::While | RubyKind::WhileModifier if field_number == RUBY_FIELDS.body => {
                self.scoped_variables.open_block();
                self.fact_builder
                    .open_context(ContextKind::ConditionLoop, UNKNOWN_EXPRESSION);
            }
            RubyKind::For if field_number == RUBY_FIELDS.body => self.enter_loop_code(&outer_node),

            // keep a value that the object already has, which runs the code once
            RubyKind::OperatorAssignment if field_number == RUBY_FIELDS.right => {
                if self.keeps_earlier_value(outer_node.node) {
                    self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
                }
            }

            // open the side of an `or` that follows a counted column
            RubyKind::Binary if field_number == RUBY_FIELDS.right => {
                if self.follows_counted_column(outer_node.node) {
                    self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
                }
            }
            RubyKind::Class | RubyKind::Module if field_number == RUBY_FIELDS.body => self.enter_type_body(),
            RubyKind::SingletonClass if field_number == RUBY_FIELDS.body => {
                self.code_context.declares_class_methods = true;
            }
            _ => {}
        }
    }

    /// Opens the code of a `for` and gives its variables an item of the list.
    fn enter_loop_code(&mut self, loop_node: &OpenNode<'tree>) {
        let loop_children = self.child_readings[loop_node.first_child_index..].to_vec();
        let Some(list_child) = find_child(&loop_children, RUBY_FIELDS.value) else {
            return;
        };
        let list_value = self.child_value(list_child);
        let loop_line = to_line_number(to_line(list_child.node));

        // give the item to the name, or its parts to the names
        self.scoped_variables.open_block();
        let item_value = self.open_item_loop(list_value, loop_line);
        let Some(pattern_child) = find_child(&loop_children, RUBY_FIELDS.pattern) else {
            return;
        };
        match pattern_child.kind {
            RubyKind::Identifier => self.assign_variable(self.node_text(pattern_child.node), item_value),
            RubyKind::AssignmentTargets => self.assign_targets(pattern_child.node, item_value),
            _ => {}
        }
    }

    /// Opens a loop over a list and returns its item.
    pub(super) fn open_item_loop(&mut self, list_value: FactId, loop_line: u32) -> FactId {
        // read the list as `each` does. a query runs here, outside the loop
        if list_value > CONSTANT_EXPRESSION {
            let list_read_call = Expression::Call {
                object_value: list_value,
                method_name: self.fact_builder.intern(LOOP_METHOD),
                argument_list: EMPTY_LIST,
            };
            self.fact_builder.add_call(list_read_call, loop_line);
        }
        self.fact_builder.open_context(ContextKind::ItemLoop, list_value);
        self.fact_builder
            .add_value_part(Expression::ItemOf(list_value), list_value)
    }

    /// Says whether the condition of an `if` counts the rounds of a loop. A list such as `%w[late open]` counts none.
    fn has_counting_condition(&self, branch_node: Node<'tree>) -> bool {
        let Some(condition_node) = to_field(branch_node, RUBY_FIELDS.condition) else {
            return false;
        };
        let has_counting_sign = self.node_text(condition_node).contains(COUNTING_SIGN);
        has_counting_sign && self.counts_rounds(condition_node, MAXIMUM_CONDITION_DEPTH)
    }

    /// Says whether a part of a condition is an operation that counts.
    fn counts_rounds(&self, condition_node: Node<'tree>, remaining_depth: usize) -> bool {
        self.read_operator_text(condition_node) == COUNTING_SIGN
            || remaining_depth > 0
                && list_syntax_children(condition_node)
                    .into_iter()
                    .any(|part_node| self.counts_rounds(part_node, remaining_depth - 1))
    }

    /// Says whether an assignment only sets a property that has no value yet, as `@shop ||= find_shop` does.
    fn keeps_earlier_value(&self, assignment_node: Node<'tree>) -> bool {
        let operator_node = to_field(assignment_node, RUBY_FIELDS.operator);
        let target_node = to_field(assignment_node, RUBY_FIELDS.left);
        operator_node.is_some_and(|operator_node| self.node_text(operator_node) == KEEPING_OPERATOR)
            && target_node.is_some_and(|target_node| to_ruby_kind(target_node) == RubyKind::InstanceVariable)
    }

    /// Says whether an operation asks a column that counts rows first, as `bikes_count || bikes.count` does.
    fn follows_counted_column(&self, operation_node: Node<'tree>) -> bool {
        matches!(self.read_operator_text(operation_node), "||" | "or")
            && to_field(operation_node, RUBY_FIELDS.left)
                .is_some_and(|left_node| self.node_text(left_node).ends_with(COUNT_ENDING))
    }

    /// Returns the value of a list of statements: the last one, or what a `rescue` gives in its place.
    pub(super) fn read_body(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut statement_children = child_readings.iter().rev();
        let last_statement = statement_children.find(|child_reading| {
            !matches!(
                child_reading.kind,
                RubyKind::Rescue | RubyKind::Else | RubyKind::Ensure | RubyKind::HeredocBody
            )
        });
        let body_value = last_statement.map_or(CONSTANT_EXPRESSION, |child_reading| self.child_value(child_reading));

        // add what each `rescue` gives. most give a fixed value, which says nothing about the first one
        let mut possible_values = vec![body_value];
        for child_reading in child_readings {
            if child_reading.kind == RubyKind::Rescue && child_reading.value > CONSTANT_EXPRESSION {
                possible_values.push(child_reading.value);
            }
        }
        self.join_branch_values(&possible_values)
    }

    /// Returns the value of an `if`, a `case` or a value with a `rescue`: what one of its branches gives.
    pub(super) fn read_branches(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut branch_values = Vec::new();

        // leave out the conditions
        for child_reading in child_readings {
            let is_condition = child_reading.field == RUBY_FIELDS.condition || child_reading.field == RUBY_FIELDS.value;
            if !is_condition {
                branch_values.push(self.child_value(child_reading));
            }
        }
        self.join_branch_values(&branch_values)
    }

    /// Returns one value for the values of branches. Values that say nothing need no choice.
    fn join_branch_values(&mut self, branch_values: &[FactId]) -> FactId {
        if branch_values
            .iter()
            .any(|branch_value| *branch_value > CONSTANT_EXPRESSION)
        {
            return self.fact_builder.add_choice(branch_values);
        }

        // keep a constant if each branch gives one
        let mut branch_values = branch_values.iter();
        match branch_values.all(|branch_value| *branch_value == CONSTANT_EXPRESSION) {
            true => CONSTANT_EXPRESSION,
            false => UNKNOWN_EXPRESSION,
        }
    }

    /// Reads the value that a `return` gives the method around it.
    pub(super) fn read_return(&mut self, child_readings: &[ChildReading<'tree>]) {
        let function_id = self.fact_builder.current_function;
        if function_id == NO_FACT {
            return;
        }
        let returned_value = match child_readings {
            [] => CONSTANT_EXPRESSION,
            [value_child] => self.child_value(value_child),
            _ => UNKNOWN_EXPRESSION,
        };
        self.fact_builder.add_returned_value(function_id, returned_value);
    }
}
