//! Turns the classes and the types of declarations into the types of values.

use super::{LinkIndex, LinkedFile};
use crate::name_table::NO_FACT;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::DeclaredType;
use crate::untyped_languages::loaded_relations::{NO_RELATIONS_LOADED, RelationSetId};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::{ValueKind, ValueType};

impl LinkIndex<'_> {
    /// Returns the type of an object of a class. An object of a model or of an entity is a row.
    pub fn type_object(&self, object_class: TypeRef) -> ValueType {
        let class_roles = self.class_roles(object_class);
        if class_roles.has(ClassRoles::MODEL.join(ClassRoles::ENTITY)) {
            return ValueType::with_rows(ValueKind::Row, object_class, self.default_relation_set_id(object_class));
        }

        // return a query for a library's class of queries, which doesn't say which rows it reads
        match to_query_kind(class_roles).filter(|_| object_class.to_outside().is_some()) {
            Some(query_kind) => ValueType::with_rows(query_kind, object_class, NO_RELATIONS_LOADED),
            None => ValueType::new(ValueKind::Object, object_class),
        }
    }

    /// Returns the type that a declaration or a comment of a file gives a value. The code that the rows come from is
    /// somewhere else, so they bring every relation that the file loads.
    pub fn type_declaration(&self, linked_file: LinkedFile<'_>, declared_type: DeclaredType) -> ValueType {
        let value_type = self.type_declared_class(linked_file.project_id, declared_type);
        let has_rows = value_type.holds_rows() || value_type.is_query();
        if !has_rows || declared_type.has_no_relations_loaded {
            return value_type;
        }

        // add the relations that the model itself loads
        let loaded_relations = &self.loaded_relations;
        ValueType {
            relation_set_id: loaded_relations
                .add_relation_set(linked_file.declared_relation_set_id, value_type.relation_set_id),
            ..value_type
        }
    }

    /// Returns the type of a value by its declared class and by the class of its elements.
    fn type_declared_class(&self, project_id: u32, declared_type: DeclaredType) -> ValueType {
        if declared_type.is_own_class {
            return ValueType {
                kind: ValueKind::CalledObject,
                ..ValueType::UNKNOWN
            };
        }
        let find_class = |class_name| match class_name {
            NO_FACT => TypeRef::NONE,
            _ => self.find_class(project_id, class_name).class,
        };
        let declared_class = find_class(declared_type.class_name);
        let element_class = find_class(declared_type.element_class_name);
        let class_roles = self.class_roles(declared_class);

        // take the class of the rows from `Builder<Order>` or `BelongsTo<Customer, Order>`
        if let Some(query_kind) = to_query_kind(class_roles).filter(|_| declared_class.to_outside().is_some()) {
            let row_class = if element_class.is_none() {
                declared_class
            } else {
                element_class
            };
            return ValueType::with_rows(query_kind, row_class, self.default_relation_set_id(element_class));
        }

        // return rows for a collection of models even if nothing names their class
        let is_model_collection =
            declared_class.to_outside().is_some() && class_roles.has(ClassRoles::MODEL_COLLECTION);
        if is_model_collection && element_class.is_none() {
            return ValueType::with_rows(ValueKind::Rows, TypeRef::NONE, NO_RELATIONS_LOADED);
        }

        // take the class of the elements from a list of rows or of other objects
        let is_list = declared_type.class_name == NO_FACT || class_roles.has(ClassRoles::COLLECTION);
        if !is_list || element_class.is_none() {
            return self.type_object(declared_class);
        }
        let element_type = self.type_object(element_class);
        match element_type.kind {
            ValueKind::Row => element_type.to_rows(ValueKind::Rows),
            _ => ValueType::new(ValueKind::List, element_class),
        }
    }

    /// Returns the relations that every row of a class brings with it.
    pub fn default_relation_set_id(&self, row_class: TypeRef) -> RelationSetId {
        let linked_type = row_class.to_project().and_then(|type_id| self.linked_type(type_id));
        linked_type.map_or(NO_RELATIONS_LOADED, |linked_type| linked_type.relation_set_id)
    }
}

/// Returns the kind of query that a class stands for, or none if the class is no query.
fn to_query_kind(class_roles: ClassRoles) -> Option<ValueKind> {
    let query_kinds = [
        (ClassRoles::QUERY, ValueKind::Query),
        (ClassRoles::ONE_RELATION, ValueKind::OneRelation),
        (ClassRoles::MANY_RELATION, ValueKind::ManyRelation),
    ];
    let query_kind = query_kinds
        .into_iter()
        .find(|(class_role, _)| class_roles.has(*class_role));
    query_kind.map(|(_, query_kind)| query_kind)
}
