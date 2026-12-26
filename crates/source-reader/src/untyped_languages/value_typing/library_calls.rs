//! Types the calls on a query and on its rows that every library of models has.

use super::FileTyping;
use crate::name_table::FactId;
use crate::untyped_languages::facts::{Expression, TypeKind};
use crate::untyped_languages::loaded_relations::{ALL_RELATIONS_LOADED, NO_RELATIONS_LOADED};
use crate::untyped_languages::name_roles::{ClassRoles, ClosureInput, MethodResult, MethodRoles};
use crate::untyped_languages::value_types::{ValueKind, ValueType};

impl FileTyping<'_, '_> {
    /// Says whether a value is an object of a model or of a trait that a model can use.
    pub fn is_model_object(&self, object_type: ValueType) -> bool {
        let type_id = object_type.class.to_project();
        let linked_type = type_id.and_then(|type_id| self.link_index.linked_type(type_id));
        linked_type
            .is_some_and(|linked_type| linked_type.roles.has(ClassRoles::MODEL) || linked_type.kind == TypeKind::Trait)
    }

    /// Types a call on a query. A method that no list names keeps the query.
    pub fn type_query_call(
        &self,
        object_value: FactId,
        query_type: ValueType,
        method_roles: MethodRoles,
        argument_list: FactId,
    ) -> ValueType {
        let argument_values = self.file_facts.list_values(argument_list);
        if method_roles.can_start_query_without_arguments && argument_values.is_empty() {
            return query_type;
        }
        match method_roles.result_on_query {
            MethodResult::LoadsRelations => self.add_loaded_relation_names(query_type, argument_values),
            MethodResult::LoadsParent => self.add_parent_relation(object_value, query_type, argument_values),
            MethodResult::SelectsAlias => self.add_selected_relations(object_value, query_type, argument_values),
            MethodResult::JoinsRelation => self.add_joined_relation(object_value, query_type, argument_values),
            MethodResult::LimitsRows => ValueType {
                is_limited: true,
                ..query_type
            },
            MethodResult::Rows | MethodResult::LimitedRows => query_type.to_rows(ValueKind::Rows),
            MethodResult::RowsWithoutRelations => {
                ValueType::with_rows(ValueKind::Rows, query_type.class, NO_RELATIONS_LOADED)
            }

            // return several rows for `find([1, 2])`
            MethodResult::Row => {
                let first_argument = argument_values
                    .first()
                    .map(|argument_value| self.file_facts.expression(*argument_value));
                match first_argument {
                    Some(Expression::Array(_)) => query_type.to_rows(ValueKind::Rows),
                    _ => query_type.to_rows(ValueKind::Row),
                }
            }
            MethodResult::OtherValue => ValueType::UNKNOWN,
            _ if method_roles.closure_input == ClosureInput::SameValue => {
                self.join_closure_queries(query_type, argument_values)
            }
            _ => query_type,
        }
    }

    /// Returns a query after a call whose closure can change it, such as `when`.
    fn join_closure_queries(&self, query_type: ValueType, argument_values: &[FactId]) -> ValueType {
        let mut joined_type = query_type;
        for argument_value in argument_values {
            let Expression::Closure(context_id) = self.file_facts.expression(*argument_value) else {
                continue;
            };

            // read what the closure returns
            let closure_context = self.file_facts.contexts.get(context_id as usize);
            let returned_type = closure_context.map_or(ValueType::UNKNOWN, |closure_context| {
                self.value_type(closure_context.returned_value)
            });

            // count every relation as loaded for a closure that returns no query, because it can still load one
            joined_type = if returned_type.is_query() {
                self.join_types(joined_type, returned_type)
            } else {
                ValueType {
                    relation_set_id: ALL_RELATIONS_LOADED,
                    ..joined_type
                }
            };
        }
        joined_type
    }

    /// Types a call on many rows or on a list.
    pub fn type_rows_call(&self, rows_type: ValueType, method_roles: MethodRoles, argument_list: FactId) -> ValueType {
        match method_roles.result_on_rows {
            MethodResult::SameValue => rows_type,
            MethodResult::LoadsRelations => {
                self.add_loaded_relation_names(rows_type, self.file_facts.list_values(argument_list))
            }
            MethodResult::Row => rows_type.to_element(),
            _ => ValueType::UNKNOWN,
        }
    }
}
