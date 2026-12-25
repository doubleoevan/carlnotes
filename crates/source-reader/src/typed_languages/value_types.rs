//! Names the types that the link gives a declaration and a value of a Java, Kotlin or C# file.

pub use crate::type_ref::TypeRef;
use crate::typed_languages::facts::FactId;

/// Holds the type of a declaration or of a value, with its first type argument.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct ValueType {
    /// Names the type.
    pub base_type: TypeRef,
    /// Names the first type argument, or an array's element type.
    pub argument_type: TypeRef,
    /// Counts the type arguments.
    pub argument_count: u8,
    /// Marks a type's own name, as a static call writes it, and no value of the type.
    pub is_type_name: bool,
    /// Marks a C# task that yields a value of the type once the code waits for it.
    pub is_task: bool,
}

impl ValueType {
    /// Holds no type.
    pub const NONE: Self = Self {
        base_type: TypeRef::NONE,
        argument_type: TypeRef::NONE,
        argument_count: 0,
        is_type_name: false,
        is_task: false,
    };

    /// Holds a value that only a file of another part of a split read declares.
    pub const UNREAD: Self = Self {
        base_type: TypeRef::UNREAD,
        ..Self::NONE
    };

    /// Holds a value of a type with no type argument.
    pub fn of(base_type: TypeRef) -> Self {
        Self {
            base_type,
            ..Self::NONE
        }
    }

    /// Holds the name of a type, as a static call writes it.
    pub fn type_name(base_type: TypeRef) -> Self {
        Self {
            base_type,
            is_type_name: true,
            ..Self::NONE
        }
    }

    /// Holds a value with no known type of its own whose elements have a type.
    pub fn elements_of(element_type: TypeRef) -> Self {
        Self {
            argument_type: element_type,
            argument_count: 1,
            ..Self::NONE
        }
    }

    /// Says whether nothing is known about the value: no type, no element type and not that it is a task.
    pub fn is_none(self) -> bool {
        self.base_type.is_none() && self.argument_type.is_none() && !self.is_task
    }

    /// Says whether only a file of another part of a split read declares the value.
    pub fn is_unread(self) -> bool {
        self.base_type == TypeRef::UNREAD
    }

    /// Returns the type of a task that yields a value of this type.
    pub fn to_task(self) -> Self {
        Self { is_task: true, ..self }
    }

    /// Returns the type of what a task yields.
    pub fn to_awaited(self) -> Self {
        Self { is_task: false, ..self }
    }

    /// Replaces a type parameter with the actual type. A declaration can name the parameter as its type or as its first
    /// type argument. The parameter's own type argument holds its constraint, which counts if the actual type is not
    /// known.
    pub fn replace_type_parameter(self, parameter_name: FactId, actual_type: Self) -> Self {
        let is_parameter = |type_ref: TypeRef| type_ref.to_outside() == Some(parameter_name);
        if is_parameter(self.base_type) {
            let actual_type = if actual_type.is_none() {
                Self::of(self.argument_type)
            } else {
                actual_type
            };

            // a task of the type parameter stays a task
            Self {
                is_task: self.is_task,
                ..actual_type
            }
        } else if is_parameter(self.argument_type) {
            Self {
                argument_type: actual_type.base_type,
                ..self
            }
        } else {
            self
        }
    }

    /// Returns the type of one element, which is the one type argument of a collection or an array's element type.
    pub fn to_element(self) -> Self {
        // an element of an unread value is unread too
        if self.is_unread() {
            return self;
        }

        // a type with several type arguments does not say which one its elements have
        if self.argument_count == 1 && !self.is_task {
            Self::of(self.argument_type)
        } else {
            Self::NONE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gives_one_element_only_for_one_type_argument() {
        let order_list = ValueType {
            base_type: TypeRef::outside(1),
            argument_type: TypeRef::project(2),
            argument_count: 1,
            ..ValueType::of(TypeRef::outside(1))
        };
        assert_eq!(order_list.to_element(), ValueType::of(TypeRef::project(2)));

        // keep a map's entries untyped
        let order_map = ValueType {
            argument_count: 2,
            ..order_list
        };
        assert!(order_map.to_element().is_none());

        // a task that yields a list has no elements before the code waits for it
        assert!(order_list.to_task().to_element().is_none());
        assert_eq!(order_list.to_task().to_awaited(), order_list);

        // nothing is known about the elements of an unread value either
        assert!(ValueType::UNREAD.to_element().is_unread());
    }
}
