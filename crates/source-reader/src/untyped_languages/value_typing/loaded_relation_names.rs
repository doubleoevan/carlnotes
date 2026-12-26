//! Reads the names of the relations that a call loads, such as `with('customer', 'items.product')` and
//! `leftJoin('o.items', 'i')->addSelect('i')`.

use std::iter;

use super::FileTyping;
use crate::name_table::FactId;
use crate::untyped_languages::fact_builder::MAXIMUM_NAME_BYTES;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, UNKNOWN_EXPRESSION};
use crate::untyped_languages::loaded_relations::{ALL_RELATIONS_LOADED, to_parent_relation};
use crate::untyped_languages::name_roles::MethodResult;
use crate::untyped_languages::used_operations::find_chain_root;
use crate::untyped_languages::value_types::ValueType;

/// Limits the values that the search for the relation names of one call reads. An item of an array takes two of them,
/// its key and its value.
const MAXIMUM_NAME_VALUES: usize = 256;

/// Limits the calls that the search for a join goes back.
const MAXIMUM_CHAIN_CALLS: usize = 64;

/// Limits the joins between a relation and the entity that a query starts from.
const MAXIMUM_JOIN_DEPTH: usize = 8;

impl<'link> FileTyping<'link, '_> {
    /// Returns rows or a query with the relations that the arguments name. An argument that the link cannot read counts
    /// as every relation.
    pub fn add_loaded_relation_names(&self, value_type: ValueType, argument_values: &[FactId]) -> ValueType {
        let loaded_relations = &self.link_index.loaded_relations;
        let relation_names = self.list_relation_names(argument_values);
        ValueType {
            relation_set_id: relation_names.map_or(ALL_RELATIONS_LOADED, |relation_names| {
                loaded_relations
                    .add_relation_names(value_type.relation_set_id, relation_names.iter().map(String::as_str))
            }),
            ..value_type
        }
    }

    /// Lists the relations that the arguments of a call name. Returns nothing if one of them can name any relation, or
    /// if they hold more than the search reads.
    pub fn list_relation_names(&self, argument_values: &[FactId]) -> Option<Vec<String>> {
        let mut relation_names = Vec::new();
        let first_values = argument_values
            .iter()
            .map(|argument_value| (*argument_value, String::new()));
        let mut waiting_values: Vec<(FactId, String)> = first_values.collect();
        let mut remaining_values = MAXIMUM_NAME_VALUES;

        // read each value and then the ones that it holds. they keep the relation around them
        while let Some((name_value, outer_path)) = waiting_values.pop() {
            let item_list = match self.file_facts.expression(name_value) {
                Expression::Text(relation_name) => {
                    let name_text = self.link_index.name_table.text(relation_name);
                    relation_names.push(format!("{outer_path}{name_text}"));
                    continue;
                }

                // read the value of a label. in Ruby the label names a relation too. skip the closure of a relation,
                // which only chooses its rows
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } => {
                    let key_name = self.link_index.language_data.has_label_keys.then_some(argument_name);
                    let relation_path = key_name.map(|key_name| self.join_relation_path(&outer_path, key_name));
                    waiting_values.push((
                        argument_value,
                        relation_path
                            .as_ref()
                            .map_or(outer_path, |relation_path| format!("{relation_path}.")),
                    ));
                    relation_names.extend(relation_path);
                    continue;
                }
                Expression::Closure(_) => continue,
                Expression::Array(item_list) if outer_path.len() <= MAXIMUM_NAME_BYTES => item_list,
                _ => return None,
            };

            // read each key as the name of a relation. an array as its value names the relations of that one
            let item_values = self.file_facts.list_values(item_list);
            remaining_values = remaining_values.checked_sub(item_values.len())?;
            let (item_pairs, _) = item_values.as_chunks::<2>();
            for [item_key, item_value] in item_pairs {
                if *item_key == UNKNOWN_EXPRESSION {
                    waiting_values.push((*item_value, outer_path.clone()));
                    continue;
                }

                // only a text says which relation the key names
                let Expression::Text(key_name) = self.file_facts.expression(*item_key) else {
                    return None;
                };

                // go on with the relations of the relation
                let relation_path = self.join_relation_path(&outer_path, key_name);
                if self.names_inner_relations(*item_value) {
                    waiting_values.push((*item_value, format!("{relation_path}.")));
                }
                relation_names.push(relation_path);
            }
        }

        // return the names, because the search read every one
        Some(relation_names)
    }

    /// Adds the name of a relation to the names of the relations around it.
    fn join_relation_path(&self, outer_path: &str, relation_name: FactId) -> String {
        format!("{outer_path}{}", self.link_index.name_table.text(relation_name))
    }

    /// Says whether the value beside the name of a relation names relations of its rows.
    fn names_inner_relations(&self, item_value: FactId) -> bool {
        self.link_index.language_data.has_label_keys
            || matches!(self.file_facts.expression(item_value), Expression::Array(_))
    }

    /// Returns a relation whose rows bring their parent, as `$this->hasMany(Book::class)->chaperone()` does. The
    /// framework looks for the relation back to the parent by several names, so all of them count.
    pub(super) fn add_parent_relation(
        &self,
        object_value: FactId,
        query_type: ValueType,
        argument_values: &[FactId],
    ) -> ValueType {
        if !argument_values.is_empty() {
            return self.add_loaded_relation_names(query_type, argument_values);
        }

        // build the names that lead back to the parent from its class and from the foreign key, if the call gives one
        let (parent_value, call_chain) = find_chain_root(self, object_value);
        let parent_class = self.link_index.own_class_name(self.value_type(parent_value).class);
        let relation_arguments = call_chain
            .first()
            .map_or(EMPTY_LIST, |relation_call| relation_call.argument_list);
        let foreign_key = self.file_facts.list_values(relation_arguments).get(1);
        let key_text = foreign_key.and_then(|foreign_key| self.read_text(*foreign_key));
        let key_relation = key_text.map(|key_text| to_camel_case(key_text.trim_end_matches("_id")));

        // add the two names that fit any class
        let common_names = ["owner", "parent"].map(str::to_owned);
        let relation_names = [to_parent_relation(parent_class)]
            .into_iter()
            .chain(key_relation)
            .chain(common_names);
        let relation_names: Vec<String> = relation_names.collect();

        // count them as loaded, because the rows of the query bring them
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            relation_set_id: loaded_relations
                .add_relation_names(query_type.relation_set_id, relation_names.iter().map(String::as_str)),
            ..query_type
        }
    }

    /// Lists the aliases that the arguments of one or more `select` calls name, or nothing if they can name any alias.
    fn list_selected_aliases(&self, argument_values: &[FactId]) -> Option<Vec<String>> {
        // split each text, because one can name several aliases
        let selected_names = self.list_relation_names(argument_values)?;
        let alias_texts = selected_names.iter().flat_map(|selected_name| selected_name.split(','));
        let selected_aliases: Vec<String> = alias_texts
            .map(|alias_text| alias_text.trim().to_owned())
            .take(MAXIMUM_NAME_VALUES)
            .collect();

        // give up on too many aliases, because the search for a join goes back over the whole query for each one
        (selected_aliases.len() < MAXIMUM_NAME_VALUES).then_some(selected_aliases)
    }

    /// Returns a query of an entity with the joined relations whose aliases a `select` names.
    pub(super) fn add_selected_relations(
        &self,
        object_value: FactId,
        query_type: ValueType,
        argument_values: &[FactId],
    ) -> ValueType {
        let Some(selected_aliases) = self.list_selected_aliases(argument_values) else {
            return ValueType {
                relation_set_id: ALL_RELATIONS_LOADED,
                ..query_type
            };
        };

        // find the relation that each alias stands for. an earlier join named it
        let relation_paths = selected_aliases
            .iter()
            .filter_map(|selected_alias| self.find_joined_path(object_value, selected_alias));
        let relation_paths: Vec<String> = relation_paths.collect();
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            relation_set_id: loaded_relations
                .add_relation_names(query_type.relation_set_id, relation_paths.iter().map(String::as_str)),
            ..query_type
        }
    }

    /// Returns a query of an entity with a relation that it joins, if an earlier `select` already names the alias.
    pub(super) fn add_joined_relation(
        &self,
        object_value: FactId,
        query_type: ValueType,
        argument_values: &[FactId],
    ) -> ValueType {
        let Some((joined_name, joined_alias)) = self.read_join(argument_values) else {
            return query_type;
        };

        // look for the alias in the arguments of each `select`
        let earlier_calls = self.list_earlier_calls(object_value);
        let select_calls = earlier_calls.filter(|(query_result, _)| *query_result == MethodResult::SelectsAlias);
        let selected_values: Vec<FactId> = select_calls
            .flat_map(|(_, selected_values)| selected_values.to_vec())
            .collect();

        // leave out a joined relation if the query doesn't select its alias, because then it isn't loaded
        let selected_aliases = self.list_selected_aliases(&selected_values);
        let is_selected_alias = selected_aliases.is_none_or(|selected_aliases| {
            let mut selected_aliases = selected_aliases.iter();
            selected_aliases.any(|selected_alias| selected_alias == joined_alias)
        });
        let Some((outer_alias, relation_name)) = joined_name.split_once('.').filter(|_| is_selected_alias) else {
            return query_type;
        };

        // start at the relation that the query joined before, because this one can lead on from it
        let relation_path = match self.find_joined_path(object_value, outer_alias) {
            Some(outer_path) => format!("{outer_path}.{relation_name}"),
            None => relation_name.to_owned(),
        };
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            relation_set_id: loaded_relations.add_relation_names(query_type.relation_set_id, [relation_path.as_str()]),
            ..query_type
        }
    }

    /// Finds the path of the relation that an alias stands for, such as `items.product`.
    fn find_joined_path(&self, object_value: FactId, relation_alias: &str) -> Option<String> {
        let mut relation_path = String::new();
        let mut outer_alias = relation_alias.to_owned();
        for _ in 0..MAXIMUM_JOIN_DEPTH {
            let Some(joined_name) = self.find_joined_relation(object_value, &outer_alias) else {
                break;
            };

            // put the relation before the ones that it leads to
            let (next_alias, relation_name) = joined_name.split_once('.')?;
            relation_path = match relation_path.is_empty() {
                true => relation_name.to_owned(),
                false => format!("{relation_name}.{relation_path}"),
            };
            outer_alias = next_alias.to_owned();
        }
        (!relation_path.is_empty()).then_some(relation_path)
    }

    /// Finds the joined name of an alias, such as `o.items` for `leftJoin('o.items', 'i')`, among the earlier calls on
    /// the same query.
    fn find_joined_relation(&self, object_value: FactId, relation_alias: &str) -> Option<&'link str> {
        self.list_earlier_calls(object_value)
            .find_map(|(query_result, argument_values)| {
                let (joined_name, joined_alias) = self.read_join(argument_values)?;
                let is_join = query_result == MethodResult::JoinsRelation && joined_alias == relation_alias;
                is_join.then_some(joined_name)
            })
    }

    /// Reads the joined name and the alias of a join, such as `o.items` and `i` for `leftJoin('o.items', 'i')`.
    fn read_join(&self, argument_values: &[FactId]) -> Option<(&'link str, &'link str)> {
        let [joined_name, joined_alias, ..] = argument_values else {
            return None;
        };
        Some((self.read_text(*joined_name)?, self.read_text(*joined_alias)?))
    }

    /// Goes back over the earlier calls on the same query, each as what it does to the query and its arguments.
    fn list_earlier_calls(&self, object_value: FactId) -> impl Iterator<Item = (MethodResult, &'link [FactId])> {
        let (link_index, file_facts) = (self.link_index, self.file_facts);
        let mut next_value = object_value;
        let earlier_calls = iter::from_fn(move || {
            loop {
                match file_facts.expression(next_value) {
                    Expression::ChangedVariable { changing_call, .. } => next_value = changing_call,
                    Expression::Call {
                        object_value,
                        method_name,
                        argument_list,
                    } => {
                        next_value = object_value;
                        let method_roles = link_index.find_method_roles(method_name);
                        return Some((method_roles.result_on_query, file_facts.list_values(argument_list)));
                    }
                    _ => return None,
                }
            }
        });
        earlier_calls.take(MAXIMUM_CHAIN_CALLS)
    }

    /// Returns the text of a value that is a short known text.
    pub fn read_text(&self, text_value: FactId) -> Option<&'link str> {
        match self.file_facts.expression(text_value) {
            Expression::Text(text_id) => Some(self.link_index.name_table.text(text_id)),
            _ => None,
        }
    }
}

/// Writes the name of a column such as `parent_order` as the one of a relation: `parentOrder`.
fn to_camel_case(column_name: &str) -> String {
    let mut name_parts = column_name.split('_');
    let first_part = name_parts.next().unwrap_or_default().to_owned();

    // write each later word with a capital letter
    name_parts.fold(first_part, |relation_name, name_part| {
        let mut part_letters = name_part.chars();
        let first_letter = part_letters.next().into_iter().flat_map(char::to_uppercase);
        relation_name + &first_letter.collect::<String>() + part_letters.as_str()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_a_column_as_the_name_of_its_relation() {
        assert_eq!(to_camel_case("parent_order"), "parentOrder");
        assert_eq!(to_camel_case("ordre_été__"), "ordreÉté");
    }
}
