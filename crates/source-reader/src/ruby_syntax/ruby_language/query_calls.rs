//! Types the relations of a row and the calls on a query. A relation to many rows is a query too, because Rails runs none
//! before the code reads the rows.

use super::declared_relations::INCLUDING_OWNER;
use super::method_calls::MethodCall;
use crate::name_table::FactId;
use crate::ruby_syntax::relation_names::to_snake_case;
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::loaded_relations::{ALL_RELATIONS_LOADED, NO_RELATIONS_LOADED};
use crate::untyped_languages::name_roles::{MethodResult, MethodRoles};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the class whose models read their rows with `all`. The method only starts a query in Rails and in Mongoid.
const READING_MODEL: &str = "Sequel::Model";

/// Names the method that reads every row of a query in Sequel.
const READING_METHOD: &str = "all";

/// Lists the starts of the scopes that Rails adds for a file or a text of a model, such as `with_attached_photo`.
const LOADING_SCOPE_STARTS: [&str; 2] = ["with_attached_", "with_rich_text_"];

/// Ends the name of the scope that also loads the pictures of a text.
const EMBEDS_END: &str = "_and_embeds";

/// Lists the methods whose rows load no relation one by one: they raise an error, or they load it for all rows at once.
const STRICT_METHODS: [&str; 2] = ["preload_associations_lazily", "strict_loading"];

/// Lists the ends of the relation behind a file of a model, as `photo_attachment` is behind `photo`.
const ATTACHMENT_ENDS: [&str; 2] = ["_attachment", "_attachments"];

/// Names the method that adds a condition to a query.
const CONDITION_METHOD: &str = "where";

/// Names the column that holds the key of a row.
const KEY_COLUMN: &str = "id";

/// Limits the calls between rows and the keys that code takes from them.
const MAXIMUM_KEY_CALLS: usize = 4;

/// Starts the name of the relation behind a text of a model.
const RICH_TEXT_START: &str = "rich_text_";

/// Returns the one row of a relation, or the query for its many rows. The rows of an embedded relation are a list.
pub(super) fn type_relation(
    file_typing: &FileTyping<'_, '_>,
    object_type: ValueType,
    relation_type: ValueType,
    relation_name: FactId,
) -> ValueType {
    if !relation_type.is_lazy {
        return match relation_type.kind {
            ValueKind::ManyRelation => ValueType::new(ValueKind::List, relation_type.class),
            _ => file_typing.link_index.type_object(relation_type.class),
        };
    }
    let mut related_rows = file_typing.type_related_rows(object_type, relation_type, relation_name);
    related_rows.is_lazy &= !loads_file(file_typing, object_type, relation_name);

    // count the owner as loaded if a module of its class declares the relation
    let (link_index, relation_set_id) = (file_typing.link_index, related_rows.relation_set_id);
    let loaded_relations = &link_index.loaded_relations;
    if loaded_relations.contains_relation(relation_type.relation_set_id, INCLUDING_OWNER) {
        let owner_name = to_snake_case(link_index.own_class_name(object_type.class));
        related_rows.relation_set_id = loaded_relations.add_relation_names(relation_set_id, [owner_name.as_str()]);
    }
    match related_rows.kind {
        ValueKind::Rows => ValueType {
            kind: ValueKind::Query,
            is_relation: true,
            is_limited: relation_type.is_limited,
            ..related_rows
        },
        _ => related_rows,
    }
}

/// Says whether a row brings the relation behind its file or its text, as the rows of
/// `includes(photo_attachment: :blob)` do.
fn loads_file(file_typing: &FileTyping<'_, '_>, object_type: ValueType, relation_name: FactId) -> bool {
    let link_index = file_typing.link_index;
    if object_type.relation_set_id == NO_RELATIONS_LOADED {
        return false;
    }

    // compare each name that Rails gives the relation behind the file
    let name_text = link_index.name_table.text(relation_name);
    let is_relation_loaded = |inner_name: String| {
        link_index
            .loaded_relations
            .contains_relation(object_type.relation_set_id, &inner_name)
    };

    // try the names of an attachment first, and then the name of a rich text
    let mut attachment_ends = ATTACHMENT_ENDS.iter();
    attachment_ends.any(|attachment_end| is_relation_loaded(format!("{name_text}{attachment_end}")))
        || is_relation_loaded(format!("{RICH_TEXT_START}{name_text}"))
}

/// Types a call on a query.
pub(super) fn type_query_call(
    file_typing: &FileTyping<'_, '_>,
    method_call: MethodCall,
    query_type: ValueType,
    method_roles: MethodRoles,
) -> ValueType {
    let argument_values = file_typing.file_facts.list_values(method_call.argument_list);
    let method_result = method_roles.find_query_result(has_block(file_typing.file_facts, argument_values));

    // return the rows for a call that reads them, and what its block makes of them
    if method_roles.returns_closure_results {
        return type_closure_results(file_typing, argument_values);
    }
    match method_result {
        MethodResult::Rows => return query_type.to_rows(ValueKind::Rows),
        MethodResult::RowOfRows => return query_type.to_rows(ValueKind::Row),
        MethodResult::ValueOfRows => return ValueType::UNKNOWN,
        MethodResult::Row if takes_row_count(file_typing.file_facts, method_roles, argument_values) => {
            return query_type.to_rows(ValueKind::Rows);
        }
        _ => {}
    }

    // read the rows of a table and of a Sequel model with `all`
    let link_index = file_typing.link_index;
    let method_name = link_index.name_table.text(method_call.written_name);
    let is_reading_model = |model_name: FactId| link_index.is_type(query_type.class, model_name);
    let reads_with_all =
        query_type.class.is_none() || link_index.name_table.find(READING_MODEL).is_some_and(is_reading_model);
    if method_name == READING_METHOD && reads_with_all {
        return query_type.to_rows(ValueKind::Rows);
    }

    // go on with a new query, whose rows bring what the scope of a file or of a text loads
    let started_query = to_unread_query(file_typing, method_call.object_value, query_type);
    if let Some(relation_name) = find_scoped_relation(method_name) {
        let loaded_relations = &link_index.loaded_relations;
        return ValueType {
            relation_set_id: loaded_relations.add_relation_names(started_query.relation_set_id, [relation_name]),
            ..started_query
        };
    }

    // count every relation as loaded for rows that raise an error in the place of a query
    if STRICT_METHODS.contains(&method_name) {
        return ValueType {
            relation_set_id: ALL_RELATIONS_LOADED,
            ..started_query
        };
    }

    // count the rows that the code already knows the keys of as limited
    if method_name == CONDITION_METHOD && finds_known_rows(file_typing, argument_values) {
        return ValueType {
            is_limited: true,
            ..started_query
        };
    }
    file_typing.type_query_call(
        method_call.object_value,
        started_query,
        method_roles,
        method_call.argument_list,
    )
}

/// Says whether a condition such as `where(id: rental_ids)` looks rows up by their keys, or one such as
/// `where(rental_id: part.map(&:id))` finds the rows behind the ones of a batch or a page. The keys of another query's
/// rows can be any number.
fn finds_known_rows(file_typing: &FileTyping<'_, '_>, argument_values: &[FactId]) -> bool {
    let file_facts = file_typing.file_facts;
    argument_values
        .iter()
        .any(|argument_value| match file_facts.expression(*argument_value) {
            Expression::NamedArgument {
                argument_name,
                argument_value: key_values,
            } => {
                let is_key_column = file_typing.link_index.name_table.text(argument_name) == KEY_COLUMN;
                is_key_column && !file_typing.value_type(key_values).is_query()
                    || reads_limited_rows(file_typing, key_values)
            }
            _ => false,
        })
}

/// Says whether keys come from rows that the code limits, as `part.map(&:id).uniq` does in a batch.
fn reads_limited_rows(file_typing: &FileTyping<'_, '_>, key_values: FactId) -> bool {
    let mut next_value = key_values;
    for _ in 0..MAXIMUM_KEY_CALLS {
        let value_type = file_typing.value_type(next_value);
        if value_type.is_limited && (value_type.is_query() || value_type.kind == ValueKind::Rows) {
            return true;
        }

        // go back to what the call is made on
        let Expression::Call { object_value, .. } = file_typing.file_facts.expression(next_value) else {
            return false;
        };
        next_value = object_value;
    }
    false
}

/// Returns the query that a new condition makes out of a relation. Its rows come from the database again, so they bring
/// only what the relation itself loads.
pub(super) fn to_unread_query(
    file_typing: &FileTyping<'_, '_>,
    relation_value: FactId,
    query_type: ValueType,
) -> ValueType {
    if !query_type.is_loaded_relation() {
        return query_type;
    }
    let link_index = file_typing.link_index;
    let relation_type = match file_typing.file_facts.expression(relation_value) {
        Expression::Call {
            object_value,
            method_name,
            ..
        } => find_relation_type(file_typing, object_value, method_name),
        _ => None,
    };
    let own_relation_set_id = relation_type
        .map(|relation_type| relation_type.relation_set_id)
        .unwrap_or_else(|| link_index.default_relation_set_id(query_type.class));
    ValueType {
        is_lazy: true,
        relation_set_id: own_relation_set_id,
        ..query_type
    }
}

/// Finds what the model of a row declares for a relation to many rows.
pub(super) fn find_relation_type(
    file_typing: &FileTyping<'_, '_>,
    object_value: FactId,
    relation_name: FactId,
) -> Option<ValueType> {
    let link_index = file_typing.link_index;
    let row_type = file_typing.find_member_owner(object_value, relation_name);
    let relation_function = link_index.find_method(row_type.class.to_project()?, relation_name)?;
    let relation_type = link_index.linked_function(relation_function)?.result_type;
    (relation_type.kind == ValueKind::ManyRelation).then_some(relation_type)
}

/// Types what a call such as `map` returns: a list of what its block returns for each element.
pub(super) fn type_closure_results(file_typing: &FileTyping<'_, '_>, argument_values: &[FactId]) -> ValueType {
    let file_facts = file_typing.file_facts;
    let closure_context =
        argument_values
            .last()
            .and_then(|argument_value| match file_facts.expression(*argument_value) {
                Expression::Closure(context_id) => file_facts.contexts.get(context_id as usize),
                _ => None,
            });

    // keep the rows that a relation of each row brings
    let returned_type = closure_context.map_or(ValueType::UNKNOWN, |closure_context| {
        file_typing.value_type(closure_context.returned_value)
    });
    match returned_type.kind {
        ValueKind::Row | ValueKind::Rows | ValueKind::Query => returned_type.to_rows(ValueKind::Rows),
        ValueKind::Object => returned_type.to_list(),
        ValueKind::Pending => ValueType::PENDING,
        _ => ValueType::UNKNOWN,
    }
}

/// Says whether a call gives a block to its method.
pub(super) fn has_block(file_facts: &FileFacts, argument_values: &[FactId]) -> bool {
    argument_values
        .last()
        .is_some_and(|argument_value| matches!(file_facts.expression(*argument_value), Expression::Closure(_)))
}

/// Says whether a call such as `first(5)` gives its method the number of rows. `first(name: "Ana")` looks for one row.
pub(super) fn takes_row_count(file_facts: &FileFacts, method_roles: MethodRoles, argument_values: &[FactId]) -> bool {
    method_roles.takes_row_count
        && argument_values.first().is_some_and(|argument_value| {
            !matches!(
                file_facts.expression(*argument_value),
                Expression::NamedArgument { .. } | Expression::Array(_) | Expression::Closure(_)
            )
        })
}

/// Finds the relation that a scope of a file or of a text loads.
pub(super) fn find_scoped_relation(method_name: &str) -> Option<&str> {
    let mut scope_starts = LOADING_SCOPE_STARTS.iter();
    let relation_name = scope_starts.find_map(|scope_start| method_name.strip_prefix(scope_start))?;
    Some(relation_name.strip_suffix(EMBEDS_END).unwrap_or(relation_name))
}
