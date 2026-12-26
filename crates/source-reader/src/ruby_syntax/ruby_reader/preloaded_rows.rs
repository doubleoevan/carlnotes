//! Keeps the relations that a preloader of Rails loads for rows that a variable already holds.

use tree_sitter::Node;

use super::{ChildReading, RubyReader};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::untyped_languages::facts::{Expression, FactId};

/// Names the class that loads relations for rows.
pub(super) const PRELOADER_CLASS: &str = "ActiveRecord::Associations::Preloader";

/// Names the arguments that hold the rows and the relations.
const PRELOADER_OPTIONS: [&str; 2] = ["records", "associations"];

/// Names the method by which the link step knows that rows get relations. No Ruby library has a method of this name.
const LOADING_METHOD: &str = "loadMissing";

impl<'tree> RubyReader<'_, 'tree> {
    /// Reads `Preloader.new(records: rentals, associations: :bikes)`. The variable goes on with rows that bring the
    /// relations.
    pub(super) fn read_preloader(&mut self, child_readings: &[ChildReading<'tree>]) {
        let mut named_options = [None, None];
        for option_child in child_readings {
            let Expression::NamedArgument {
                argument_name,
                argument_value,
            } = self.fact_builder.file_facts.expression(option_child.value)
            else {
                continue;
            };

            // keep the value behind each of the two names
            let written_name = self.fact_builder.name_text(argument_name);
            let mut option_names = PRELOADER_OPTIONS.iter();
            if let Some(option_index) = option_names.position(|option_name| *option_name == written_name) {
                named_options[option_index] = Some((option_child.node, argument_value));
            }
        }

        // leave out a call with another form
        let [Some((rows_pair, rows_value)), Some((_, relations_value))] = named_options else {
            return;
        };
        if let Some(rows_node) = to_field(rows_pair, RUBY_FIELDS.value) {
            self.load_relations(rows_node, rows_value, relations_value);
        }
    }

    /// Reads `Preloader.new.preload(rentals, :bikes)`, the form of the call before Rails 7.
    pub(super) fn read_older_preloader(&mut self, child_readings: &[ChildReading<'tree>]) {
        let mut argument_children = child_readings.iter().filter(|child_reading| child_reading.field == 0);
        let (Some(rows_child), Some(relations_child)) = (argument_children.next(), argument_children.next()) else {
            return;
        };
        let relations_value = self.child_value(relations_child);
        self.load_relations(rows_child.node, rows_child.value, relations_value);
    }

    /// Says whether a value is a new preloader.
    pub(super) fn is_new_preloader(&self, object_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::New { class_value, .. } = file_facts.expression(object_value) else {
            return false;
        };
        matches!(
            file_facts.expression(class_value),
            Expression::ConstantName { constant_name, .. } if self.fact_builder.name_text(constant_name) == PRELOADER_CLASS
        )
    }

    /// Gives the variable of some rows the relations that a call loads for them.
    fn load_relations(&mut self, rows_node: Node<'tree>, rows_value: FactId, relations_value: FactId) {
        self.keep_loaded_relations(vec![relations_value]);
        let loading_call = Expression::Call {
            object_value: rows_value,
            method_name: self.fact_builder.intern(LOADING_METHOD),
            argument_list: self.fact_builder.file_facts.add_list(&[relations_value]),
        };
        let loading_call = self.fact_builder.add_expression(loading_call);
        let loaded_rows = self.fact_builder.add_expression(Expression::ChangedVariable {
            earlier_value: rows_value,
            changing_call: loading_call,
        });

        // leave out rows that no variable holds
        let variable_name = self.node_text(rows_node);
        match to_ruby_kind(rows_node) {
            RubyKind::Identifier if self.scoped_variables.find_variable(variable_name).is_some() => {
                self.assign_variable(variable_name, loaded_rows);
            }
            RubyKind::InstanceVariable => self.assign_instance_variable(rows_node, loaded_rows),
            _ => {}
        }
    }
}
