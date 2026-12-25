//! Names the class of a value for the link step of a language.

use crate::name_table::{FactId, NO_FACT};

/// Marks a type id that stands for a declared type of the read. The other bits hold the type's place.
const PROJECT_TYPE: u32 = 1 << 31;

/// Names a declared type of the read by its place, or a class outside the selection by its full name. A C# class that
/// no file declares and no rule lists has the name that the code writes.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct TypeRef(u32);

impl TypeRef {
    /// Names no type.
    pub const NONE: Self = Self(NO_FACT);

    /// Names the type of a value that only a file of another part of a split read declares. It counts as a class
    /// outside the selection that no rule lists.
    pub const UNREAD: Self = Self(PROJECT_TYPE - 1);

    /// Names a declared type of the read.
    pub fn project(type_id: u32) -> Self {
        Self(PROJECT_TYPE | type_id)
    }

    /// Names a class outside the selection by the place of its name among the read's names.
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

    /// Returns the name of a class outside the selection.
    pub fn to_outside(self) -> Option<FactId> {
        (self.0 & PROJECT_TYPE == 0).then_some(self.0)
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

        // an unread type is known to be some type
        assert!(!TypeRef::UNREAD.is_none());
        assert_eq!(TypeRef::UNREAD.to_project(), None);
    }
}
