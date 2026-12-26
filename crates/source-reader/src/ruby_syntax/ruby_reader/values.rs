//! Reads the values that a Ruby file builds: arrays, hashes, operations and items.

use super::changed_texts::to_text_part;
use super::{ChildReading, OpenNode, RubyReader, find_child, is_assigned_node};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind};
use crate::ruby_syntax::plain_patterns::find_text_part_check;
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, Expression, FactId, MAXIMUM_LIST_VALUES, UNKNOWN_EXPRESSION,
};

/// Names the method that `rentals[0]` calls.
const ITEM_METHOD: &str = "[]";

/// Names the method that `rentals << rental` calls.
pub(super) const ADDING_SIGN: &str = "<<";

/// Limits the values that the search for a text or a path reads.
const MAXIMUM_BRANCH_VALUES: usize = 16;

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the value of a node that is made of other values.
    pub(super) fn read_value(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        match open_node.kind {
            RubyKind::Interpolation | RubyKind::Wrapper | RubyKind::Else | RubyKind::Rescue | RubyKind::When => {
                self.last_value(child_readings)
            }
            RubyKind::Array | RubyKind::TextList => self.read_array(child_readings),
            RubyKind::Hash => self.read_hash(child_readings),
            RubyKind::Binary => self.read_binary(open_node, child_readings),
            RubyKind::Operation => self.read_operation(child_readings),
            RubyKind::Range => self.read_range(child_readings),
            RubyKind::ElementRead => self.read_item(open_node, child_readings),
            RubyKind::ScopedConstant => self.read_inner_constant(open_node, child_readings),
            RubyKind::Splat => self.read_splat(open_node, child_readings),
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns the value of the last child.
    pub(super) fn last_value(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        child_readings
            .last()
            .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading))
    }

    /// Returns an array of the children's values. A list such as `["id = ?", id]` with the text of a whole query in front
    /// stands for that query, because Rails fills the other values in.
    fn read_array(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        self.keep_rack_response(child_readings);
        let mut array_items = Vec::with_capacity(child_readings.len() * 2);
        for child_reading in child_readings.iter().take(MAXIMUM_LIST_VALUES / 2) {
            array_items.extend([UNKNOWN_EXPRESSION, self.child_value(child_reading)]);
        }

        // put the later items into a text such as `"cents = %s"`
        if let Some(filled_text) = self.fill_open_text(child_readings) {
            array_items[1] = filled_text;
        }

        // tell the values of one query from a list of queries
        let file_facts = &self.fact_builder.file_facts;
        let is_query = |item_value: &FactId| matches!(file_facts.expression(*item_value), Expression::Query { .. });

        // take the text of a query with its values as the query
        if let [_, first_value, other_items @ ..] = &array_items[..]
            && is_query(first_value)
            && !other_items.is_empty()
            && !other_items.iter().any(is_query)
        {
            return *first_value;
        }

        // keep any other list with its items
        self.fact_builder.add_array(&array_items)
    }

    /// Returns a hash as an array with keys.
    fn read_hash(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let first_pairs = child_readings.iter().take(MAXIMUM_LIST_VALUES / 2);
        let array_items: Vec<FactId> = first_pairs
            .flat_map(|child_reading| [child_reading.key, child_reading.value])
            .collect();
        self.fact_builder.add_array(&array_items)
    }

    /// Returns the key and the value of a pair. `total:` alone takes the value of the name. A pair among the arguments
    /// of a call is an argument with a name.
    pub(super) fn read_key_value_pair(&mut self, child_readings: &[ChildReading<'tree>]) -> (FactId, FactId) {
        let Some(key_child) = child_readings.first() else {
            return (UNKNOWN_EXPRESSION, UNKNOWN_EXPRESSION);
        };
        let value_child = find_child(child_readings, RUBY_FIELDS.value);
        let given_value = match value_child {
            Some(value_child) => self.child_value(value_child),
            None => self.read_named_value(key_child),
        };

        // leave the name out before a range with one side. `where(id: last_id..)` finds no known rows
        let has_open_range = value_child
            .is_some_and(|value_child| value_child.kind == RubyKind::Range && value_child.node.named_child_count() < 2);

        // name the argument if the code writes its name out, as in `"$where" => condition` too
        let key_value = self.child_value(key_child);
        if self.outer_kind() == RubyKind::Hash {
            return (key_value, given_value);
        }
        let argument_name = match self.fact_builder.file_facts.expression(key_value) {
            Expression::Text(argument_name) if !has_open_range => argument_name,
            Expression::Constant if key_child.kind == RubyKind::Text => self
                .fact_builder
                .intern(to_unquoted_text(self.node_text(key_child.node))),
            _ => return (key_value, self.fact_builder.add_array(&[key_value, given_value])),
        };
        let named_argument = self.fact_builder.add_expression(Expression::NamedArgument {
            argument_name,
            argument_value: given_value,
        });
        (key_value, named_argument)
    }

    /// Returns the value of the variable or the method that `total:` names.
    fn read_named_value(&mut self, key_child: &ChildReading<'tree>) -> FactId {
        let value_name = self.to_symbol_name(key_child.node);
        self.scoped_variables
            .find_variable(value_name)
            .unwrap_or_else(|| self.read_bare_name(key_child.node, value_name))
    }

    /// Returns the value of an operation with two sides.
    fn read_binary(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let [left_child, .., right_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };
        match self.read_operator_text(open_node.node) {
            ADDING_SIGN => self.read_added_item(left_child, right_child),
            operator_text => self
                .read_operator(operator_text, left_child, right_child)
                .unwrap_or(CONSTANT_EXPRESSION),
        }
    }

    /// Returns what an operator gives if that can be more than a number or a truth value.
    pub(super) fn read_operator(
        &mut self,
        operator_text: &str,
        left_child: &ChildReading<'tree>,
        right_child: &ChildReading<'tree>,
    ) -> Option<FactId> {
        match operator_text {
            "||" | "or" => {
                let choice_values = [self.child_value(left_child), self.child_value(right_child)];
                Some(self.fact_builder.add_choice(&choice_values))
            }
            "&&" | "and" => Some(self.child_value(right_child)),

            // keep a text that a page shows as it is, because Rails escapes what the code adds to it
            "%" | "+" if self.is_escaped_text(left_child.value) => Some(left_child.value),

            // fill the values into a text, or join two texts
            "%" if self.is_text(left_child) => Some(self.fill_text(left_child, right_child)),
            "+" if self.reads_address(left_child) => {
                let (base_address, joined_address) = (self.child_value(left_child), self.child_value(right_child));
                Some(self.join_addresses(base_address, &[joined_address]))
            }
            "+" if self.is_text(left_child) || self.is_text(right_child) => {
                Some(self.join_children(&[*left_child, *right_child]))
            }

            // go on from a folder, as in `Rails.root / "exports"` and `Rails.root + name`
            "/" | "+" if self.holds_path(left_child.value) => Some(self.join_operand(left_child, right_child)),
            "/" if self.divides_path(left_child, right_child) => Some(self.join_operand(left_child, right_child)),

            // take the side that the code writes or that no visitor sent, because both sides hold each item of the
            // result
            "&" => Some(self.read_shared_items(left_child, right_child)),

            // keep both sides as arrays, because either one can hold rows. one number makes the result a number
            "+" | "-" | "|" => {
                let operand_values = self.read_operand_arrays(left_child, right_child);
                Some(operand_values.map_or(CONSTANT_EXPRESSION, |operand_values| {
                    self.fact_builder.add_choice(&operand_values)
                }))
            }
            _ => None,
        }
    }

    /// Returns the two sides of an operator between lists as arrays, or nothing if one of them is a number.
    fn read_operand_arrays(
        &mut self,
        left_child: &ChildReading<'tree>,
        right_child: &ChildReading<'tree>,
    ) -> Option<[FactId; 2]> {
        let (left_value, right_value) = (self.child_value(left_child), self.child_value(right_child));
        let has_number = [left_value, right_value].contains(&CONSTANT_EXPRESSION);
        (!has_number).then(|| {
            [
                self.read_array_value(left_value, left_child.node),
                self.read_array_value(right_value, right_child.node),
            ]
        })
    }

    /// Returns the items that two lists share, as in `params[:columns] & COLUMNS`. A visitor only chooses among the items
    /// of the other list.
    fn read_shared_items(&mut self, left_child: &ChildReading<'tree>, right_child: &ChildReading<'tree>) -> FactId {
        let Some(operand_values) = self.read_operand_arrays(left_child, right_child) else {
            return CONSTANT_EXPRESSION;
        };

        // take the list that the code fixes, or the one beside a part of the request
        let [left_value, right_value] = operand_values;
        for (list_value, other_value) in [(left_value, right_value), (right_value, left_value)] {
            if self.is_fixed_list(list_value) || self.starts_at_request(other_value) {
                return list_value;
            }
        }
        self.fact_builder.add_choice(&operand_values)
    }

    /// Says whether a list is a constant, or one whose items the code writes.
    pub(super) fn is_fixed_list(&self, list_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        match file_facts.expression(list_value) {
            Expression::ConstantName { .. } | Expression::ClassConstant { .. } => true,
            Expression::Array(item_list) => {
                let (item_pairs, _) = file_facts.list_values(item_list).as_chunks::<2>();
                let mut item_values = item_pairs.iter().map(|[_, item_value]| *item_value);
                item_values.all(|item_value| file_facts.expression(item_value).is_written())
            }
            _ => false,
        }
    }

    /// Returns the path of a folder with the value after an operator in it.
    fn join_operand(&mut self, left_child: &ChildReading<'tree>, right_child: &ChildReading<'tree>) -> FactId {
        let path_part = self.read_text_part(right_child);
        self.join_path(left_child.value, vec![path_part])
    }

    /// Says whether a `/` joins two parts of a path, because one side of it is a text or a longer path. A number has
    /// neither one beside it.
    fn divides_path(&self, left_child: &ChildReading<'tree>, right_child: &ChildReading<'tree>) -> bool {
        let (left_value, right_value) = (left_child.value, right_child.value);
        let is_text_behind =
            self.is_request_item(right_value) || right_child.kind == RubyKind::Text || self.holds_text(right_value);

        // a written number has no path after it
        self.holds_text(left_value)
            || self.is_longer_path(left_value)
            || left_value != CONSTANT_EXPRESSION && is_text_behind
    }

    /// Returns a text with the values that `%` puts into it: a single one, or those of a list or a hash.
    fn fill_text(&mut self, text_child: &ChildReading<'tree>, value_child: &ChildReading<'tree>) -> FactId {
        let given_value = self.child_value(value_child);
        let Expression::Array(item_list) = self.fact_builder.file_facts.expression(given_value) else {
            return self.join_children(&[*text_child, *value_child]);
        };

        // leave out the keys
        let mut text_parts = vec![self.read_text_part(text_child)];
        let (item_pairs, _) = self.fact_builder.file_facts.list_values(item_list).as_chunks::<2>();
        text_parts.extend(item_pairs.iter().map(|[_, item_value]| to_text_part(*item_value)));
        self.open_escapes(&mut text_parts);
        self.fact_builder.join_text_parts(&text_parts)
    }

    /// Fills the later values into a first text such as `"cents = %s"`, which has no quotes around its `%s`. Rails
    /// escapes a value only for a place between quotes. Returns nothing for any other first value.
    pub(super) fn fill_open_text(&mut self, child_readings: &[ChildReading<'tree>]) -> Option<FactId> {
        let [text_child, _, ..] = child_readings else {
            return None;
        };
        let is_open_text = matches!(text_child.kind, RubyKind::Text | RubyKind::HeredocBody)
            && holds_open_sign(self.node_text(text_child.node));
        is_open_text.then(|| self.join_children(child_readings))
    }

    /// Joins the values of children to one text.
    pub(super) fn join_children(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut text_parts: Vec<_> = child_readings
            .iter()
            .map(|child_reading| self.read_text_part(child_reading))
            .collect();
        self.open_escapes(&mut text_parts);
        self.fact_builder.join_text_parts(&text_parts)
    }

    /// Says whether a value is a text that the code writes or builds.
    pub(super) fn holds_text(&self, given_value: FactId) -> bool {
        self.holds_expression(given_value, |value_expression| {
            matches!(
                value_expression,
                Expression::Text(_) | Expression::Query { .. } | Expression::Address { .. } | Expression::Joined(_)
            )
        })
    }

    /// Says whether a value is of a kind. One such value of a choice is enough. A value that a call can have changed
    /// counts as the one before the call.
    pub(super) fn holds_expression(
        &self,
        given_value: FactId,
        is_searched_expression: impl Fn(Expression) -> bool,
    ) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let mut waiting_values = Vec::new();
        let mut next_value = Some(given_value);
        for _ in 0..MAXIMUM_BRANCH_VALUES {
            let Some(searched_value) = next_value else {
                return false;
            };

            // go on with each value of a branch, and with the value before a call that can have changed it
            match file_facts.expression(searched_value) {
                value_expression if is_searched_expression(value_expression) => return true,
                Expression::Choice(choice_list) => waiting_values.extend(file_facts.list_values(choice_list)),
                Expression::ChangedVariable { earlier_value, .. } => waiting_values.push(earlier_value),
                _ => {}
            }
            next_value = waiting_values.pop();
        }
        false
    }

    /// Returns the value of an operation with one side, such as `!open` or `+"total"`, or of a pattern.
    fn read_operation(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let operand_value = self.last_value(child_readings);
        if self.holds_text(operand_value) {
            operand_value
        } else {
            CONSTANT_EXPRESSION
        }
    }

    /// Returns the value of a range. A range of written numbers never grows.
    fn read_range(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut range_sides = child_readings.iter();
        match range_sides.all(|child_reading| self.child_value(child_reading) == CONSTANT_EXPRESSION) {
            true => CONSTANT_EXPRESSION,
            false => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns the item of `rentals[0]`. For a class it returns a call of the class's own method, as in `Rental[5]`.
    fn read_item(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let Some((object_child, key_children)) = child_readings.split_first() else {
            return UNKNOWN_EXPRESSION;
        };
        let object_value = self.child_value(object_child);
        if is_assigned_node(self.outer_kind(), open_node.field) {
            return object_value;
        }

        // leave out what the server itself adds to the request of a Rack app
        let object_expression = self.fact_builder.file_facts.expression(object_value);
        let is_request = matches!(object_expression, Expression::RequestValue { .. });
        let first_key = key_children.first().filter(|_| is_request);
        if first_key.is_some_and(|key_child| self.is_server_key(key_child)) {
            return UNKNOWN_EXPRESSION;
        }

        // limit the part of a text that a pattern such as `/\d+/` finds
        let first_key = key_children.first();
        let text_part_check = first_key.and_then(|key_child| find_text_part_check(self.node_text(key_child.node)));
        if let Some(text_part_check) = text_part_check {
            return self.limit_value(object_value, text_part_check);
        }

        // take the item of any other object
        if !matches!(object_expression, Expression::ConstantName { .. }) {
            return self
                .fact_builder
                .add_value_part(Expression::Element(object_value), object_value);
        }

        // call the class with the keys
        let key_values: Vec<FactId> = key_children
            .iter()
            .map(|child_reading| self.child_value(child_reading))
            .collect();
        let call_expression = Expression::Call {
            object_value,
            method_name: self.fact_builder.intern(ITEM_METHOD),
            argument_list: self.fact_builder.file_facts.add_list(&key_values),
        };
        let item_line = to_line_number(to_line(open_node.node));
        self.fact_builder.add_call(call_expression, item_line)
    }

    /// Returns the constant of a class that is a value itself, as in `self.class::LIMIT`.
    fn read_inner_constant(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let [scope_child, .., name_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };

        // leave out a constant that the code assigns
        let class_value = self.child_value(scope_child);
        if is_assigned_node(self.outer_kind(), open_node.field) {
            return UNKNOWN_EXPRESSION;
        }
        let constant_name = self.fact_builder.intern(self.node_text(name_child.node));
        self.fact_builder.add_value_part(
            Expression::ClassConstant {
                class_value,
                constant_name,
            },
            class_value,
        )
    }
}

/// Says whether a text holds a `%s` that does not stand right after a quote. The one that starts `%s(open)` belongs to
/// the code.
fn holds_open_sign(text_code: &str) -> bool {
    let inner_text = text_code.get(1..).unwrap_or_default();
    let mut sign_positions = inner_text.match_indices("%s").map(|(sign_position, _)| sign_position);
    sign_positions.any(|sign_position| !inner_text[..sign_position].ends_with(['\'', '"', '%']))
}
