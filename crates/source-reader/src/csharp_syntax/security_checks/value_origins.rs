//! Says where a value of a C# file comes from, and what kind of value it is.

use super::SecurityReader;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{
    Expression, FactId, FirstArgumentKind, NO_FACT, OperationKind, TextKind, to_operation_index,
};
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Names the type of a text.
const TEXT_TYPE_NAME: &str = "string";

/// Limits the steps from a value to the value that it starts as.
const MAXIMUM_START_STEPS: usize = 32;

/// Says what yields a value.
#[derive(Clone, Copy, Debug)]
pub(super) enum ValueOrigin<'link> {
    /// Reads a member of a value.
    Member {
        /// Marks the value before the member's name.
        receiver_value: FactId,
        /// Marks the member's name.
        member_name: FactId,
    },
    /// Calls a method.
    Call(OriginCall<'link>),
    /// Creates an object with these arguments.
    Construction(&'link [FactId]),
    /// Is no operation.
    Other(Expression),
}

/// Holds the call that yields a value.
#[derive(Clone, Copy, Debug)]
pub(super) struct OriginCall<'link> {
    /// Marks the value before the called name.
    pub(super) receiver: FactId,
    /// Marks the called name.
    pub(super) name: FactId,
    /// Lists the arguments.
    pub(super) arguments: &'link [FactId],
    /// Marks a call with no value before the called name.
    pub(super) is_bare: bool,
    /// Marks a call that names a type between its angle brackets.
    pub(super) has_type_argument: bool,
    /// Marks a call whose first argument is a lambda.
    pub(super) has_leading_lambda: bool,
}

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Returns what yields a value.
    pub(super) fn find_value_origin(&self, checked_value: FactId) -> ValueOrigin<'link> {
        let file_facts = self.file_typing.file_facts();
        let value_operation =
            to_operation_index(checked_value).and_then(|operation_index| file_facts.operations.get(operation_index));
        if let Some(operation_fact) = value_operation {
            let argument_values = file_facts.list_arguments(operation_fact);
            return match operation_fact.kind {
                OperationKind::Construct => ValueOrigin::Construction(argument_values),
                OperationKind::Call | OperationKind::BareCall => ValueOrigin::Call(OriginCall {
                    receiver: operation_fact.receiver,
                    name: operation_fact.name,
                    arguments: argument_values,
                    is_bare: operation_fact.kind == OperationKind::BareCall,
                    has_type_argument: operation_fact.type_argument != NO_FACT,
                    has_leading_lambda: operation_fact.first_argument_kind == FirstArgumentKind::Lambda,
                }),
                OperationKind::Read | OperationKind::Write => ValueOrigin::Member {
                    receiver_value: operation_fact.receiver,
                    member_name: operation_fact.name,
                },
            };
        }

        // a file past its limit of operations keeps only the name of a call
        match file_facts.expression(checked_value) {
            Expression::Member {
                receiver_id,
                member_name,
            } => ValueOrigin::Member {
                receiver_value: receiver_id,
                member_name,
            },
            Expression::Result {
                receiver_id,
                member_name,
            } => ValueOrigin::Call(OriginCall {
                receiver: receiver_id,
                name: member_name,
                arguments: &[],
                is_bare: false,
                has_type_argument: false,
                has_leading_lambda: false,
            }),
            other_expression => ValueOrigin::Other(other_expression),
        }
    }

    /// Returns the value that a name with a written type starts as, or the value itself.
    pub(super) fn to_start_value(&self, checked_value: FactId) -> FactId {
        let mut current_value = checked_value;
        for _ in 0..MAXIMUM_START_STEPS {
            let Expression::Typed { origin_id, .. } = self.file_typing.file_facts().expression(current_value) else {
                break;
            };
            current_value = origin_id;
        }

        // the last value has no written type of its own
        current_value
    }

    /// Says whether a value is the instance that the code belongs to.
    pub(super) fn is_own_instance(&self, checked_value: FactId) -> bool {
        matches!(
            self.file_typing.file_facts().expression(checked_value),
            Expression::Own(_)
        )
    }

    /// Says whether the code before a member is the name of a type. A capitalized name that leads nowhere is one too,
    /// such as the name of a static class of a package, unless a class often inherits a member with this name.
    pub(super) fn is_type_name(&mut self, checked_value: FactId) -> bool {
        let value_type = self.type_of(checked_value);
        if !value_type.is_none() || value_type.is_type_name {
            return value_type.is_type_name;
        }

        // ask how the code writes a value with no type
        let inherited_members = &self.security_lists.request_data.inherited_members;
        match self.find_value_origin(checked_value) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => {
                // a bare name with a capital letter is one unless the class can inherit it
                let name_text = self.file_typing.link_index().name_table.text(member_name);
                self.is_own_instance(receiver_value)
                    && starts_with_uppercase(name_text)
                    && !inherited_members.contains(&member_name)
                    && !self.has_later_values(checked_value)
            }
            ValueOrigin::Other(Expression::TypeName(_)) => true,
            _ => false,
        }
    }

    /// Returns the type of a value. A bare name such as `HttpContext` can name a type and a member. The name is a value
    /// of that type if the class around the code can inherit the member.
    pub(super) fn type_of(&mut self, checked_value: FactId) -> ValueType {
        let value_type = self.file_typing.type_of(checked_value);
        let is_type_name = value_type.is_type_name && !self.is_inherited_member(checked_value, value_type);
        ValueType {
            is_type_name,
            ..value_type
        }
    }

    /// Says whether a bare name is a member that a class inherits from a type that no file declares, as `HttpContext`
    /// is in a controller that extends a class of a package.
    fn is_inherited_member(&self, checked_value: FactId, named_type: ValueType) -> bool {
        let ValueOrigin::Member {
            receiver_value,
            member_name,
        } = self.find_value_origin(checked_value)
        else {
            return false;
        };
        let Expression::Own(own_type) = self.file_typing.file_facts().expression(receiver_value) else {
            return false;
        };

        // only a class above it that stands outside the repository can bring the member in
        let own_type = self.file_typing.type_of_local(own_type);
        let inherited_members = &self.security_lists.request_data.inherited_members;
        named_type.base_type.to_outside().is_some()
            && inherited_members.contains(&member_name)
            && !self.file_typing.list_outside_names(own_type).is_empty()
    }

    /// Says whether a call is on no value that its result can come from: on a type's name or on the instance that the
    /// code belongs to.
    pub(super) fn is_static_call(&mut self, origin_call: OriginCall<'_>) -> bool {
        origin_call.is_bare || self.is_own_instance(origin_call.receiver) || self.is_type_name(origin_call.receiver)
    }

    /// Says whether a value is a literal.
    pub(super) fn is_literal(&self, checked_value: FactId) -> bool {
        let literal_value = self.file_typing.file_facts().expression(checked_value);
        matches!(literal_value, Expression::Constant | Expression::KnownText(_))
    }

    /// Says whether a value shows to be a text and not a stream, bytes or an object.
    pub(super) fn is_text(&mut self, checked_value: FactId) -> bool {
        let mut current_value = checked_value;
        for _ in 0..MAXIMUM_START_STEPS {
            let value_type = self.type_of(current_value);
            if !value_type.is_none() {
                return self.is_text_type(value_type);
            }
            current_value = match self.find_value_origin(current_value) {
                ValueOrigin::Other(Expression::KnownText(_)) => return true,
                ValueOrigin::Other(Expression::Joined { left_value, .. }) => {
                    // items follow the start of a list, and texts the start of a text
                    return !self.is_list(left_value);
                }
                ValueOrigin::Other(
                    Expression::Typed { origin_id, .. }
                    | Expression::Choice {
                        first_value: origin_id, ..
                    },
                ) => origin_id,

                // an item of a form, of a query or of the headers of a request is a text
                ValueOrigin::Other(Expression::Element(list_value)) => {
                    return self.has_request_value(list_value);
                }

                // a call that changes or joins texts returns one
                ValueOrigin::Call(origin_call) => {
                    let text_operations = &self.security_lists.passed_values.text_operations;
                    let value_type_lists = &self.file_typing.link_index().linked_rules.value_type_lists;
                    let is_text_call = text_operations.contains(&origin_call.name)
                        && !value_type_lists.list_operations.contains(&origin_call.name);
                    return is_text_call || self.is_joining_call(current_value);
                }
                _ => return false,
            };
        }
        false
    }

    /// Says whether a type is the type of a text.
    pub(super) fn is_text_type(&self, value_type: ValueType) -> bool {
        let name_table = &self.file_typing.link_index().name_table;
        let platform_type = self.file_typing.find_platform_type(value_type.base_type);

        // the name of the type itself, as in `string.Join`, is no text
        !value_type.is_type_name && platform_type.is_some_and(|type_name| name_table.text(type_name) == TEXT_TYPE_NAME)
    }

    /// Says whether a type is a listed type of .NET, such as `List<string>`.
    pub(super) fn is_platform_type(&self, type_ref: TypeRef) -> bool {
        self.file_typing.find_platform_type(type_ref).is_some()
    }

    /// Says whether a value is a list. A list has one type argument.
    pub(super) fn is_list(&mut self, checked_value: FactId) -> bool {
        let mut current_value = checked_value;
        for _ in 0..MAXIMUM_START_STEPS {
            let value_type = self.type_of(current_value);
            if !value_type.is_none() {
                return value_type.argument_count == 1 && !value_type.is_task;
            }
            current_value = match self.file_typing.file_facts().expression(current_value) {
                Expression::FixedSizeList => return true,
                Expression::Joined { left_value, .. } => left_value,
                Expression::Typed { origin_id, .. } => origin_id,
                Expression::Choice { first_value, .. } => first_value,
                _ => return false,
            };
        }
        false
    }

    /// Says whether a value is the text of a query. Only the start of the text tells.
    pub(super) fn is_query_text(&self, checked_value: FactId) -> bool {
        self.has_text_start(checked_value, TextKind::Query)
    }

    /// Says whether a value is a text that starts with a fixed text of a kind.
    pub(super) fn has_text_start(&self, checked_value: FactId, text_kind: TextKind) -> bool {
        let mut waiting_values = vec![checked_value];
        for _ in 0..MAXIMUM_START_STEPS {
            let Some(waiting_value) = waiting_values.pop() else {
                return false;
            };

            // a text builder and a member of the type start as what the code gives them. the steps reach only the last
            // of these values
            let later_values = self.list_later_values(waiting_value);
            let first_index = later_values.len().saturating_sub(MAXIMUM_START_STEPS);
            waiting_values.extend(&later_values[first_index..]);
            match self.find_value_origin(waiting_value) {
                ValueOrigin::Other(Expression::KnownText(known_kind)) if known_kind == text_kind => return true,
                ValueOrigin::Other(Expression::Joined { left_value, .. }) => waiting_values.push(left_value),
                ValueOrigin::Other(Expression::Typed { origin_id, .. }) => waiting_values.push(origin_id),
                ValueOrigin::Other(Expression::Choice {
                    first_value,
                    second_value,
                }) => waiting_values.extend([first_value, second_value]),
                ValueOrigin::Construction(argument_values) => waiting_values.extend(argument_values.first()),

                // `string.Format(text, …)` starts with its first argument, and `text.Trim()` with the text
                ValueOrigin::Call(origin_call) => {
                    waiting_values.extend(origin_call.arguments.first());
                    waiting_values.push(origin_call.receiver);
                }

                // nothing else starts with a text
                _ => {}
            }
        }
        false
    }
}
