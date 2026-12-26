//! Names what the link knows about a value, which is its class or the database rows that it reads or holds.

use crate::type_ref::TypeRef;
use crate::untyped_languages::loaded_relations::{NO_ROWS_LOADED, RelationSetId};

/// Says what a value is.
#[derive(Clone, Copy, Debug, Default, Eq, Hash, PartialEq)]
pub enum ValueKind {
    /// Marks a value with no known type.
    #[default]
    Unknown,
    /// Marks a property or the result of a function that the index has not typed yet.
    Pending,
    /// Marks the object or the class that a method is called on, as `return $this` does.
    CalledObject,
    /// Marks an object of the class.
    Object,
    /// Marks the class itself, as `Order::find()` names it.
    ClassName,
    /// Marks what a call on a class or a function outside the selection returns. The class is the one that the chain
    /// of calls starts at.
    CallResult,
    /// Marks a list with objects of the class.
    List,
    /// Marks a repository that reads rows of the class.
    Repository,
    /// Marks a query for rows of the class. A query whose rows no class describes has its own class or none.
    Query,
    /// Marks the query of a relation that leads to one row of the class.
    OneRelation,
    /// Marks the query of a relation that leads to many rows of the class.
    ManyRelation,
    /// Marks one row of the class.
    Row,
    /// Marks many rows of the class.
    Rows,
}

/// Holds the type of a value.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub struct ValueType {
    /// Says what the value is.
    pub kind: ValueKind,
    /// Marks a query with a limit.
    pub is_limited: bool,
    /// Marks an element that a loop or a closure takes from a list.
    pub is_item: bool,
    /// Marks rows of a relation that did not come with their owner.
    pub is_lazy: bool,
    /// Marks a query for the rows that belong to one owner, as `rental.bikes` is in Ruby.
    pub is_relation: bool,
    /// Marks rows that the file gets from other code.
    pub has_received_rows: bool,
    /// Names the class, or none.
    pub class: TypeRef,
    /// Marks the relations that the rows bring with them.
    pub relation_set_id: RelationSetId,
}

impl Default for ValueType {
    /// Holds no type.
    fn default() -> Self {
        Self::UNKNOWN
    }
}

impl ValueType {
    /// Holds no type.
    pub const UNKNOWN: Self = Self {
        kind: ValueKind::Unknown,
        is_limited: false,
        is_item: false,
        is_lazy: false,
        is_relation: false,
        has_received_rows: false,
        class: TypeRef::NONE,
        relation_set_id: NO_ROWS_LOADED,
    };

    /// Holds a result that the index has not typed yet.
    pub const PENDING: Self = Self {
        kind: ValueKind::Pending,
        ..Self::UNKNOWN
    };

    /// Holds a value of a class, or no type if the class is unknown.
    pub fn new(value_kind: ValueKind, class_type: TypeRef) -> Self {
        if class_type.is_none() {
            return Self::UNKNOWN;
        }
        Self {
            kind: value_kind,
            class: class_type,
            ..Self::UNKNOWN
        }
    }

    /// Holds a query for rows, or the rows themselves. The rows of a table have no class.
    pub fn with_rows(value_kind: ValueKind, class_type: TypeRef, relation_set_id: RelationSetId) -> Self {
        Self {
            kind: value_kind,
            class: class_type,
            relation_set_id,
            ..Self::UNKNOWN
        }
    }

    /// Says whether the value is a query or the query of a relation.
    pub fn is_query(self) -> bool {
        matches!(
            self.kind,
            ValueKind::Query | ValueKind::OneRelation | ValueKind::ManyRelation
        )
    }

    /// Says whether the value is a relation whose rows came with their owner.
    pub fn is_loaded_relation(self) -> bool {
        self.is_relation && !self.is_lazy
    }

    /// Says whether the value holds one row or many.
    pub fn holds_rows(self) -> bool {
        matches!(self.kind, ValueKind::Row | ValueKind::Rows)
    }

    /// Returns the rows of a query, or one of many rows. They bring the same relations. A query with a class of a
    /// library does not say what its rows are.
    pub fn to_rows(self, row_kind: ValueKind) -> Self {
        let row_class = if self.holds_rows() || self.class.to_project().is_some() {
            self.class
        } else {
            TypeRef::NONE
        };
        Self {
            has_received_rows: self.has_received_rows,
            ..Self::with_rows(row_kind, row_class, self.relation_set_id)
        }
    }

    /// Returns the first or any other single element of a list.
    pub fn to_element(self) -> Self {
        match self.kind {
            ValueKind::Rows => self.to_rows(ValueKind::Row),
            ValueKind::List => Self::new(ValueKind::Object, self.class),
            _ => Self::UNKNOWN,
        }
    }

    /// Returns each element of a list in turn. The mark stays on an element with no known type, because a declaration
    /// beside it can give the type.
    pub fn to_item(self) -> Self {
        Self {
            is_item: true,
            ..self.to_element()
        }
    }

    /// Returns the list that holds a value.
    pub fn to_list(self) -> Self {
        match self.kind {
            ValueKind::Row => self.to_rows(ValueKind::Rows),
            ValueKind::Object => Self::new(ValueKind::List, self.class),
            _ => Self::UNKNOWN,
        }
    }

    /// Says how much the type tells. The better type of two wins. A class of the read tells more than one outside it.
    pub fn detail_rank(self) -> u8 {
        let kind_rank = match self.kind {
            ValueKind::Unknown => 0,
            ValueKind::CallResult => 1,
            ValueKind::Object | ValueKind::ClassName => 2,
            ValueKind::Pending => 4,
            _ => 3,
        };
        kind_rank * 2 + u8::from(self.class.to_project().is_some())
    }
}
