//! Keeps the relations that a Ruby file loads anywhere. A row that only a type comment names has no query to read its
//! relations from, so it counts as one with all of these.

use super::RubyReader;
use crate::untyped_languages::facts::{Expression, FactId, UNKNOWN_EXPRESSION};
use crate::untyped_languages::loaded_relations::ALL_RELATIONS;

/// Lists the methods of ActiveRecord, Mongoid, ROM and Sequel whose arguments name relations to load.
const LOADING_METHODS: [&str; 6] = ["combine", "eager", "eager_graph", "eager_load", "includes", "preload"];

/// Limits the values that the search for the names of one call reads.
const MAXIMUM_NAME_VALUES: usize = 256;

/// Limits the relations that a file loads. A file with more counts as one that loads every relation.
const MAXIMUM_LOADED_RELATIONS: usize = 256;

impl RubyReader<'_, '_> {
    /// Keeps the relations that a call such as `includes(:customer, bikes: :brand)` names.
    pub(super) fn keep_loading_arguments(&mut self, method_name: &str, argument_list: FactId) {
        if LOADING_METHODS.contains(&method_name) {
            let argument_values = self.fact_builder.file_facts.list_values(argument_list).to_vec();
            self.keep_loaded_relations(argument_values);
        }
    }

    /// Keeps the relations that some values name. Each part of `bikes: :brand` counts by itself, because a row can be
    /// one of any relation. A value that is no name can stand for every relation.
    pub(super) fn keep_loaded_relations(&mut self, mut waiting_values: Vec<FactId>) {
        let any_relation = self.fact_builder.intern(ALL_RELATIONS);
        let mut relation_names = Vec::new();
        for _ in 0..MAXIMUM_NAME_VALUES {
            let Some(waiting_value) = waiting_values.pop() else {
                break;
            };

            // take a name, and go on with the values in a list and after a name
            let file_facts = &self.fact_builder.file_facts;
            match file_facts.expression(waiting_value) {
                Expression::Text(relation_name) => relation_names.push(relation_name),
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } => {
                    relation_names.push(argument_name);
                    waiting_values.push(argument_value);
                }

                // go on with the names in an inner list
                Expression::Array(item_list) => {
                    let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                    for [item_key, item_value] in item_pairs {
                        waiting_values.push(*item_value);
                        waiting_values.extend(Some(*item_key).filter(|item_key| *item_key != UNKNOWN_EXPRESSION));
                    }
                }
                _ => relation_names.push(any_relation),
            }
        }

        // keep each name once. a full list takes the name of every relation
        let loaded_relation_names = &mut self.fact_builder.file_facts.loaded_relation_names;
        for relation_name in relation_names {
            let kept_relation_name = match loaded_relation_names.len() >= MAXIMUM_LOADED_RELATIONS {
                true => any_relation,
                false => relation_name,
            };
            if !loaded_relation_names.contains(&kept_relation_name) {
                loaded_relation_names.push(kept_relation_name);
            }
        }
    }
}
