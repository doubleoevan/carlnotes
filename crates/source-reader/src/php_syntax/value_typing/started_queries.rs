//! Types the value that a call goes on with if it starts a new query: a call on a model's class, on an object of a
//! model or on a repository of a package.

use super::FileTyping;
use crate::name_table::FactId;
use crate::php_syntax::name_roles::{ClassRoles, MethodResult, QueriedValues};
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::php_syntax::written_names::starts_with_word;
use crate::type_ref::TypeRef;

/// Starts the names of the methods that add a condition to a query, such as `whereStatus`.
const CONDITION_START: &str = "where";

impl FileTyping<'_, '_> {
    /// Returns the query that a call of a method starts. A value whose call starts none stays as it is. The name is as
    /// the code writes it.
    pub fn to_started_query(&self, object_type: ValueType, written_name: FactId) -> ValueType {
        let class_roles = self.link_index.class_roles(object_type.class);
        let is_model = class_roles.has(ClassRoles::MODEL);
        match object_type.kind {
            ValueKind::ClassName if is_model => self.to_model_query(object_type.class),
            ValueKind::Row if is_model && self.is_query_method(written_name) => self.to_model_query(object_type.class),

            // start a query for each call on a repository of a package, which reads the rows of its model. `parent::`
            // names it by its class
            ValueKind::Object | ValueKind::ClassName if class_roles.has(ClassRoles::QUERY) => {
                let repository_id = object_type.class.to_project();
                repository_id.map_or(object_type, |repository_id| {
                    self.to_model_query(self.link_index.find_repository_entity(repository_id))
                })
            }
            _ => object_type,
        }
    }

    /// Returns a new query for the rows of a model.
    pub(super) fn to_model_query(&self, model_class: TypeRef) -> ValueType {
        ValueType::with_rows(
            ValueKind::Query,
            model_class,
            self.link_index.default_relation_set_id(model_class),
        )
    }

    /// Says whether an object of a model passes a method on to a new query, as `$this->order->find($id)` does. The
    /// object keeps a method of its own, such as `save`.
    fn is_query_method(&self, written_name: FactId) -> bool {
        let lower_name = self.link_index.lower_name(written_name);
        let method_roles = self.link_index.linked_rules.method_roles(lower_name);
        let is_row_method = !matches!(method_roles.result_on_row, MethodResult::Unknown | MethodResult::Query);
        if is_row_method || method_roles.queried_values.has(QueriedValues::ROW) {
            return false;
        }

        // look for a method of a query, which is in a list or adds a condition
        method_roles.result_on_row == MethodResult::Query
            || method_roles.result_on_query != MethodResult::Unknown
            || starts_with_word(self.link_index.name_table.text(written_name), CONDITION_START)
    }

    /// Returns a query after a local scope added its conditions, its relations and its limit.
    pub(super) fn type_scoped_query(&self, query_type: ValueType, scope_method: u32) -> ValueType {
        let scope_function = self.link_index.linked_function(scope_method);
        let scope_result = scope_function
            .map(|scope_function| scope_function.result_type)
            .unwrap_or_default();
        if scope_result.kind == ValueKind::Pending {
            return ValueType::PENDING;
        }

        // return the same query for a scope that returns none
        if !scope_result.is_query() {
            return query_type;
        }

        // keep what either query loads and limits
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            is_limited: query_type.is_limited || scope_result.is_limited,
            relation_set_id: loaded_relations
                .add_relation_set(query_type.relation_set_id, scope_result.relation_set_id),
            ..query_type
        }
    }
}
