//! Reads the calls of a RABL template. They name the members of its row, as the macros of a serializer do.

use super::calls::CalledMethod;
use super::{RubyReader, RubySource};
use crate::ruby_syntax::relation_names::is_plural_name;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, UNKNOWN_EXPRESSION};

/// Names the call that shows each row of a list from there on.
const ROW_LIST_CALL: &str = "collection";

/// Names the call that shows one row from there on, and the option by which another template gives the row.
const TEMPLATE_ROW_NAME: &str = "object";

/// Names the call that shows the row by another template.
const EXTENDED_TEMPLATE_CALL: &str = "extends";

/// Lists the calls that show members of the row by their names.
const ROW_MEMBER_CALLS: [&str; 2] = ["attribute", "attributes"];

/// Lists the calls whose block shows the rows of a relation.
const RELATION_BLOCK_CALLS: [&str; 2] = ["child", "glue"];

/// Lists the calls that give the row to their block.
const ROW_BLOCK_CALLS: [&str; 2] = ["code", "node"];

/// Holds the rows that a call shows.
#[derive(Clone, Copy)]
pub(super) struct TemplateRows {
    /// Marks the list or the one row.
    row_value: FactId,
    /// Says whether the value is a list.
    is_list: bool,
    /// Holds the line of the call.
    line: u32,
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the row that a RABL template gets from the code that renders it.
    pub(super) fn share_given_row(&mut self) -> FactId {
        let row_name = self.fact_builder.intern(TEMPLATE_ROW_NAME);
        self.fact_builder.share_expression(Expression::PassedVariable(row_name))
    }

    /// Reads a call that shows rows or members. Says whether the call is one.
    pub(super) fn read_row_template_call(&mut self, called_method: &CalledMethod<'source, 'tree>) -> bool {
        if self.ruby_source != RubySource::RowTemplate {
            return false;
        }
        let argument_values = self.fact_builder.file_facts.list_values(called_method.argument_list);
        let argument_values = argument_values.to_vec();
        let (current_row, call_line) = (self.code_context.row_value, called_method.to_call_line());

        // go on with other rows after the call. a row that another template gives comes before the one that is named here
        match (called_method.method_name, &argument_values[..]) {
            (ROW_LIST_CALL, [list_value, ..]) => {
                let row_value = self.resolve_argument_value(*list_value, call_line);
                self.next_template_rows = Some(TemplateRows {
                    row_value,
                    is_list: true,
                    line: call_line,
                });
            }
            (TEMPLATE_ROW_NAME, [named_row, ..]) => {
                let row_choices = [
                    self.share_given_row(),
                    self.resolve_argument_value(*named_row, call_line),
                ];
                let row_value = self.fact_builder.add_choice(&row_choices);
                self.next_template_rows = Some(TemplateRows {
                    row_value,
                    is_list: false,
                    line: call_line,
                });
            }

            // give the other template the row
            (EXTENDED_TEMPLATE_CALL, _) => {
                let argument_name = self.fact_builder.intern(TEMPLATE_ROW_NAME);
                let row_argument = self.fact_builder.add_expression(Expression::NamedArgument {
                    argument_name,
                    argument_value: current_row,
                });
                let template_arguments = [&argument_values[..], &[row_argument]].concat();
                let argument_list = self.fact_builder.file_facts.add_list(&template_arguments);
                self.add_own_method_call(called_method.name_node, EXTENDED_TEMPLATE_CALL, argument_list);
            }

            // call the method behind each name
            (method_name, _) if ROW_MEMBER_CALLS.contains(&method_name) => {
                for argument_value in argument_values {
                    if let Some(member_name) = self.find_member_name(argument_value) {
                        self.add_named_call(current_row, member_name, EMPTY_LIST, call_line);
                    }
                }
            }
            _ => return false,
        }
        true
    }

    /// Shows the members of other rows from here on.
    pub(super) fn start_template_rows(&mut self, template_rows: TemplateRows) {
        self.code_context.row_value = match template_rows.is_list {
            true => self.open_item_loop(template_rows.row_value, template_rows.line),
            false => template_rows.row_value,
        };
    }

    /// Opens the rows that the block of a call shows: the ones of a relation, or the same row again. Any other block
    /// shows none.
    pub(super) fn enter_row_block(&mut self) {
        if self.ruby_source != RubySource::RowTemplate {
            return;
        }

        // keep the row for a block that gets it
        let block_call = self
            .find_block_call(1)
            .filter(|block_call| block_call.receiver.is_none());
        let call_name = block_call.as_ref().map_or("", |block_call| block_call.method_name);
        if ROW_BLOCK_CALLS.contains(&call_name) {
            return;
        }

        // take the relation that the first argument names
        let relation_call = block_call.filter(|_| RELATION_BLOCK_CALLS.contains(&call_name));
        let Some((call_line, first_argument)) =
            relation_call.and_then(|block_call| Some((block_call.to_line(), block_call.first_argument?)))
        else {
            self.code_context.row_value = UNKNOWN_EXPRESSION;
            return;
        };

        // tell a relation of many rows by its name
        let argument_value = self.child_value(&first_argument);
        let row_value = self.resolve_argument_value(argument_value, call_line);
        let value_name = match self.fact_builder.file_facts.expression(row_value) {
            Expression::Call { method_name, .. } => Some(method_name),
            Expression::PassedVariable(variable_name) => Some(variable_name),
            _ => None,
        };
        let is_list = value_name.is_some_and(|value_name| is_plural_name(self.fact_builder.name_text(value_name)));
        self.start_template_rows(TemplateRows {
            row_value,
            is_list,
            line: call_line,
        });
    }

    /// Returns the value that an argument shows: a member of the row by its name, or the value itself.
    fn resolve_argument_value(&mut self, argument_value: FactId, call_line: u32) -> FactId {
        if let Some(member_name) = self.find_member_name(argument_value) {
            return self.add_named_call(self.code_context.row_value, member_name, EMPTY_LIST, call_line);
        }

        // take the first side of `@rentals => :items`
        match self.fact_builder.file_facts.expression(argument_value) {
            Expression::Array(value_list) => {
                let first_key = self.fact_builder.file_facts.list_values(value_list).first();
                first_key.copied().unwrap_or(UNKNOWN_EXPRESSION)
            }
            _ => argument_value,
        }
    }

    /// Finds the member that an argument names, as `:title` and `:title => :name` do.
    fn find_member_name(&self, argument_value: FactId) -> Option<FactId> {
        match self.fact_builder.file_facts.expression(argument_value) {
            Expression::Text(member_name)
            | Expression::NamedArgument {
                argument_name: member_name,
                ..
            } => Some(member_name),
            _ => None,
        }
    }
}
