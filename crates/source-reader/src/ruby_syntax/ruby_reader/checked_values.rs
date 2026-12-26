//! Follows the values that the code around the walk's position has checked. A value that the code compares with values
//! that it writes itself counts as fixed for Security. Any other check helps only against some dangers.

use tree_sitter::Node;

use super::{ChildReading, OpenNode, RubyReader, find_child};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::ruby_text::is_name_letter;
use crate::ruby_syntax::value_checks::ValueCheck;
use crate::syntax_tree::{first_syntax_child, list_syntax_children};
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId, NO_FACT};

/// Limits the checked values around the walk's position.
const MAXIMUM_CHECKED_VALUES: usize = 64;

/// Limits the code of a checked value, because each assignment looks through all of them.
const MAXIMUM_VALUE_BYTES: usize = 512;

/// Lists the methods that return a part or another form of a text, and the parts of an address that a check of its host
/// covers. A name that ends with `?` returns no text at all.
const CHECKED_TEXT_METHODS: [&str; 66] = [
    "[]",
    "camelcase",
    "camelize",
    "capitalize",
    "chars",
    "chomp",
    "chop",
    "chr",
    "classify",
    "concat",
    "constantize",
    "dasherize",
    "deconstantize",
    "delete",
    "delete_prefix",
    "delete_suffix",
    "demodulize",
    "downcase",
    "dup",
    "encode",
    "first",
    "freeze",
    "gsub",
    "host",
    "hostname",
    "humanize",
    "insert",
    "inspect",
    "itself",
    "join",
    "last",
    "length",
    "lines",
    "ljust",
    "lstrip",
    "parameterize",
    "partition",
    "pluralize",
    "port",
    "prepend",
    "presence",
    "replace",
    "rjust",
    "rpartition",
    "rstrip",
    "safe_constantize",
    "scan",
    "scheme",
    "singularize",
    "size",
    "slice",
    "split",
    "squish",
    "strip",
    "sub",
    "tableize",
    "titlecase",
    "titleize",
    "to_f",
    "to_i",
    "to_s",
    "to_str",
    "to_sym",
    "tr",
    "underscore",
    "upcase",
];

/// Lists the statements that leave the code around them.
const LEAVING_WORDS: [&str; 9] = [
    "abort", "break", "exit", "fail", "halt", "next", "raise", "return", "throw",
];

/// Starts the names of the methods that leave the code as well, such as `raise_not_found`.
const LEAVING_STARTS: [&str; 3] = ["abort_", "halt_", "raise_"];

/// Holds the code of a value that the code around it has checked.
#[derive(Clone, Copy, Debug)]
pub(super) struct CheckedValue<'source> {
    /// Holds the code.
    pub checked_code: &'source str,
    /// Says what the check leaves open.
    pub value_check: ValueCheck,
}

/// Holds what a statement such as `return unless FIELDS.include?(field)` says about the code after it.
#[derive(Default)]
pub(super) struct LaterValueChecks<'source> {
    /// Lists the values that are checked from then on.
    checked_values: Vec<CheckedValue<'source>>,
    /// Holds the variable that gets a new value if the check fails, with that value.
    replaced_variable: Option<(&'source str, FactId)>,
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Remembers what the condition around a branch says about the code of the branch.
    pub(super) fn enter_checked_code(&mut self, outer_node: &OpenNode<'tree>, field_number: u16) {
        if !self.trusts_checks {
            return;
        }

        // read the condition of an `if`, the left side of an operator or the values of a `when`
        let is_alternative_branch = field_number == RUBY_FIELDS.alternative;
        let checked_values = match outer_node.kind {
            RubyKind::If | RubyKind::IfModifier | RubyKind::Conditional if field_number != RUBY_FIELDS.condition => {
                self.list_branch_checks(outer_node.node, !is_alternative_branch)
            }
            RubyKind::Binary if field_number == RUBY_FIELDS.right => self.list_left_checks(outer_node.node),
            RubyKind::When if field_number == RUBY_FIELDS.body => self.list_case_checks(outer_node.node),
            _ => return,
        };
        self.add_checked_values(checked_values);
    }

    /// Limits the value of a node that the code around it has checked.
    pub(super) fn limit_checked_value(&mut self, read_node: &mut ChildReading<'tree>) {
        if let Some(value_check) = self.find_value_check(read_node.node, read_node.kind) {
            read_node.value = self.limit_value(read_node.value, value_check);
        }
    }

    /// Returns a fixed value if the check leaves nothing open. Otherwise it returns a call of a function that the rule
    /// files name, with the value as its argument. Only Security asks for the function.
    pub(super) fn limit_value(&mut self, given_value: FactId, value_check: ValueCheck) -> FactId {
        let function_name = value_check.function_name().filter(|_| self.trusts_checks);
        let Some(function_name) = function_name.filter(|_| given_value != CONSTANT_EXPRESSION) else {
            return CONSTANT_EXPRESSION;
        };

        // the call is no operation, because the program runs none
        let checked_value = Expression::FunctionCall {
            function_name: self.fact_builder.intern(function_name),
            namespace_name: NO_FACT,
            argument_list: self.fact_builder.file_facts.add_list(&[given_value]),
        };
        self.fact_builder.add_expression(checked_value)
    }

    /// Finds what the code around a value has checked of it. A row that the code finds in a list is still a row, whose
    /// texts nothing has checked.
    pub(super) fn find_value_check(&self, value_node: Node<'tree>, node_kind: RubyKind) -> Option<ValueCheck> {
        let can_be_checked = matches!(
            node_kind,
            RubyKind::Identifier | RubyKind::InstanceVariable | RubyKind::ElementRead | RubyKind::Call
        );
        if self.checked_values.is_empty() || !can_be_checked {
            return None;
        }

        // take the check that leaves the least open
        let value_code = self.node_text(value_node);
        let value_checks = self
            .checked_values
            .iter()
            .filter(|checked_value| checked_value.checked_code == value_code);
        let value_check = value_checks.map(|checked_value| checked_value.value_check).min();
        value_check.filter(|_| !self.reads_object_member(value_node))
    }

    /// Says whether the code reads a member of an object, as `rental.note` does, and no other form of a text.
    fn reads_object_member(&self, object_node: Node<'tree>) -> bool {
        let outer_node = self.open_nodes.last().map(|outer_node| outer_node.node);
        let name_node = outer_node
            .filter(|outer_node| to_field(*outer_node, RUBY_FIELDS.receiver) == Some(object_node))
            .and_then(|outer_node| to_field(outer_node, RUBY_FIELDS.method));
        let Some(name_node) = name_node else {
            return false;
        };

        // pass over the signs of a method that changes its object or that asks something
        let method_name = self.node_text(name_node);
        !method_name.ends_with('?') && !CHECKED_TEXT_METHODS.contains(&method_name.trim_end_matches('!'))
    }

    /// Forgets the checks of each value that a changed variable is a part of.
    pub(super) fn forget_checked_values(&mut self, variable_name: &str) {
        for checked_value in &mut self.checked_values {
            if reads_variable(checked_value.checked_code, variable_name) {
                checked_value.checked_code = "";
            }
        }
    }

    /// Forgets the checks of an item such as `params[:sort]` if it gets a part that can change.
    pub(super) fn forget_changed_item(&mut self, item_child: &ChildReading<'tree>, part_child: &ChildReading<'tree>) {
        if item_child.kind == RubyKind::ElementRead && !self.has_written_value(part_child) {
            self.forget_checked_values(self.node_text(item_child.node));
        }
    }

    /// Checks an item such as `params[:sort]` again when the code assigns it. A value that the code writes is fixed for
    /// the code after it.
    pub(super) fn check_assigned_item(&mut self, item_child: &ChildReading<'tree>, value_child: &ChildReading<'tree>) {
        self.forget_changed_item(item_child, value_child);
        if self.trusts_checks && item_child.kind == RubyKind::ElementRead && self.has_written_value(value_child) {
            self.later_value_checks.checked_values.push(CheckedValue {
                checked_code: self.node_text(item_child.node),
                value_check: ValueCheck::WrittenValue,
            });
        }
    }

    /// Says whether the code writes the value of a child itself.
    fn has_written_value(&mut self, child_reading: &ChildReading<'tree>) -> bool {
        let child_value = self.child_value(child_reading);
        self.fact_builder.file_facts.expression(child_value).is_written()
    }

    /// Reads what an `if` with no other branch says about the code after it: a check that leaves the code if it fails, or
    /// one that gives the variable another value then.
    pub(super) fn read_next_checks(&mut self, branch_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) {
        if !self.trusts_checks {
            return;
        }

        // take the last statement of the only branch
        let has_other_branch = find_child(child_readings, RUBY_FIELDS.alternative).is_some();
        let mut branch_children = child_readings.iter().copied();
        let branch_child = branch_children.find(|child_reading| child_reading.field != RUBY_FIELDS.condition);
        let Some(branch_child) = branch_child.filter(|_| !has_other_branch) else {
            return;
        };
        let guarded_statement = match branch_child.kind {
            RubyKind::Body => list_syntax_children(branch_child.node).pop(),
            _ => Some(branch_child.node),
        };
        let Some(guarded_statement) = guarded_statement else {
            return;
        };

        // take the checks that hold if the statement does not run
        let mut checked_values = self.list_branch_checks(branch_node, false);
        if checked_values.is_empty() {
            return;
        }
        self.mark_checked_variables(&checked_values, guarded_statement);
        if self.leaves_code(guarded_statement) {
            self.later_value_checks = LaterValueChecks {
                checked_values,
                replaced_variable: None,
            };
            return;
        }

        // keep the checks of the variable or the item that gets a new value if they fail
        let assigned_node = match to_ruby_kind(guarded_statement) {
            RubyKind::Assignment => to_field(guarded_statement, RUBY_FIELDS.left),
            _ => None,
        };
        let assigned_code = assigned_node.map_or("", |assigned_node| self.node_text(assigned_node));
        checked_values.retain(|checked_value| checked_value.checked_code == assigned_code);
        let Some(assigned_node) = assigned_node.filter(|_| !checked_values.is_empty()) else {
            return;
        };

        // give a variable only its new value, because the check fixes its old value. an item keeps its check if the
        // code writes its new value
        self.later_value_checks = match to_ruby_kind(assigned_node) {
            RubyKind::ElementRead if self.has_written_value(&branch_child) => LaterValueChecks {
                checked_values,
                replaced_variable: None,
            },
            RubyKind::ElementRead => return,
            _ => LaterValueChecks {
                checked_values: Vec::new(),
                replaced_variable: Some((assigned_code, branch_child.value)),
            },
        };
    }

    /// Opens what the last statement says about the code after it.
    pub(super) fn open_next_checks(&mut self) {
        let later_value_checks = std::mem::take(&mut self.later_value_checks);
        self.add_checked_values(later_value_checks.checked_values);
        if let Some((variable_name, new_value)) = later_value_checks.replaced_variable {
            self.assign_variable(variable_name, new_value);
        }
    }

    /// Adds checked values for the code at the walk's position.
    fn add_checked_values(&mut self, mut checked_values: Vec<CheckedValue<'source>>) {
        let free_value_count = MAXIMUM_CHECKED_VALUES.saturating_sub(self.checked_values.len());
        checked_values.retain(|checked_value| checked_value.checked_code.len() <= MAXIMUM_VALUE_BYTES);
        self.checked_values
            .extend(checked_values.into_iter().take(free_value_count));
    }

    /// Says whether a statement always leaves the code around it, as `return` and `redirect_to(path) and return` do.
    /// `return if open?` and an assignment can go on.
    pub(super) fn leaves_code(&self, statement_node: Node<'tree>) -> bool {
        let statement_kind = to_ruby_kind(statement_node);
        match statement_kind {
            RubyKind::Assignment | RubyKind::OperatorAssignment | RubyKind::IfModifier => return false,
            RubyKind::Binary => return self.leaves_after_call(statement_node),
            _ => {}
        }

        // read the first name, because `return_url(rental)` leaves nothing
        let statement_text = self.node_text(statement_node);
        let mut written_names = statement_text
            .split(|statement_letter: char| !statement_letter.is_ascii_alphanumeric() && statement_letter != '_');
        let first_name = written_names.next().unwrap_or_default();

        // compare it with the words that leave the code
        LEAVING_WORDS.contains(&first_name)
            || LEAVING_STARTS
                .iter()
                .any(|name_start| first_name.starts_with(name_start))
            || statement_kind == RubyKind::Call && statement_text.ends_with(" return")
    }

    /// Says whether an operation calls a method and then leaves the code. `open? && return` can go on, because the method
    /// can return `false`, and so can `find_order or return`.
    fn leaves_after_call(&self, operation_node: Node<'tree>) -> bool {
        let [called_node, leaving_node] =
            [RUBY_FIELDS.left, RUBY_FIELDS.right].map(|operand_field| to_field(operation_node, operand_field));
        let called_node = called_node.and_then(|called_node| match to_ruby_kind(called_node) {
            RubyKind::Body => first_syntax_child(called_node),
            _ => Some(called_node),
        });

        // read the name of the method that the operation calls first
        let method_name = called_node.and_then(|called_node| match to_ruby_kind(called_node) {
            RubyKind::Call => to_field(called_node, RUBY_FIELDS.method).map(|method_node| self.node_text(method_node)),
            RubyKind::Identifier => {
                let written_name = self.node_text(called_node);
                let is_variable = self.scoped_variables.find_variable(written_name).is_some();
                (!is_variable).then_some(written_name)
            }
            _ => None,
        });
        matches!(self.read_operator_text(operation_node), "&&" | "and")
            && method_name.is_some_and(|method_name| !method_name.ends_with('?'))
            && leaving_node.is_some_and(|leaving_node| self.leaves_code(leaving_node))
    }
}

/// Says whether a value is a variable or reads one, as `rental.note` reads `rental`. `params[:note]` reads no `note`,
/// because the sign before a name makes it another one.
fn reads_variable(value_code: &str, variable_name: &str) -> bool {
    value_code.match_indices(variable_name).any(|(variable_offset, _)| {
        let later_code = &value_code[variable_offset + variable_name.len()..];

        // compare the letter or the sign on each side
        let belongs_to_longer_name = value_code[..variable_offset].ends_with(|last_letter| {
            is_name_letter(last_letter) || matches!(last_letter, ':' | '.' | '@' | '"' | '\'')
        });
        !belongs_to_longer_name && !later_code.starts_with(is_name_letter)
    })
}
