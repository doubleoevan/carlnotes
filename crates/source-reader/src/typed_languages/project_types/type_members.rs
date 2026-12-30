//! Holds a method, a field or a property of a declared type, and says which one a lookup wants.

use crate::typed_languages::facts::FactId;
use crate::typed_languages::value_types::ValueType;

/// Marks a method. A member without the mark is a field or a property.
pub const MEMBER_METHOD: u16 = 1;
/// Marks a relation that loads when code first reads it.
pub const MEMBER_LAZY_RELATION: u16 = 1 << 1;
/// Marks a query method whose rows come with their relations.
pub const MEMBER_FETCHES_RELATIONS: u16 = 1 << 2;
/// Marks a method with a parameter that limits the rows.
pub const MEMBER_BOUNDED: u16 = 1 << 3;
/// Marks a compile-time constant.
pub const MEMBER_CONSTANT: u16 = 1 << 4;
/// Marks a Kotlin suspending function or an async one of C# or Swift.
pub const MEMBER_SUSPEND: u16 = 1 << 5;
/// Marks a C# list that holds as many items as the code writes.
pub const MEMBER_FIXED_SIZE_LIST: u16 = 1 << 6;
/// Marks a constant C# text with a query that reads every row.
pub const MEMBER_UNLIMITED_SELECT: u16 = 1 << 7;
/// Marks a C# property that a subclass can replace.
pub const MEMBER_VIRTUAL: u16 = 1 << 8;
/// Marks a C# method whose last parameter takes any number of arguments.
pub const MEMBER_VARIABLE_ARGUMENTS: u16 = 1 << 9;
/// Marks a C# extension method. Its parameters leave out the value that it extends.
pub const MEMBER_EXTENSION: u16 = 1 << 10;
/// Marks a C# method that is declared with no code, such as one of an interface.
pub const MEMBER_NO_CODE: u16 = 1 << 11;
/// Marks a C# method that returns only values that its code writes. Only a Security read marks one.
pub const MEMBER_FIXED_RESULT: u16 = 1 << 12;
/// Marks a Swift member of a type itself and not of its values.
pub const MEMBER_STATIC: u16 = 1 << 13;
/// Marks a Swift member that only its own file can use.
pub const MEMBER_PRIVATE: u16 = 1 << 14;
/// Marks a Swift function that only its own module can use.
pub const MEMBER_INTERNAL: u16 = 1 << 15;

/// Holds one method, field or property of a type.
#[derive(Clone, Copy, Debug)]
pub struct TypeMember {
    /// Holds the member's name.
    pub name: FactId,
    /// Holds the declared type of a field or the declared return type of a method.
    pub value_type: ValueType,
    /// Holds the marks of the member.
    pub flags: u16,
    /// Counts the parameters of a method. A field has none.
    pub parameter_count: u8,
    /// Counts the parameters that every call of a C# method gives a value.
    pub required_count: u8,
    /// Marks the signature of a Swift function. The labels of the parameters belong to the function's name.
    pub labels: FactId,
}

impl TypeMember {
    /// Says whether the member is a method.
    pub fn is_method(&self) -> bool {
        self.flags & MEMBER_METHOD != 0
    }

    /// Says whether a C# method takes a number of arguments.
    pub fn can_take_arguments(&self, argument_count: u8) -> bool {
        self.required_count <= argument_count
            && (argument_count <= self.parameter_count || self.flags & MEMBER_VARIABLE_ARGUMENTS != 0)
    }
}

/// Says which kind of member a lookup wants.
#[derive(Clone, Copy, Debug)]
pub enum WantedMember {
    /// Wants a field or a property.
    Field,
    /// Wants a method. A method that takes this many arguments comes before another method of the name.
    Method {
        /// Counts the arguments of the call, or nothing for a call with more arguments than its operation keeps.
        argument_count: Option<u8>,
    },
    /// Wants a C# method that takes this many arguments. No other method of the name can be the called one.
    CSharpMethod {
        /// Counts the arguments of the call, or nothing for a call with more arguments than its operation keeps.
        argument_count: Option<u8>,
    },
}

impl WantedMember {
    /// Says whether a member is of the wanted kind.
    pub fn takes(self, type_member: &TypeMember) -> bool {
        match self {
            Self::Field => !type_member.is_method(),
            Self::Method { .. } => type_member.is_method(),
            Self::CSharpMethod { argument_count } => {
                type_member.is_method()
                    && to_own_argument_count(argument_count, type_member)
                        .is_none_or(|own_argument_count| type_member.can_take_arguments(own_argument_count))
            }
        }
    }

    /// Says whether no other member of the name can fit the lookup better.
    pub fn fits_exactly(self, type_member: &TypeMember) -> bool {
        match self {
            Self::Method {
                argument_count: Some(argument_count),
            } => argument_count == type_member.parameter_count,
            Self::CSharpMethod { argument_count } => to_own_argument_count(argument_count, type_member)
                .is_none_or(|own_argument_count| own_argument_count == type_member.parameter_count),
            _ => true,
        }
    }
}

/// Counts the arguments that a call through a type gives the parameters of a member. The first argument of an extension
/// method is the value that it extends.
fn to_own_argument_count(argument_count: Option<u8>, type_member: &TypeMember) -> Option<u8> {
    if type_member.flags & MEMBER_EXTENSION == 0 {
        return argument_count;
    }
    argument_count.map(|argument_count| argument_count.saturating_sub(1))
}

/// Holds a member with the type that declares it.
#[derive(Clone, Copy, Debug)]
pub struct FoundMember {
    /// Holds the member.
    pub type_member: TypeMember,
    /// Marks the declaring type.
    pub owner_id: u32,
}
