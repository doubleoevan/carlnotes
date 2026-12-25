//! Finds what the code around a lambda gives the parameters that the lambda writes without a type. Only a read of
//! package uses asks, because most settings of a package stand inside such a lambda.

use super::values::is_creation;
use super::{CSharpReader, OpenNode};
use crate::csharp_syntax::CREATION_NAME;
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, to_field};
use crate::typed_languages::facts::{Expression, FactId, LambdaParameterPosition, NO_FACT, UNKNOWN_EXPRESSION};

/// Limits the arguments before a lambda. No method of a package takes a lambda after so many.
const MAXIMUM_EARLIER_ARGUMENTS: usize = 64;

/// Holds what takes a lambda: a call, a creation, or an event or a member that the code sets.
struct LambdaCall {
    /// Marks the value that has the called method, the event or the member.
    receiver: FactId,
    /// Marks the name of the method, of the event or of the member.
    member_name: FactId,
    /// Marks the first written type between the angle brackets of a call.
    type_argument: FactId,
    /// Says which argument of the call the lambda is.
    lambda_argument: LambdaArgument,
}

/// Says which argument of a call a lambda is.
#[derive(Clone, Copy)]
struct LambdaArgument {
    /// Counts the arguments before the lambda. An argument with a name has the highest number.
    earlier_argument_count: usize,
    /// Marks the written name of the argument, or nothing.
    name: FactId,
}

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Returns the value of a lambda's parameter by the number of parameters before it.
    pub(super) fn find_lambda_input(&mut self, earlier_parameter_count: usize) -> FactId {
        // a lambda with one parameter can leave the parentheses out
        let (lambda_position, parameter_count) = match self.open_nodes.as_slice() {
            [.., list_node] if list_node.kind == CSharpKind::ParameterList => (
                self.open_nodes.len().saturating_sub(2),
                list_node.node.named_child_count(),
            ),
            outer_nodes => (outer_nodes.len().saturating_sub(1), 1),
        };
        let Some(lambda_call) = self.find_lambda_call(lambda_position) else {
            return UNKNOWN_EXPRESSION;
        };
        let to_small_count = |parameter_count: usize| u8::try_from(parameter_count).unwrap_or(u8::MAX);
        self.fact_builder.add_expression(Expression::LambdaInput {
            receiver_id: lambda_call.receiver,
            member_name: lambda_call.member_name,
            type_argument: lambda_call.type_argument,
            parameter_position: LambdaParameterPosition {
                earlier_argument_count: to_small_count(lambda_call.lambda_argument.earlier_argument_count),
                argument_name: lambda_call.lambda_argument.name,
                earlier_parameter_count: to_small_count(earlier_parameter_count),
                parameter_count: to_small_count(parameter_count),
            },
        })
    }

    /// Finds what takes the lambda at an index among the open nodes.
    fn find_lambda_call(&mut self, lambda_position: usize) -> Option<LambdaCall> {
        let [.., outer_node, holder_node] = self.open_nodes.get(..lambda_position)? else {
            return None;
        };
        let (outer_node, holder_node) = (*outer_node, *holder_node);

        // the lambda is an argument of a call or of a new object, or the value of a member
        match holder_node.kind {
            CSharpKind::Argument if outer_node.kind == CSharpKind::Invocation => {
                let lambda_argument = self.read_lambda_argument(&outer_node, &holder_node)?;
                self.read_lambda_call(&outer_node, lambda_argument)
            }
            CSharpKind::Argument if is_creation(outer_node.kind) => Some(LambdaCall {
                lambda_argument: self.read_lambda_argument(&outer_node, &holder_node)?,
                receiver: self.read_enclosing_creation(&outer_node),
                member_name: self.fact_builder.intern(CREATION_NAME),
                type_argument: NO_FACT,
            }),
            CSharpKind::Assignment => self.read_lambda_owner(&holder_node, &outer_node),
            _ => None,
        }
    }

    /// Reads which argument of a call or a creation a lambda is. An argument with a name can skip parameters, so
    /// nothing is counted before it.
    fn read_lambda_argument(
        &mut self,
        outer_node: &OpenNode<'tree>,
        argument_node: &OpenNode<'tree>,
    ) -> Option<LambdaArgument> {
        if let Some(name_node) = to_field(argument_node.node, CSHARP_FIELDS.name) {
            return Some(LambdaArgument {
                earlier_argument_count: usize::MAX,
                name: self.fact_builder.intern(self.node_text(name_node)),
            });
        }

        // count the arguments before the lambda
        let earlier_children = self
            .child_readings
            .get(outer_node.first_child..argument_node.first_child);
        let earlier_children = earlier_children.unwrap_or_default().iter();
        let earlier_arguments = earlier_children.filter(|child_reading| child_reading.kind == CSharpKind::Argument);
        let earlier_argument_count = earlier_arguments.take(MAXIMUM_EARLIER_ARGUMENTS).count();
        (earlier_argument_count < MAXIMUM_EARLIER_ARGUMENTS).then_some(LambdaArgument {
            earlier_argument_count,
            name: NO_FACT,
        })
    }

    /// Reads the call that takes a lambda.
    fn read_lambda_call(&mut self, call_node: &OpenNode<'tree>, lambda_argument: LambdaArgument) -> Option<LambdaCall> {
        let called_child = *self.child_readings.get(call_node.first_child)?;
        let called_name = self.read_called_name(called_child)?;

        // a call on a type, such as `Parallel.ForEach(orders, …)`, gets its list before the lambda
        let first_argument = self.child_readings.get(call_node.first_child + 1).copied();
        let first_argument = first_argument.filter(|child_reading| child_reading.kind == CSharpKind::Argument);
        let (receiver_value, earlier_argument_count) = match first_argument {
            Some(first_argument) if self.is_called_on_type(called_child.node) => (
                first_argument.value,
                lambda_argument.earlier_argument_count.saturating_sub(1),
            ),
            _ => (called_name.receiver, lambda_argument.earlier_argument_count),
        };
        Some(LambdaCall {
            receiver: receiver_value,
            member_name: called_name.name,
            type_argument: called_name.type_argument,
            lambda_argument: LambdaArgument {
                earlier_argument_count,
                ..lambda_argument
            },
        })
    }

    /// Reads the event or the member that gets a lambda, as in `consumer.Received += (sender, delivery) => …` or
    /// between the braces of a new object.
    fn read_lambda_owner(
        &mut self,
        assignment_node: &OpenNode<'tree>,
        outer_node: &OpenNode<'tree>,
    ) -> Option<LambdaCall> {
        let left_child = *self.child_readings.get(assignment_node.first_child)?;
        let (receiver_value, member_name) = match left_child.kind {
            CSharpKind::MemberAccess | CSharpKind::MemberBinding => (left_child.value, left_child.name),
            CSharpKind::Name => {
                let receiver_value = if is_creation(outer_node.kind) {
                    self.read_enclosing_creation(outer_node)
                } else {
                    self.fact_builder.own_expression()
                };
                (
                    receiver_value,
                    self.fact_builder.intern(self.node_text(left_child.node)),
                )
            }
            _ => return None,
        };
        Some(LambdaCall {
            receiver: receiver_value,
            member_name,
            type_argument: NO_FACT,
            lambda_argument: LambdaArgument {
                earlier_argument_count: 0,
                name: NO_FACT,
            },
        })
    }

    /// Returns the value of a new object whose creation the walk is still inside of.
    fn read_enclosing_creation(&mut self, creation_node: &OpenNode<'tree>) -> FactId {
        let node_offset = creation_node.node.start_byte();
        let known_creation = self
            .lambda_creation
            .filter(|(kept_offset, _)| *kept_offset == node_offset);
        if let Some((_, object_value)) = known_creation {
            return object_value;
        }

        // read the type of the object once
        let written_type = self.read_declared_type(creation_node);
        let new_object = self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
        self.lambda_creation = Some((node_offset, new_object));
        new_object
    }
}
