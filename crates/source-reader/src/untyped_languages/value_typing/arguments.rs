//! Finds the arguments of a call by the names of their parameters or by their indexes.

use super::FileTyping;
use crate::name_table::FactId;
use crate::untyped_languages::facts::{Expression, ParameterKey};

impl FileTyping<'_, '_> {
    /// Lists the values that a call passes, each with the parameter that gets it. No parameter is known after a list
    /// that the code spreads.
    pub fn list_named_arguments(&self, argument_list: FactId) -> Vec<(ParameterKey, FactId)> {
        let argument_values = (0..).zip(self.file_facts.list_values(argument_list));
        let named_arguments = argument_values.map_while(|(argument_index, argument_value)| {
            match self.file_facts.expression(*argument_value) {
                Expression::Spread(_) => None,
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } => Some((ParameterKey::Label(argument_name), argument_value)),
                _ => Some((ParameterKey::Index(argument_index), *argument_value)),
            }
        });
        named_arguments.collect()
    }

    /// Returns a call's argument by the name of its parameter or by its index.
    pub fn find_argument(&self, argument_list: FactId, parameter_name: &str, argument_index: usize) -> Option<FactId> {
        self.list_arguments(
            argument_list,
            |argument_label| argument_label == parameter_name,
            argument_index,
        )
        .next()
    }

    /// Lists the arguments whose labels name one of the wanted parameters, and the argument at the index if it has no
    /// label. An argument with a label can stand anywhere in the list.
    pub fn list_arguments(
        &self,
        argument_list: FactId,
        is_wanted_label: impl Fn(&str) -> bool,
        argument_index: usize,
    ) -> impl Iterator<Item = FactId> {
        let (file_facts, name_table) = (self.file_facts, &self.link_index.name_table);
        let argument_values = file_facts.list_values(argument_list).iter().enumerate();
        argument_values.filter_map(move |(listed_index, listed_argument)| {
            match file_facts.expression(*listed_argument) {
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } => is_wanted_label(name_table.text(argument_name)).then_some(argument_value),
                _ => (listed_index == argument_index).then_some(*listed_argument),
            }
        })
    }
}
