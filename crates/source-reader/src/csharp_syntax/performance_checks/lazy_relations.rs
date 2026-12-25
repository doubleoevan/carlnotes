//! Finds a relation that Entity Framework loads with a query of its own on each round of a loop.
//!
//! A virtual relation of an entity loads this way only if the program turns lazy loading on. The older Entity Framework
//! does it with no setting. A property that calls a lazy loader does it too.

use std::collections::HashSet;

use super::PerformanceReader;
use super::repeating_contexts::RunFrequency;
use crate::csharp_syntax::called_methods::{MethodKey, RelationRead};
use crate::csharp_syntax::performance_lists::CSharpPerformanceLists;
use crate::linked_checks::NameSet;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{Expression, FactId, NO_FACT, OperationKind, to_operation_index};
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::{MEMBER_CONSTANT, MEMBER_LAZY_RELATION, MEMBER_VIRTUAL, TypeMember};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::list_outside_names;

/// Limits the calls, the names and the relations between a row and its table.
const MAXIMUM_ROW_STEPS: usize = 32;

/// Names a relation that a query loads with its rows.
#[derive(Clone, Copy, Debug)]
pub(super) struct LoadedRelation {
    /// Marks the query before the call that names the relation.
    query_id: FactId,
    /// Names the relation, or nothing for a call that names it in a text.
    pub relation_name: FactId,
    /// Marks the function with the query.
    pub function_id: FactId,
}

/// Holds where the rows of a loop come from.
struct RowOrigin {
    /// Lists the values between a row and its table.
    origin_ids: Vec<FactId>,
    /// Says whether the file shows the table. A query of another method can load any relation.
    has_table: bool,
    /// Names the method of the read that returns the rows or their query, if one does.
    returning_method: Option<MethodKey>,
}

/// Finds the entities whose virtual relations load on their first read. The newer Entity Framework loads relations this
/// way only if the program turns lazy loading on. The older Entity Framework does so with no setting.
pub(crate) fn find_lazy_entities(
    link_index: &LinkIndex<'_>,
    performance_lists: &CSharpPerformanceLists,
) -> HashSet<u32> {
    // say which types lead to an entity
    let loop_lists = &performance_lists.loop_query;
    let mut entity_sources = NameSet::default();
    if loop_lists.has_lazy_loading {
        entity_sources.extend(&loop_lists.entity_sources);
    }
    if !loop_lists.has_lazy_setting {
        entity_sources.extend(&loop_lists.lazy_entity_sources);
    }

    // start with the entities that a context or a configuration names
    let project_types = &link_index.project_types;
    let mut waiting_types: Vec<ValueType> = Vec::new();
    for type_id in (0..).take(project_types.len()) {
        // the type argument of a supertype names an entity
        let mut entity_supertypes: Vec<ValueType> = project_types.list_supertypes(type_id).to_vec();
        entity_supertypes.retain(|written_supertype| {
            let outside_names = list_outside_names(link_index, *written_supertype);
            outside_names.iter().any(|type_name| entity_sources.contains(type_name))
        });

        // pass over a type with no such supertype
        if entity_supertypes.is_empty() {
            continue;
        }

        // the tables of a context name its other entities
        let table_members = project_types.list_every_member(type_id).iter().filter(|type_member| {
            let table_name = type_member.value_type.base_type.to_outside();
            table_name.is_some_and(|table_name| performance_lists.queries.table_types.contains(&table_name))
        });
        waiting_types.extend(entity_supertypes);
        waiting_types.extend(table_members.map(|table_member| table_member.value_type));
    }

    // go on with the types that a relation of an entity leads to
    let mut lazy_entities = HashSet::new();
    while let Some(entity_type) = waiting_types.pop() {
        let Some(entity_id) = to_entity_id(link_index, entity_type) else {
            continue;
        };
        if !lazy_entities.insert(entity_id) {
            continue;
        }

        // each virtual member of the entity leads to another one
        let entity_lineage = project_types.list_lineage(entity_id);
        let entity_members = entity_lineage
            .iter()
            .flat_map(|type_id| project_types.list_every_member(*type_id));
        waiting_types.extend(
            entity_members
                .filter(|entity_member| is_virtual(entity_member))
                .map(to_relation_type),
        );
    }
    lazy_entities
}

/// Says whether a subclass can replace a member, as the class does that loads a relation on its first read.
fn is_virtual(type_member: &TypeMember) -> bool {
    type_member.flags & MEMBER_VIRTUAL != 0 && !type_member.is_method()
}

/// Returns the type of a relation as the one type argument of a list, for a relation to one row and to many.
fn to_relation_type(type_member: &TypeMember) -> ValueType {
    let relation_type = type_member.value_type;
    if relation_type.base_type.to_project().is_some() {
        ValueType::elements_of(relation_type.base_type)
    } else {
        relation_type
    }
}

/// Returns the class of the read that a type's one type argument names. An enum is no entity.
fn to_entity_id(link_index: &LinkIndex<'_>, entity_type: ValueType) -> Option<u32> {
    let project_types = &link_index.project_types;
    let entity_id = project_types.to_first_type_part(entity_type.argument_type.to_project()?);
    let entity_members = project_types.list_every_member(entity_id);

    // every member of an enum is a constant
    let is_enum = !entity_members.is_empty()
        && entity_members
            .iter()
            .all(|type_member| type_member.flags & MEMBER_CONSTANT != 0);
    (!is_enum).then_some(entity_id)
}

impl PerformanceReader<'_, '_, '_> {
    /// Finds the relations that the file's queries load with their rows.
    pub(super) fn read_loaded_relations(&mut self) {
        let relation_operations = &self.performance_lists.loop_query.loaded_relation_operations;
        let file_facts = self.file_typing.file_facts();
        for operation_fact in &file_facts.operations {
            // a text can name any relation, and the walk keeps no text
            if operation_fact.kind == OperationKind::Call && relation_operations.contains(&operation_fact.name) {
                let first_argument = file_facts.first_argument(operation_fact);
                if first_argument.is_some_and(|argument_id| file_facts.is_constant(argument_id)) {
                    self.loaded_relations.push(LoadedRelation {
                        query_id: operation_fact.receiver,
                        relation_name: NO_FACT,
                        function_id: operation_fact.function,
                    });
                }
            }

            // a lambda names a relation by reading it
            if operation_fact.kind != OperationKind::Read {
                continue;
            }
            for context_id in self.list_outer_contexts(operation_fact.context) {
                let context_fact = &file_facts.contexts[context_id as usize];
                if relation_operations.contains(&context_fact.name) {
                    self.loaded_relations.push(LoadedRelation {
                        query_id: context_fact.receiver,
                        relation_name: operation_fact.name,
                        function_id: operation_fact.function,
                    });
                }
            }
        }
    }

    /// Adds the first read of a relation that loads anew for each row of a loop. The link finds out later whether the
    /// method that returns the rows loads the relation with them.
    pub(super) fn read_lazy_relation(&mut self, used_operation: &UsedOperation) {
        let operation_fact = &used_operation.operation_fact;
        let run_frequency = self.frequency_of_context(operation_fact.context);
        let is_repeated_read = matches!(run_frequency, RunFrequency::WhileTrue | RunFrequency::EachItem);
        if operation_fact.kind != OperationKind::Read || !is_repeated_read || !self.is_lazy_relation(used_operation) {
            return;
        }

        // a relation is in memory after its first read
        if !self
            .read_relations
            .insert((operation_fact.receiver, operation_fact.name))
        {
            return;
        }

        // the query can load the relation with its rows
        let row_origin = self.find_row_origin(operation_fact.receiver);
        if self.is_loaded_relation(&row_origin, operation_fact.name) {
            return;
        }

        // wait for the link if a method returns the rows, because its file can come later
        let check_name = &self.performance_lists.loop_query.check_name;
        let found_candidate = used_operation.to_candidate(self.file_typing, check_name);
        let Some(returning_method) = row_origin.returning_method else {
            self.found_candidates.push(found_candidate);
            return;
        };
        let relation_read = RelationRead {
            relation_name: operation_fact.name,
            file_id: self.file_typing.file_scope.file_id,
            line: found_candidate.line,
            operation_text: found_candidate.operation_text,
        };
        self.called_methods.add_relation_read(returning_method, relation_read);
    }

    /// Says whether a read loads a relation with a query of its own.
    fn is_lazy_relation(&self, used_operation: &UsedOperation) -> bool {
        let Some(found_member) = used_operation.operation_resolution.found_member else {
            return false;
        };

        // a property that calls a lazy loader needs no setting of the program
        let type_member = &found_member.type_member;
        if type_member.flags & MEMBER_LAZY_RELATION != 0 {
            return true;
        }
        let lazy_entities = &self.performance_lists.loop_query.lazy_entities;
        if !is_virtual(type_member) || lazy_entities.is_empty() {
            return false;
        }

        // both the row and what the relation leads to have to be entities
        let link_index = self.file_typing.link_index();
        let row_type = used_operation.operation_resolution.receiver_type.base_type.to_project();
        let is_entity = row_type.is_some_and(|type_id| {
            let row_lineage = link_index.project_types.list_lineage(type_id);
            row_lineage.iter().any(|type_id| lazy_entities.contains(type_id))
        });

        // a relation to many rows names the entity of its list
        let related_id = to_entity_id(link_index, to_relation_type(type_member));
        is_entity && related_id.is_some_and(|related_id| lazy_entities.contains(&related_id))
    }

    /// Says whether the query of a row loads a relation. A query that the file does not show counts as loading each
    /// relation that the file loads anywhere.
    fn is_loaded_relation(&self, row_origin: &RowOrigin, relation_name: FactId) -> bool {
        self.loaded_relations.iter().any(|loaded_relation| {
            let is_same_relation =
                loaded_relation.relation_name == NO_FACT || loaded_relation.relation_name == relation_name;
            is_same_relation && (!row_origin.has_table || row_origin.origin_ids.contains(&loaded_relation.query_id))
        })
    }

    /// Follows a row back to its table, or to the method that returns it, over the calls, the names and the relations
    /// between them.
    fn find_row_origin(&mut self, row_id: FactId) -> RowOrigin {
        let (mut origin_ids, mut has_table) = (Vec::new(), false);
        let mut current_id = row_id;
        while origin_ids.len() < MAXIMUM_ROW_STEPS {
            origin_ids.push(current_id);

            // a query on a table has the table's type too, so the walk goes on over its calls
            let value_type = self.file_typing.type_of(current_id);
            has_table |= self.is_table_type(value_type);
            current_id = match self.file_typing.file_facts().expression(current_id) {
                Expression::Element(list_id) => list_id,
                Expression::Typed { origin_id, .. } => origin_id,
                Expression::Awaited(task_id) => task_id,
                Expression::Member { receiver_id, .. } if !has_table => receiver_id,
                Expression::Result { receiver_id, .. } if self.file_typing.find_origin_member(current_id).is_none() => {
                    receiver_id
                }
                _ => break,
            };
        }

        // the walk ends at a call of a method of the read, if one returns the rows or the query
        let last_operation = to_operation_index(current_id)
            .and_then(|operation_index| UsedOperation::read(self.file_typing, operation_index));
        RowOrigin {
            origin_ids,
            has_table,
            returning_method: last_operation.and_then(|last_operation| self.find_called_method(&last_operation)),
        }
    }
}
