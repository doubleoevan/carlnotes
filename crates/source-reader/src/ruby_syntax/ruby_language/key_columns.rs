//! Says which columns with the name of a key hold one. Rails keeps the key of `belongs_to :shop` in `shop_id`, which no
//! visitor writes, and a column such as `tracking_id` can hold any text.

use std::collections::HashSet;

use super::RubyLanguage;
use super::declared_relations::{find_option_value, list_declared_relations};
use crate::name_table::{FactId, NO_FACT};
use crate::ruby_syntax::relation_names::{RelationSize, to_class_name};
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::link_index::LinkIndex;

/// Ends the name of a column that holds the key of another row.
const KEY_COLUMN_END: &str = "_id";

/// Lists the keys of the gems that keep the rows of a model as a tree. Their relations stand in the gem.
const TREE_KEY_COLUMNS: [&str; 2] = ["parent_id", "root_id"];

/// Lists the options with which a relation names the column of its key, in Rails and in Sequel.
const KEY_COLUMN_OPTIONS: [&str; 2] = ["foreign_key", "key"];

/// Lists the macros of a relation whose key stands in the model's own row.
const CHILD_MACROS: [&str; 2] = ["belongs_to", "many_to_one"];

/// Holds what the relations of the read say about the columns that hold keys.
#[derive(Clone, Debug, Default)]
pub(super) struct KeyColumns {
    /// Holds the columns that relations name as their keys.
    named_columns: HashSet<FactId>,
    /// Holds the names of the relations whose keys stand in the model's own row.
    child_relations: HashSet<FactId>,
}

impl KeyColumns {
    /// Adds the columns that the relations of a file name.
    pub(super) fn add_file(&mut self, link_index: &LinkIndex<'_>, file_facts: &FileFacts) {
        for (function_fact, macro_name, argument_list) in list_declared_relations(file_facts) {
            if CHILD_MACROS.contains(&link_index.name_table.text(macro_name)) {
                self.child_relations.insert(function_fact.name);
            }

            // look for each option that names a column
            let argument_values = file_facts.list_values(argument_list);
            for option_name in KEY_COLUMN_OPTIONS {
                let option_value = find_option_value(link_index, file_facts, argument_values, option_name);

                // keep the name that the code writes after it
                let written_value = option_value.map(|option_value| file_facts.expression(option_value));
                if let Some(Expression::Text(column_name)) = written_value {
                    self.named_columns.insert(column_name);
                }
            }
        }
    }
}

impl RubyLanguage<'_> {
    /// Says whether a column with the name of a key holds one. `shop_id` does if the model has a relation or a method
    /// `shop`, if a class `Shop` exists or if a relation names the column. A row in a template has no known model, so
    /// the relations of every model count for it.
    pub(super) fn holds_key(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        model_id: Option<u32>,
        column_name: FactId,
    ) -> bool {
        let name_table = &link_index.name_table;
        let column_text = name_table.text(column_name);
        let Some(relation_text) = column_text.strip_suffix(KEY_COLUMN_END) else {
            return true;
        };

        // take the columns that a tree of rows or an option names
        let ruby_declarations = self.ruby_declarations.borrow();
        let key_columns = &ruby_declarations.key_columns;
        if TREE_KEY_COLUMNS.contains(&column_text) || key_columns.named_columns.contains(&column_name) {
            return true;
        }

        // look for the relation. a part of the code says nothing about the models that it leaves out
        let relation_name = name_table.find(relation_text);
        let has_relation = relation_name.is_some_and(|relation_name| match model_id {
            Some(model_id) => link_index.find_method(model_id, relation_name).is_some(),
            None => key_columns.child_relations.contains(&relation_name),
        });
        if has_relation || model_id.is_none() && !ruby_declarations.has_every_file {
            return true;
        }

        // look for the class
        let class_name = name_table.find(&to_class_name(relation_text, RelationSize::One));
        class_name.is_some_and(|class_name| {
            let class_link = link_index.find_scoped_class(project_id, class_name, NO_FACT);
            class_link.class.to_project().is_some()
        })
    }
}
