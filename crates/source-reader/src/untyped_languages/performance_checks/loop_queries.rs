//! Finds the queries that run once for each element of a list, the reads of lazy relations among them.

use super::PerformanceReader;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, FactId, FileFacts, NO_FACT};
use crate::untyped_languages::loaded_relations::{list_declared_relation_names, to_relation_path};
use crate::untyped_languages::name_roles::{ClassRoles, MethodResult, QueriedValues};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::ValueKind;

/// Says that a query of a relation runs for each row, whether or not the code loads the relation early.
const LOADING_NOTE: &str = ", which `includes` does not change";

/// Holds the read of a relation whose rows did not come with their owner.
#[derive(Clone, Copy, Debug)]
struct RelationRead {
    /// Marks the class of the owner.
    owner_class: TypeRef,
    /// Names the relation.
    relation_name: FactId,
    /// Says whether the owner keeps the rows for the next read.
    keeps_rows: bool,
}

impl PerformanceReader<'_, '_, '_> {
    /// Counts the calls that load each relation, and keeps the relations that a function checks a row for.
    pub(super) fn read_loaded_relation_names(&mut self, used_operations: &[UsedOperation]) {
        let link_index = self.file_typing.link_index;
        for loaded_relation_name in &self.file_typing.file_facts.loaded_relation_names {
            for relation_name in list_declared_relation_names(link_index.name_table.text(*loaded_relation_name)) {
                *self.loading_call_counts.entry(relation_name).or_default() += 1;
            }
        }

        // keep each relation that a call asks for, for the function around the call
        for used_operation in used_operations {
            let method_name = link_index.name_key(used_operation.operation_name);

            // compare the call with the ones such as `loaded?`
            if self.performance_lists.relation_check_methods.contains(&method_name)
                && let Some(relation_name) = find_checked_relation(self.file_typing.file_facts, used_operation)
            {
                let checked_relation = (used_operation.operation_fact.function, relation_name);
                self.checked_relations.insert(checked_relation);
            }
        }
    }

    /// Says whether an operation runs a query once for each element of a list. The first read of a lazy relation in a
    /// loop counts for all of its reads there.
    pub(super) fn is_loop_query(&mut self, used_operation: &UsedOperation, has_query: bool) -> bool {
        let relation_read = match used_operation.object_type.is_relation {
            true if has_query => self.find_many_relation(used_operation),
            true => None,
            false => self.find_lazy_relation(used_operation),
        };
        if relation_read.is_none() && !has_query {
            return false;
        }

        // leave out a relation that the code around the operation checks for, because the rows can bring it
        let is_checked_relation = relation_read.is_some_and(|relation_read| {
            let checked_relation = (used_operation.operation_fact.function, relation_read.relation_name);
            self.checked_relations.contains(&checked_relation)
        });
        if is_checked_relation || self.finds_every_relation(used_operation) {
            return false;
        }

        // find what repeats the query
        let is_limited_read = self.is_limited_read(used_operation);
        let object_contexts = self.list_object_contexts(used_operation, has_query);
        let repeating_context =
            self.find_repeating_context(used_operation.operation_fact, &object_contexts, is_limited_read);
        let Some(context_id) = repeating_context else {
            return false;
        };

        // keep the first read of the relation in this loop
        match relation_read {
            Some(relation_read) if relation_read.keeps_rows => {
                self.found_relations
                    .insert((context_id, relation_read.owner_class, relation_read.relation_name))
            }
            _ => true,
        }
    }

    /// Adds a query that runs once for each element. The text says if the query runs even after the code loads the
    /// relation early.
    pub(super) fn add_loop_query(&mut self, used_operation: &UsedOperation) {
        let link_index = self.file_typing.link_index;
        let method_roles = link_index.find_method_roles(used_operation.operation_name);
        let ignores_loaded_rows = used_operation.object_type.is_relation
            && (method_roles.queried_values.has(QueriedValues::LOADED_RELATION)
                || self.find_many_relation(used_operation).is_none())
            && !used_operation.has_block(self.file_typing);

        // write the note after the names of the calls
        let mut operation_text = used_operation.describe_operation(self.file_typing);
        if ignores_loaded_rows {
            operation_text.push_str(LOADING_NOTE);
        }
        self.add_described_candidate(&self.performance_lists.loop_query, used_operation, operation_text);
    }

    /// Finds the relation of many rows that an operation reads, as `rental.bikes.each` does. A query with a condition of
    /// its own, such as `rental.bikes.where(electric: true).each`, reads other rows.
    fn find_many_relation(&self, used_operation: &UsedOperation) -> Option<RelationRead> {
        let file_typing = self.file_typing;
        let Expression::Call {
            object_value: owner_value,
            method_name: relation_name,
            ..
        } = file_typing.file_facts.expression(used_operation.object_value)
        else {
            return None;
        };
        let owner_type = file_typing.value_type(owner_value);
        matches!(owner_type.kind, ValueKind::Row | ValueKind::Object).then(|| RelationRead {
            owner_class: owner_type.class,
            relation_name,
            keeps_rows: used_operation.find_query_result(file_typing).reads_every_row(),
        })
    }

    /// Finds the relation that an operation reads from the database for one of many rows. The rows came without the
    /// relation.
    fn find_lazy_relation(&self, used_operation: &UsedOperation) -> Option<RelationRead> {
        let (file_typing, object_type) = (self.file_typing, used_operation.object_type);
        if object_type.kind != ValueKind::Row || !object_type.is_item {
            return None;
        }
        let link_index = file_typing.link_index;
        let used_type = file_typing.value_type(used_operation.operation_fact.expression);
        let own_relation = RelationRead {
            owner_class: object_type.class,
            relation_name: used_operation.operation_name,
            keeps_rows: true,
        };

        // return a relation that a model loads as the code reads its property
        if !link_index.class_roles(object_type.class).has(ClassRoles::ENTITY) {
            let is_lazy_read = self.reads_model_property(used_operation) && used_type.is_lazy && used_type.holds_rows();
            let has_eager_loading = link_index.has_eager_loading(file_typing.linked_file.project_id);
            return (is_lazy_read && !has_eager_loading).then_some(own_relation);
        }

        // return a relation whose rows an entity loads as the code reads them
        if used_type.is_lazy && used_type.kind == ValueKind::Rows {
            return Some(own_relation);
        }

        // return a relation whose one row an entity loads as the code reads a member of it that is no key
        let member_name = link_index.name_key(used_operation.operation_name);
        if !object_type.is_lazy || self.performance_lists.key_members.contains(&member_name) {
            return None;
        }
        match file_typing.file_facts.expression(used_operation.object_value) {
            Expression::Call {
                object_value,
                method_name: member_name,
                ..
            }
            | Expression::Property {
                object_value,
                property_name: member_name,
            } => Some(RelationRead {
                owner_class: file_typing.value_type(object_value).class,
                relation_name: member_name,
                keeps_rows: true,
            }),
            _ => Some(RelationRead {
                relation_name: NO_FACT,
                ..own_relation
            }),
        }
    }

    /// Says whether an operation reads a property of a model's row. A language whose queries keep their rows reads one by
    /// a call with no method behind it.
    fn reads_model_property(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        match used_operation.operation_kind {
            OperationKind::Property => true,
            OperationKind::Method if link_index.language_data.keeps_query_rows => {
                let method_roles = link_index.find_method_roles(used_operation.operation_name);
                let call_value = used_operation.operation_fact.expression;
                method_roles.result_on_row != MethodResult::SameValue
                    && self.file_typing.called_function(call_value).is_none()
            }
            _ => false,
        }
    }

    /// Says whether a call such as `$order->loadMissing('customer')` finds every relation that it names on its rows, so
    /// that it runs no query.
    fn finds_every_relation(&self, used_operation: &UsedOperation) -> bool {
        let (file_typing, link_index) = (self.file_typing, self.file_typing.link_index);
        let method_name = link_index.name_key(used_operation.operation_name);
        if !self.performance_lists.missing_relation_methods.contains(&method_name) {
            return false;
        }

        // read the names of the relations. a call with names that the link cannot read may find them all
        let argument_values = file_typing.file_facts.list_values(used_operation.argument_list);
        let Some(relation_names) = file_typing.list_relation_names(argument_values) else {
            return true;
        };

        // take the loaded relations of a serializer's row from the code that passes the row to it
        let passed_row = file_typing.find_passed_row(used_operation.object_value);
        let relation_set_id = passed_row.unwrap_or(used_operation.object_type).relation_set_id;
        let loaded_relations = &link_index.loaded_relations;
        let is_declared_relation_set =
            passed_row.is_none() && loaded_relations.is_declared_relation_set(relation_set_id);
        relation_names.iter().all(|relation_name| {
            let relation_path = to_relation_path(relation_name);

            // count the calls that load the relation, because this one is among them. the row of a declared type brings
            // what its file loads
            let loading_calls = self.loading_call_counts.get(relation_path).copied();
            let is_loaded_elsewhere = !is_declared_relation_set || loading_calls.unwrap_or_default() > 1;
            is_loaded_elsewhere && loaded_relations.contains_relation(relation_set_id, relation_path)
        })
    }

    /// Says whether an operation reads a limited number of rows.
    fn is_limited_read(&self, used_operation: &UsedOperation) -> bool {
        let link_index = self.file_typing.link_index;
        let method_roles = link_index.find_method_roles(used_operation.operation_name);
        used_operation.object_type.is_limited
            || method_roles.result_on_query == MethodResult::LimitedRows
            || self.has_finder_limit(used_operation)
    }
}

/// Finds the relation that a call asks for, as `$order->relationLoaded('customer')` and `rental.bikes.loaded?` do.
fn find_checked_relation(file_facts: &FileFacts, used_operation: &UsedOperation) -> Option<FactId> {
    let own_arguments = file_facts.list_values(used_operation.argument_list);
    let (argument_values, relation_name) = match file_facts.expression(used_operation.object_value) {
        Expression::Call {
            method_name,
            argument_list,
            ..
        } if own_arguments.is_empty() => (file_facts.list_values(argument_list), Some(method_name)),
        _ => (own_arguments, None),
    };

    // read the relation from the only argument, or from the name of the call before it
    match argument_values {
        [] => relation_name,
        [relation_value] => match file_facts.expression(*relation_value) {
            Expression::Text(named_relation) => Some(named_relation),
            _ => None,
        },
        _ => None,
    }
}
