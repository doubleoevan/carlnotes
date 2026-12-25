//! Holds the types and the values that the lines of the package tables name, and turns them into the types of values in
//! the code.

use crate::name_table::FactId;
use crate::typed_languages::facts::LambdaParameterPosition;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Stands for every position of a lambda among the arguments, and for an argument that the code names.
pub(super) const EVERY_ARGUMENT: u8 = u8::MAX;

/// Names a type in the table.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum ListedType {
    /// Holds no type.
    Unknown,
    /// Holds the full name of a type.
    Named(FactId),
    /// Stands for the first type argument of the value that has the member.
    TypeParameter,
    /// Stands for the first type argument of a call.
    MethodParameter,
}

/// Holds the type of a value in the table.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct ListedValue {
    /// Names the type, or the type of a list's items.
    pub(super) value_type: ListedType,
    /// Names the first type argument of the type.
    pub(super) argument_type: ListedType,
    /// Counts the type's parameters.
    pub(super) parameter_count: u8,
    /// Marks a list of the type.
    pub(super) is_list: bool,
    /// Marks a task that yields the value.
    pub(super) is_task: bool,
    /// Marks the name of a nested type and no value.
    pub(super) is_type_name: bool,
}

impl ListedType {
    /// Returns the type, or what stands for it in a member of a value and in a call.
    fn to_type_ref(self, owner_type: ValueType, type_argument: ValueType) -> TypeRef {
        match self {
            Self::Unknown => TypeRef::NONE,
            Self::Named(full_name) => TypeRef::outside(full_name),
            Self::TypeParameter => owner_type.argument_type,
            Self::MethodParameter => type_argument.base_type,
        }
    }
}

impl ListedValue {
    /// Returns what the type parameter of an extension method stands for on a value of the type that it extends: the
    /// value's own type or its first type argument.
    pub(super) fn find_method_argument(self, extended_type: ValueType) -> ValueType {
        // the method extends the parameter itself or a type with the parameter as its argument
        if self.value_type == ListedType::MethodParameter {
            extended_type.to_awaited()
        } else if self.argument_type == ListedType::MethodParameter {
            ValueType::of(extended_type.argument_type)
        } else {
            ValueType::NONE
        }
    }

    /// Returns the type of the value in a member of an owner, with what a call writes as its first type argument.
    pub(super) fn to_value_type(self, owner_type: ValueType, type_argument: ValueType) -> ValueType {
        let value_type = self.value_type.to_type_ref(owner_type, type_argument);
        let argument_type = self.argument_type.to_type_ref(owner_type, type_argument);
        let value_type = if self.is_list {
            ValueType::elements_of(value_type)
        } else if self.value_type == ListedType::MethodParameter {
            // what stands for the parameter can have a type argument of its own
            ValueType {
                is_type_name: self.is_type_name,
                ..type_argument.to_awaited()
            }
        } else {
            ValueType {
                argument_type,
                argument_count: if argument_type.is_none() {
                    0
                } else {
                    self.parameter_count
                },
                is_type_name: self.is_type_name,
                ..ValueType::of(value_type)
            }
        };

        // mark the value of a task
        if self.is_task {
            value_type.to_task()
        } else {
            value_type
        }
    }
}

/// Returns the position of a lambda's parameter in an argument with a name, or in every argument for no name.
pub(super) fn to_argument_position(
    parameter_position: LambdaParameterPosition,
    argument_name: FactId,
) -> LambdaParameterPosition {
    LambdaParameterPosition {
        earlier_argument_count: EVERY_ARGUMENT,
        argument_name,
        ..parameter_position
    }
}
