//! Adds the methods that `enum` gives a model: the list of its values, and for each value two scopes and a change.

use super::RubyReader;
use crate::ruby_syntax::relation_names::to_plural;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, DeclaredType, Expression, FactId};

/// Starts the options of the older form `enum status: [:open], _suffix: true`.
const OLDER_OPTION_SIGN: char = '_';

/// Lists the signs in a value's name that become an underscore in the names of its methods.
const REPLACED_SIGNS: [char; 4] = ['-', ' ', '.', '/'];

/// Limits the enum values of one file that get methods. A model of a real app has at most about a hundred.
const MAXIMUM_ENUM_VALUES: usize = 256;

/// Holds what one enum of a model declares.
struct DeclaredEnum {
    /// Names the column.
    column_name: FactId,
    /// Marks the list or the hash of the values.
    enum_values: FactId,
    /// Lists the names of the values.
    value_names: Vec<FactId>,
}

impl RubyReader<'_, '_> {
    /// Reads `enum :status, { open: 0 }`, `enum :status, open: 0` and the older form `enum status: { open: 0 }`.
    pub(super) fn add_enums(&mut self, argument_list: FactId) {
        let argument_values = self.fact_builder.file_facts.list_values(argument_list).to_vec();
        let Some((first_argument, later_arguments)) = argument_values.split_first() else {
            return;
        };

        // read the older form, in which each argument that is no option names a column
        let Some(column_name) = self.to_known_name(*first_argument) else {
            for (column_name, enum_values) in self.list_named_arguments(&argument_values) {
                if !self.fact_builder.name_text(column_name).starts_with(OLDER_OPTION_SIGN) {
                    let value_names = self.list_enum_value_names(enum_values);
                    let declared_enum = DeclaredEnum {
                        column_name,
                        enum_values,
                        value_names,
                    };
                    self.add_enum(&declared_enum, &argument_values);
                }
            }
            return;
        };

        // take the values from one argument, or from the names of all later ones
        let named_arguments = self.list_named_arguments(later_arguments);
        let has_named_values = named_arguments.len() == later_arguments.len();
        let enum_values = match later_arguments.first() {
            Some(enum_values) if !has_named_values => *enum_values,
            _ => CONSTANT_EXPRESSION,
        };
        let value_names = match has_named_values {
            true => named_arguments.into_iter().map(|(value_name, _)| value_name).collect(),
            false => self.list_enum_value_names(enum_values),
        };

        // add the methods of the enum
        let declared_enum = DeclaredEnum {
            column_name,
            enum_values,
            value_names,
        };
        self.add_enum(&declared_enum, later_arguments);
    }

    /// Adds the methods of an enum: `statuses`, and for its value `open` the scopes `open` and `not_open` and the change
    /// `open!`.
    fn add_enum(&mut self, declared_enum: &DeclaredEnum, given_arguments: &[FactId]) {
        let list_name = to_plural(self.fact_builder.name_text(declared_enum.column_name));
        let list_name = self.intern_class_method(&list_name);
        let list_function = self.add_function(list_name, DeclaredType::NONE);
        self.fact_builder
            .add_returned_value(list_function, declared_enum.enum_values);

        // read what stands around the name of each value
        let [name_start, name_end] = [["prefix", "_prefix"], ["suffix", "_suffix"]].map(|option_names| {
            let option_value = self.find_option_value(given_arguments, &option_names)?;
            self.to_method_name_part(option_value, declared_enum.column_name)
        });
        let name_start = name_start.map_or(String::new(), |name_start| format!("{name_start}_"));
        let name_end = name_end.map_or(String::new(), |name_end| format!("_{name_end}"));

        // let the scopes start a query of the model, and let the change write its row
        let (own_class, own_object) = (self.code_context.own_value, self.share_own_object());
        let [all_method_name, save_method_name] =
            ["all", "save!"].map(|method_name| self.fact_builder.intern(method_name));
        for value_name in &declared_enum.value_names {
            // name the scopes and the change
            let value_text = self.fact_builder.name_text(*value_name).replace(REPLACED_SIGNS, "_");
            let scope_text = format!("{name_start}{value_text}{name_end}");
            let method_texts = [
                scope_text.clone(),
                format!("not_{scope_text}"),
                format!("{scope_text}!"),
            ];

            // stop at the limit of the file, and before the names leave no room for the file's own ones
            let name_bytes: usize = method_texts.iter().map(String::len).sum();
            if self.enum_value_count == MAXIMUM_ENUM_VALUES || !self.fact_builder.has_name_room(name_bytes) {
                break;
            }
            self.enum_value_count += 1;
            let [scope_name, other_scope_name, change_name] =
                method_texts.map(|method_text| self.fact_builder.intern(method_text));

            // add the three methods
            self.add_delegated_class_method(own_class, all_method_name, scope_name);
            self.add_delegated_class_method(own_class, all_method_name, other_scope_name);
            self.add_delegated_method(own_object, save_method_name, change_name);
        }
    }

    /// Lists the names of the values in a list or in a hash.
    fn list_enum_value_names(&self, enum_values: FactId) -> Vec<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::Array(item_list) = file_facts.expression(enum_values) else {
            return Vec::new();
        };

        // take the key of a hash, or the item of a list
        let (value_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
        let find_name = |[key_value, item_value]: &[FactId; 2]| {
            self.to_known_name(*key_value)
                .or_else(|| self.to_known_name(*item_value))
        };
        value_pairs.iter().filter_map(find_name).collect()
    }

    /// Lists the names and the values of the arguments that have a name.
    fn list_named_arguments(&self, argument_values: &[FactId]) -> Vec<(FactId, FactId)> {
        let file_facts = &self.fact_builder.file_facts;
        let named_arguments =
            argument_values
                .iter()
                .filter_map(|argument_value| match file_facts.expression(*argument_value) {
                    Expression::NamedArgument {
                        argument_name,
                        argument_value,
                    } => Some((argument_name, argument_value)),
                    _ => None,
                });
        named_arguments.collect()
    }
}
