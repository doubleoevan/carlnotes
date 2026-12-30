//! Finds the type that the code around a value expects. A value can leave its type out, as in `let order: Order =
//! .init(id: id)`, and a closure gets the types of its parameters from the function that takes it.

use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::argument_labels::ANY_LABEL;
use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::SwiftKind;
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode};
use crate::swift_syntax::value_lists::ADDED_VALUE_NAME;
use crate::typed_languages::facts::{
    ARRAY_TYPE_NAME, Expression, FactId, LambdaParameterPosition, NO_FACT, UNKNOWN_EXPRESSION,
};

/// Starts the statement that gives the result of a function.
const RETURN_WORD: &str = "return";

/// Says which type the code around a value expects.
#[derive(Clone, Copy)]
pub(super) enum ExpectedType {
    /// Marks a type that the code writes.
    Written(FactId),
    /// Marks a value of the type.
    Value(FactId),
    /// Marks a value to which an operator adds one of the type.
    Added(FactId),
    /// Holds a type that nothing says.
    Unknown,
}

/// Holds an argument of a call: the function that takes it, its label and the number of arguments before it.
#[derive(Clone, Copy)]
pub(super) struct FunctionArgument {
    /// Marks the value or the type that has the function.
    receiver_id: FactId,
    /// Holds the function's name.
    function_name: FactId,
    /// Holds the label of the value.
    argument_name: FactId,
    /// Counts the values before this one.
    earlier_argument_count: u8,
}

impl FunctionArgument {
    /// Stands for a value that has the type of the function's parameter. A count of a closure's parameters stands for
    /// what the function gives one of them.
    pub(super) fn to_input(self, earlier_parameter_count: u8, parameter_count: u8) -> Expression {
        Expression::LambdaInput {
            receiver_id: self.receiver_id,
            member_name: self.function_name,
            type_argument: NO_FACT,
            parameter_position: LambdaParameterPosition {
                earlier_argument_count: self.earlier_argument_count,
                argument_name: self.argument_name,
                earlier_parameter_count,
                parameter_count,
            },
        }
    }
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Finds the type that the code expects right inside the first open nodes.
    pub(super) fn find_expected_type(&mut self, outer_count: usize) -> ExpectedType {
        let mut is_item = false;
        for node_index in (0..outer_count).rev() {
            let Some(outer_node) = self.open_nodes.get(node_index).copied() else {
                break;
            };
            let expected_type = match outer_node.kind {
                // these have the type of a value inside them
                SwiftKind::Wrapper | SwiftKind::Coalesce | SwiftKind::Choice | SwiftKind::Tuple => continue,

                // two sides of an operator most often have one type, as in `order.total > .minimum(for: order)`
                SwiftKind::Operation | SwiftKind::Sum | SwiftKind::Range => {
                    self.find_left_type(node_index, &outer_node)
                }
                SwiftKind::List if !is_item => {
                    is_item = true;
                    continue;
                }
                SwiftKind::Variables => ExpectedType::Written(self.find_open_variable(&outer_node).1),
                SwiftKind::Assignment => self.find_target_type(&outer_node),
                SwiftKind::Argument => self.find_parameter_type(node_index, &outer_node),
                SwiftKind::Function | SwiftKind::Initializer | SwiftKind::Subscript => {
                    self.find_default_type(node_index + 1)
                }

                // a function with one expression returns it
                SwiftKind::Scope if outer_node.node.named_child_count() == 1 => self.find_result_type(node_index, true),
                SwiftKind::Other if self.node_text(outer_node.node).starts_with(RETURN_WORD) => {
                    self.find_result_type(node_index, false)
                }
                _ => ExpectedType::Unknown,
            };

            // a value inside a list has the type of the list's items
            return if is_item {
                self.find_item_type(expected_type)
            } else {
                expected_type
            };
        }
        ExpectedType::Unknown
    }

    /// Returns the value that stands for the type that the code expects right inside the first open nodes, or a value of
    /// no known type.
    pub(super) fn find_expected_owner(&mut self, outer_count: usize) -> FactId {
        match self.find_expected_type(outer_count) {
            ExpectedType::Written(written_type) if written_type != NO_FACT => {
                let type_name = self.fact_builder.file_facts.to_written_name(written_type);
                self.fact_builder.share_expression(Expression::TypeName(type_name))
            }

            // a member with no name stands for the type of the value
            ExpectedType::Value(expected_value) => self.fact_builder.share_expression(Expression::Member {
                receiver_id: expected_value,
                member_name: NO_FACT,
            }),
            ExpectedType::Added(left_value) => {
                let member_name = self.fact_builder.intern(ADDED_VALUE_NAME);
                self.fact_builder.share_expression(Expression::Member {
                    receiver_id: left_value,
                    member_name,
                })
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns the type of the value before an operator, for a value after it.
    fn find_left_type(&self, node_index: usize, operation_node: &OpenNode<'tree>) -> ExpectedType {
        let inner_node = self.open_nodes.get(node_index + 1);
        let is_after_operator =
            inner_node.is_some_and(|inner_node| inner_node.first_child > operation_node.first_child);
        let left_child = self.child_readings.get(operation_node.first_child);
        let left_value = left_child
            .filter(|_| is_after_operator)
            .map_or(UNKNOWN_EXPRESSION, |left_child| left_child.value);

        // a value that the code can't show has no type. `date + 60` adds a number to a date
        match operation_node.kind {
            _ if left_value == UNKNOWN_EXPRESSION => ExpectedType::Unknown,
            SwiftKind::Sum => ExpectedType::Added(left_value),
            _ => ExpectedType::Value(left_value),
        }
    }

    /// Returns the type of the parameter that an open node is the default value of.
    fn find_default_type(&self, node_index: usize) -> ExpectedType {
        let default_type = self
            .open_nodes
            .get(node_index)
            .and_then(|default_node| self.default_types.get(&default_node.node.id()));
        // Use the written type when the parameter supplies one.
        default_type.map_or(ExpectedType::Unknown, |written_type| {
            ExpectedType::Written(*written_type)
        })
    }

    /// Returns the type of one item of a list.
    fn find_item_type(&mut self, list_type: ExpectedType) -> ExpectedType {
        match list_type {
            ExpectedType::Written(written_type) => {
                let list_name = self.fact_builder.intern(ARRAY_TYPE_NAME);

                // an array has one argument, the type of its items
                let written_types = &self.fact_builder.file_facts.written_types;
                let list_fact = written_types
                    .get(written_type as usize)
                    .filter(|list_fact| list_fact.name == list_name);
                // Carry a known element type into the list expression.
                let item_type = list_fact.and_then(|list_fact| list_fact.arguments.first().copied());
                item_type.map_or(ExpectedType::Unknown, ExpectedType::Written)
            }
            ExpectedType::Value(list_value) | ExpectedType::Added(list_value) => {
                ExpectedType::Value(self.fact_builder.element_of(list_value))
            }
            ExpectedType::Unknown => ExpectedType::Unknown,
        }
    }

    /// Finds the type of what gets a new value.
    fn find_target_type(&mut self, assignment_node: &OpenNode<'tree>) -> ExpectedType {
        let Some(target_child) = self.child_readings.get(assignment_node.first_child).copied() else {
            return ExpectedType::Unknown;
        };
        let target_value = self.read_callee_value(target_child);

        // a target that the code can't show has no type
        if target_value == UNKNOWN_EXPRESSION {
            ExpectedType::Unknown
        } else {
            ExpectedType::Value(target_value)
        }
    }

    /// Finds the type of the parameter that takes a value of a call.
    fn find_parameter_type(&mut self, argument_index: usize, argument_node: &OpenNode<'tree>) -> ExpectedType {
        let argument_name = self.find_argument_label(argument_node);
        let function_argument = argument_index
            .checked_sub(1)
            .and_then(|call_index| self.find_function_argument(call_index, argument_name, argument_node.first_child));

        // the function's own parameter shows the type
        function_argument.map_or(ExpectedType::Unknown, |function_argument| {
            ExpectedType::Value(self.fact_builder.share_expression(function_argument.to_input(0, 0)))
        })
    }

    /// Returns the label of the value that an open argument holds.
    pub(super) fn find_argument_label(&self, argument_node: &OpenNode<'tree>) -> &'source str {
        let first_child = self.child_readings.get(argument_node.first_child);
        first_child
            .filter(|child_reading| child_reading.kind == SwiftKind::ArgumentLabel)
            .map_or(ANY_LABEL, |label_child| label_child.text)
    }

    /// Finds the function that takes one of the read children as its argument.
    pub(super) fn find_function_argument(
        &mut self,
        call_index: usize,
        argument_name: &str,
        argument_position: usize,
    ) -> Option<FunctionArgument> {
        let call_node = self.open_nodes.get(call_index).copied()?;
        if !matches!(call_node.kind, SwiftKind::Call | SwiftKind::Construction) {
            return None;
        }

        // find the function that the call names
        let callee_child = self.child_readings.get(call_node.first_child).copied()?;
        if self.is_element_read(callee_child.node) {
            return None;
        }
        let (receiver_id, function_name) = self.find_called_function(callee_child, call_node.kind)?;
        let earlier_count = argument_position.saturating_sub(call_node.first_child + 1);
        Some(FunctionArgument {
            receiver_id,
            function_name: self.fact_builder.intern(function_name),
            argument_name: self.fact_builder.intern(argument_name),
            earlier_argument_count: u8::try_from(earlier_count).unwrap_or(u8::MAX),
        })
    }

    /// Finds the value or the type that has a called function, with the function's name. A call of a type calls one of
    /// its initializers.
    fn find_called_function(
        &mut self,
        callee_child: ChildReading<'source, 'tree>,
        call_kind: SwiftKind,
    ) -> Option<(FactId, &'source str)> {
        let is_on_type = matches!(
            self.fact_builder.file_facts.expression(callee_child.value),
            Expression::TypeName(_)
        );
        let is_type = match callee_child.kind {
            SwiftKind::Name => is_type_text(callee_child.text),
            SwiftKind::Member => {
                is_on_type && (callee_child.text == INITIALIZER_NAME || is_type_text(callee_child.text))
            }
            _ => call_kind == SwiftKind::Construction,
        };
        if is_type {
            let dotted_name = self.to_dotted_name(callee_child.node);
            let type_name = dotted_name.strip_suffix(".init").unwrap_or(&dotted_name);
            if self.find_type_parameter(type_name).is_some() {
                return None;
            }

            // the call of a type leads to its initializer
            let full_name = self.to_full_type_name(type_name);
            let type_name = self.fact_builder.intern(&full_name);
            let type_value = self.fact_builder.share_expression(Expression::TypeName(type_name));
            return Some((type_value, INITIALIZER_NAME));
        }
        match callee_child.kind {
            // a local function says nothing about its parameters
            SwiftKind::Name => {
                let function_name = self.fact_builder.intern(callee_child.text);
                let is_local = self.fact_builder.find_bound_value(function_name).is_some();
                (!is_local).then(|| (self.fact_builder.own_expression(), callee_child.text))
            }
            // the value of `.placeholder` is the type that has the function
            SwiftKind::Member | SwiftKind::SignedValue if callee_child.value != UNKNOWN_EXPRESSION => {
                Some((callee_child.value, callee_child.text))
            }
            _ => None,
        }
    }

    /// Finds the type of what the function around a statement returns. A statement that is no `return` counts only
    /// right inside the function.
    fn find_result_type(&mut self, statement_index: usize, is_right_inside: bool) -> ExpectedType {
        for node_index in (0..statement_index).rev() {
            let Some(outer_node) = self.open_nodes.get(node_index).copied() else {
                break;
            };

            // stop at the code that gets the returned value
            match outer_node.kind {
                SwiftKind::Function | SwiftKind::Subscript => {
                    let current_function = self.fact_builder.current_function as usize;
                    let function_fact = self.fact_builder.file_facts.functions.get(current_function);
                    let return_type = function_fact.map_or(NO_FACT, |function_fact| function_fact.return_type);
                    return ExpectedType::Written(return_type);
                }

                // the code after the name of a property returns the property's value
                SwiftKind::ComputedValue => {
                    let variables_node = node_index
                        .checked_sub(1)
                        .and_then(|index| self.open_nodes.get(index).copied());
                    if let Some(variables_node) = variables_node.filter(|outer| outer.kind == SwiftKind::Variables) {
                        return ExpectedType::Written(self.find_open_variable(&variables_node).1);
                    }
                }
                SwiftKind::Closure | SwiftKind::Initializer | SwiftKind::Deinitializer => break,
                _ if is_right_inside => break,
                _ => {}
            }
        }
        ExpectedType::Unknown
    }
}
