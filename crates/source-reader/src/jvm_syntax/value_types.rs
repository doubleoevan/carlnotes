//! Names the types that the link gives a Java or Kotlin declaration and value.

use crate::jvm_syntax::facts::{FactId, NO_FACT};

/// Marks a type id that stands for a declared type of the read. The other bits hold the type's place.
const PROJECT_TYPE: u32 = 1 << 31;

/// Names a declared type of the read by its place, or a class outside the selection by its full name.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct TypeRef(u32);

impl TypeRef {
    /// Names no type.
    pub const NONE: Self = Self(NO_FACT);

    /// Names a declared type of the read.
    pub fn project(type_id: u32) -> Self {
        Self(PROJECT_TYPE | type_id)
    }

    /// Names a class outside the selection by its full name's place among the read's names.
    pub fn outside(outside_name: FactId) -> Self {
        if outside_name & PROJECT_TYPE == 0 {
            Self(outside_name)
        } else {
            Self::NONE
        }
    }

    /// Says whether no type is named.
    pub fn is_none(self) -> bool {
        self == Self::NONE
    }

    /// Returns the place of a declared type of the read.
    pub fn to_project(self) -> Option<u32> {
        (!self.is_none() && self.0 & PROJECT_TYPE != 0).then_some(self.0 & !PROJECT_TYPE)
    }

    /// Returns the full name of a class outside the selection.
    pub fn to_outside(self) -> Option<FactId> {
        (self.0 & PROJECT_TYPE == 0).then_some(self.0)
    }
}

/// Holds the type of a declaration or of a value, with its first type argument.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ValueType {
    /// Names the type.
    pub base_type: TypeRef,
    /// Names the first type argument, or an array's element type.
    pub argument_type: TypeRef,
    /// Counts the type arguments.
    pub argument_count: u8,
    /// Marks a type's own name, as a static call writes it, and no value of the type.
    pub is_type_name: bool,
}

impl ValueType {
    /// Holds no type.
    pub const NONE: Self = Self {
        base_type: TypeRef::NONE,
        argument_type: TypeRef::NONE,
        argument_count: 0,
        is_type_name: false,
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

    /// Says whether the value has neither a type nor an element type.
    pub fn is_none(self) -> bool {
        self.base_type.is_none() && self.argument_type.is_none()
    }

    /// Returns the type of one element, which is the one type argument of a collection or an array's element type.
    pub fn to_element(self) -> Self {
        if self.argument_count == 1 {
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
    fn tells_a_declared_type_from_an_outside_class() {
        assert_eq!(TypeRef::project(7).to_project(), Some(7));
        assert_eq!(TypeRef::project(7).to_outside(), None);
        assert_eq!(TypeRef::outside(7).to_outside(), Some(7));
        assert_eq!(TypeRef::outside(7).to_project(), None);

        // name no type for a missing name
        assert!(TypeRef::NONE.to_project().is_none());
        assert!(TypeRef::NONE.to_outside().is_none());
        assert!(TypeRef::outside(NO_FACT).is_none());
    }

    #[test]
    fn gives_one_element_only_for_one_type_argument() {
        let order_list = ValueType {
            base_type: TypeRef::outside(1),
            argument_type: TypeRef::project(2),
            argument_count: 1,
            is_type_name: false,
        };
        assert_eq!(order_list.to_element(), ValueType::of(TypeRef::project(2)));

        // keep a map's entries untyped
        let order_map = ValueType {
            argument_count: 2,
            ..order_list
        };
        assert!(order_map.to_element().is_none());
    }
}
