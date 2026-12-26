//! Types the relations that the models declare, and finds the ones whose rows a column of the owner counts.

use std::collections::{HashMap, HashSet};

use super::RubyLanguage;
use super::method_calls::MethodCall;
use super::query_calls::{find_relation_type, type_relation};
use crate::name_table::FactId;
use crate::ruby_syntax::relation_names::{to_plural, to_snake_case};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, FileFacts, FunctionFact, TRUE_TEXT, TypeKind};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::loaded_relations::NO_RELATIONS_LOADED;
use crate::untyped_languages::used_operations::UsedOperation;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the macros whose rows know the object that owns them.
const OWNER_MACROS: [&str; 6] = [
    "embeds_many",
    "embeds_one",
    "has_many",
    "has_one",
    "one_to_many",
    "one_to_one",
];

/// Lists the macros of Mongoid whose rows are a part of their owner's own row.
const EMBEDDING_MACROS: [&str; 3] = ["embedded_in", "embeds_many", "embeds_one"];

/// Ends the name of the method that returns the query of a relation in Sequel, as in `album.tracks_dataset`.
const DATASET_END: &str = "_dataset";

/// Ends the name of the method that returns the keys of a relation's rows.
const KEY_LIST_METHOD_END: &str = "_ids";

/// Names the option that reads the rows through another relation. Such rows do not know their owner.
const THROUGH_OPTION: &str = "through";

/// Names the option that names the relation back to the owner.
const INVERSE_OPTION: &str = "inverse_of";

/// Names the option that keeps Rails from looking for the relation back to the owner.
const FOREIGN_KEY_OPTION: &str = "foreign_key";

/// Names the option that gives owners of several classes one name.
const OWNER_NAME_OPTION: &str = "as";

/// Stands for the owner's relation if a module declares the relation. Each class with the module gives it its own name.
pub(super) const INCLUDING_OWNER: &str = "*owner";

/// Names the option that counts the rows of a relation in a column of their owner.
const COUNTER_OPTION: &str = "counter_cache";

/// Names the setting of the counter that names its column.
const COLUMN_SETTING: &str = "column";

/// Names the macro of a row that belongs to an owner.
const CHILD_MACRO: &str = "belongs_to";

/// Ends the name of the column that counts the rows of a relation.
const COUNTER_END: &str = "_count";

/// Lists the methods that read the column in the place of the rows.
const COUNTED_METHODS: [&str; 4] = ["any?", "empty?", "none?", "size"];

/// Holds the relations whose rows a column of their owner counts.
#[derive(Clone, Debug, Default)]
pub(super) struct CountedRelations {
    /// Lists the columns that count the rows of a class, by the class's name.
    child_columns: HashMap<FactId, Vec<String>>,
    /// Holds each relation that names its column itself, by the owner's class and the relation.
    owner_relations: HashSet<(FactId, FactId)>,
}

impl CountedRelations {
    /// Adds the relations of a file that a column counts.
    pub(super) fn add_file(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for (function_fact, macro_name, argument_list) in list_declared_relations(file_facts) {
            // look for the option of the counter and for the class around the relation
            let argument_values = file_facts.list_values(argument_list);
            let counter_value = find_option_value(link_index, file_facts, argument_values, COUNTER_OPTION);
            let owner_type = link_index.linked_type(linked_file.first_type_id.saturating_add(function_fact.owner));
            let (Some(counter_value), Some(owner_type)) = (counter_value, owner_type) else {
                continue;
            };

            // keep the column that `belongs_to` names, or the one that Rails names after the class
            if link_index.name_table.text(macro_name) == CHILD_MACRO {
                let class_name = link_index.own_name(owner_type.name);
                let column_name = to_counter_column(link_index, file_facts, counter_value, class_name);
                let child_columns = self.child_columns.entry(owner_type.name).or_default();
                child_columns.extend(column_name);

            // mark the relation of an owner that names the column itself
            } else {
                self.owner_relations.insert((owner_type.name, function_fact.name));
            }
        }
    }

    /// Says whether a class or one of its parents counts its rows in a column of their owner.
    fn has_child_column(&self, link_index: &LinkIndex<'_>, child_class: TypeRef, column_name: &str) -> bool {
        let Some(child_type) = child_class.to_project() else {
            return false;
        };

        // compare the columns of the class and of its parents
        let has_column = |class_name: FactId| {
            let child_columns = self.child_columns.get(&class_name);
            child_columns.is_some_and(|child_columns| child_columns.iter().any(|name_text| name_text == column_name))
        };

        // stop at the first class with the column
        let found_column = link_index
            .visit_type_and_ancestors(child_type, |_, linked_type| has_column(linked_type.name).then_some(()));
        found_column.is_some()
    }
}

impl RubyLanguage<'_> {
    /// Says whether a call such as `rental.bikes.size` reads the number of rows from a column of their owner.
    pub(super) fn reads_counter(&self, file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> bool {
        let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
        let method_name = link_index.name_table.text(used_operation.operation_name);
        let has_argument = !file_facts.list_values(used_operation.argument_list).is_empty();
        if !used_operation.object_type.is_relation || has_argument || !COUNTED_METHODS.contains(&method_name) {
            return false;
        }

        // read the relation and its owner from the call
        let Expression::Call {
            object_value,
            method_name: relation_name,
            ..
        } = file_facts.expression(used_operation.object_value)
        else {
            return false;
        };

        // name the owner and the column that Rails would name after the relation
        let owner_type = file_typing.value_type(object_value).class.to_project();
        let owner_name = owner_type.and_then(|type_id| Some(link_index.linked_type(type_id)?.name));
        let column_name = format!("{}{COUNTER_END}", link_index.name_table.text(relation_name));

        // look for the column at the class of the rows and at the class of the owner
        let counted_relations = &self.ruby_declarations.borrow().counted_relations;
        let is_owner_relation =
            |owner_name: FactId| counted_relations.owner_relations.contains(&(owner_name, relation_name));
        owner_name.is_some_and(is_owner_relation)
            || counted_relations.has_child_column(link_index, used_operation.object_type.class, &column_name)
    }
}

/// Types the relation that a macro such as `has_many :bikes` declares in the body of a model.
pub(super) fn type_declared_relation(
    file_typing: &FileTyping<'_, '_>,
    method_call: MethodCall,
    relation_kind: ValueKind,
) -> ValueType {
    let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
    let argument_values = file_facts.list_values(method_call.argument_list);
    let related_class = argument_values.first().map_or(TypeRef::NONE, |related_value| {
        file_typing.value_type(*related_value).class
    });

    // take what the scope of the relation loads, and whether it limits the rows
    let scope_type = argument_values.iter().find_map(|argument_value| {
        let Expression::Closure(context_id) = file_facts.expression(*argument_value) else {
            return None;
        };
        let closure_context = file_facts.contexts.get(context_id as usize)?;
        Some(file_typing.value_type(closure_context.returned_value))
    });
    let scope_query = scope_type.filter(|scope_type| scope_type.is_query());

    // add what the scope loads to what the class loads for every row
    let loaded_relations = &link_index.loaded_relations;
    let mut relation_set_id = link_index.default_relation_set_id(related_class);
    if let Some(scope_query) = scope_query {
        relation_set_id = loaded_relations.add_relation_set(relation_set_id, scope_query.relation_set_id);
    }

    // count the owner as loaded, because the rows of a relation know the object that they come from
    if let Some(owner_relation) = find_owner_relation(file_typing, method_call) {
        relation_set_id = loaded_relations.add_relation_names(relation_set_id, [owner_relation.as_str()]);
    }

    // mark the rows that do not come with their owner
    let macro_name = link_index.name_table.text(method_call.written_name);
    ValueType {
        is_limited: scope_query.is_some_and(|scope_query| scope_query.is_limited),
        is_lazy: !EMBEDDING_MACROS.contains(&macro_name),
        ..ValueType::with_rows(relation_kind, related_class, relation_set_id)
    }
}

/// Returns the query of a relation that a model of Sequel names with `_dataset` after the relation's own name.
pub(super) fn type_relation_dataset(file_typing: &FileTyping<'_, '_>, method_call: MethodCall) -> Option<ValueType> {
    let name_table = &file_typing.link_index.name_table;
    let relation_text = name_table.text(method_call.written_name).strip_suffix(DATASET_END)?;
    let relation_name = name_table.find(relation_text)?;
    let relation_type = find_relation_type(file_typing, method_call.object_value, relation_name)?;
    Some(ValueType {
        kind: ValueKind::Query,
        is_lazy: true,
        is_relation: true,
        ..relation_type
    })
}

/// Types the keys of a relation's rows, which Rails returns for `rental.bike_ids`. Loaded rows bring their keys.
pub(super) fn type_relation_keys(file_typing: &FileTyping<'_, '_>, method_call: MethodCall) -> Option<ValueType> {
    let name_table = &file_typing.link_index.name_table;
    let related_row_name = name_table
        .text(method_call.written_name)
        .strip_suffix(KEY_LIST_METHOD_END)?;
    let relation_name = name_table.find(&to_plural(related_row_name))?;

    // the keys take a query only if the rows of the relation take one
    let relation_type = find_relation_type(file_typing, method_call.object_value, relation_name)?;
    let relation_query = type_relation(file_typing, method_call.object_type, relation_type, relation_name);
    Some(ValueType {
        is_lazy: relation_query.is_lazy,
        ..ValueType::with_rows(ValueKind::Rows, TypeRef::NONE, NO_RELATIONS_LOADED)
    })
}

/// Finds the relation by which the rows of another relation know their owner.
fn find_owner_relation(file_typing: &FileTyping<'_, '_>, method_call: MethodCall) -> Option<String> {
    let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
    let macro_name = link_index.name_table.text(method_call.written_name);
    if !OWNER_MACROS.contains(&macro_name) {
        return None;
    }

    // read the name that an option gives
    let argument_values = file_facts.list_values(method_call.argument_list);
    let find_option_value = |option_name: &str| find_option_value(link_index, file_facts, argument_values, option_name);
    let to_option_name = |option_value: FactId| match file_facts.expression(option_value) {
        Expression::Text(name_id) => Some(link_index.name_table.text(name_id).to_owned()),
        _ => None,
    };
    if find_option_value(THROUGH_OPTION).is_some() {
        return None;
    }

    // take the name that the code writes. `inverse_of: false` names no relation
    if let Some(inverse_value) = find_option_value(INVERSE_OPTION) {
        return to_option_name(inverse_value);
    }

    // leave out a relation with a written key, because Rails finds no owner for it. `as` names the owner
    if find_option_value(FOREIGN_KEY_OPTION).is_some() {
        return None;
    }
    if let Some(owner_name) = find_option_value(OWNER_NAME_OPTION) {
        return to_option_name(owner_name);
    }

    // take the name of the class. a module does not know the classes that take it in
    let owner_type = link_index.linked_type(method_call.object_type.class.to_project()?)?;
    Some(match owner_type.kind {
        TypeKind::Trait => INCLUDING_OWNER.to_owned(),
        _ => to_snake_case(link_index.own_name(owner_type.name)),
    })
}

/// Returns the column that `belongs_to :rental, counter_cache: true` counts the rows of a class in, or none if the code
/// turns the counter off.
fn to_counter_column(
    link_index: &LinkIndex<'_>,
    file_facts: &FileFacts,
    counter_value: FactId,
    class_name: &str,
) -> Option<String> {
    let default_name = || format!("{}{COUNTER_END}", to_plural(&to_snake_case(class_name)));
    match file_facts.expression(counter_value) {
        Expression::Text(name_id) => match link_index.name_table.text(name_id) {
            TRUE_TEXT => Some(default_name()),
            column_name => Some(column_name.to_owned()),
        },

        // look for the column among the settings of `counter_cache: { active: false, column: :bikes_total }`
        Expression::Array(item_list) => {
            let (setting_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
            let mut setting_texts = setting_pairs.iter().map(|setting_pair| {
                setting_pair.map(|setting_value| match file_facts.expression(setting_value) {
                    Expression::Text(name_id) => link_index.name_table.text(name_id),
                    _ => "",
                })
            });
            let named_column = setting_texts.find(|[setting_name, _]| *setting_name == COLUMN_SETTING);
            Some(named_column.map_or_else(default_name, |[_, column_name]| column_name.to_owned()))
        }
        _ => None,
    }
}

/// Lists the relations that a file declares, each with the name of its macro and the list of its arguments. The facts
/// hold a relation as a method that returns the call of the macro.
pub(super) fn list_declared_relations(file_facts: &FileFacts) -> impl Iterator<Item = (&FunctionFact, FactId, FactId)> {
    file_facts.functions.iter().filter_map(|function_fact| {
        let [returned_value] = function_fact.returned_values[..] else {
            return None;
        };
        match file_facts.expression(returned_value) {
            Expression::Call {
                method_name,
                argument_list,
                ..
            } => Some((function_fact, method_name, argument_list)),
            _ => None,
        }
    })
}

/// Finds the value of an option among the arguments of a call.
pub(super) fn find_option_value(
    link_index: &LinkIndex<'_>,
    file_facts: &FileFacts,
    argument_values: &[FactId],
    option_name: &str,
) -> Option<FactId> {
    argument_values
        .iter()
        .find_map(|argument_value| match file_facts.expression(*argument_value) {
            Expression::NamedArgument {
                argument_name,
                argument_value,
            } if link_index.name_table.text(argument_name) == option_name => Some(argument_value),
            _ => None,
        })
}
