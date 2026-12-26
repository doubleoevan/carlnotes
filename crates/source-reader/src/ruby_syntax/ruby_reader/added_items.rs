//! Follows the items that a method adds to a list, as `conditions.push(text)` and `columns.concat(names)` do.

use super::calls::CalledMethod;
use super::{ChildReading, RubyReader, list_argument_children};
use crate::name_table::NO_FACT;
use crate::ruby_syntax::node_kinds::RubyKind;
use crate::untyped_languages::facts::{Expression, FactId, UNKNOWN_EXPRESSION};

/// Lists the methods that texts have too. The reading of texts follows them for a value that a caller gave.
const SHARED_METHODS: [&str; 3] = ["concat", "insert", "prepend"];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the list that a call makes longer, and gives the variable that holds it the new value. Returns nothing
    /// for any other object, because a queue and a client have a `push` of their own.
    pub(super) fn find_longer_list(
        &mut self,
        list_child: &ChildReading<'tree>,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let earlier_list = self.child_value(list_child);
        let is_written_list = self.is_written_list(earlier_list);
        let method_name = called_method.method_name;
        let can_be_list = is_written_list || !SHARED_METHODS.contains(&method_name) && self.can_be_list(earlier_list);
        if !can_be_list || !is_written_list && self.find_changed_variable(list_child).is_none() {
            return None;
        }

        // read the new items. `insert` names their position first, and `concat` gets lists
        let mut added_items = Vec::new();
        for argument_child in list_argument_children(child_readings) {
            let argument_value = self.child_value(&argument_child);
            if matches!(
                self.fact_builder.file_facts.expression(argument_value),
                Expression::NamedArgument { .. }
            ) {
                return None;
            }

            // leave out an item that keeps the list short, and count each item of a list that `concat` gets
            if self.keeps_list_short(list_child, argument_value) {
                continue;
            }
            added_items.push(match method_name {
                "concat" => self
                    .fact_builder
                    .add_value_part(Expression::Spread(argument_value), argument_value),
                _ => argument_value,
            });
        }
        if method_name == "insert" && !added_items.is_empty() {
            added_items.remove(0);
        }

        // keep the call too if the object can be something else, such as the bikes of a rental
        if !is_written_list {
            self.add_method_call(earlier_list, called_method);
        }

        // put the items before or after the ones that the list holds
        let longer_list = match method_name {
            "prepend" | "unshift" => {
                let earlier_items = self.fact_builder.share_expression(Expression::Spread(earlier_list));
                let array_items: Vec<_> = added_items
                    .into_iter()
                    .chain([earlier_items])
                    .flat_map(|item_value| [UNKNOWN_EXPRESSION, item_value])
                    .collect();
                self.fact_builder.add_array(&array_items)
            }

            // add one item after the other
            _ => added_items.into_iter().fold(earlier_list, |known_list, added_item| {
                self.fact_builder.add_expression(Expression::AppendedList {
                    earlier_list: known_list,
                    added_item,
                })
            }),
        };
        self.change_variable(list_child, longer_list);
        Some(longer_list)
    }

    /// Says whether a value is a list that the code writes, with the items that it added so far.
    fn is_written_list(&self, list_value: FactId) -> bool {
        let written_list = self.find_original_list(list_value);
        self.holds_expression(written_list, |list_expression| {
            matches!(list_expression, Expression::Array(_))
        })
    }

    /// Says whether a value can be a list although the code does not write it here: what a caller gave, what a call
    /// returned, or a property that holds a list.
    fn can_be_list(&self, list_value: FactId) -> bool {
        let first_list = self.find_original_list(list_value);
        self.holds_expression(first_list, |list_expression| match list_expression {
            Expression::Parameter { .. } | Expression::ClosureParameter { .. } | Expression::Call { .. } => true,
            Expression::Property { property_name, .. } => {
                let property_value = self.find_property_value(property_name);
                property_value.is_some_and(|property_value| self.is_written_list(property_value))
            }
            _ => false,
        })
    }

    /// Returns what the own class has given a property so far.
    fn find_property_value(&self, property_name: FactId) -> Option<FactId> {
        let owner_type = self.open_types.last()?.type_id;
        self.fact_builder.find_assigned_value(owner_type, property_name)
    }

    /// Says whether an item leaves a list as short as it was: the code writes the item itself and adds it once, as
    /// `types << "email" if has_address` does. A text of several words can be a part of a query, and Security reads every
    /// item.
    pub(super) fn keeps_list_short(&self, list_child: &ChildReading<'tree>, added_item: FactId) -> bool {
        let is_added_once = self.fact_builder.current_context == NO_FACT;
        let is_local_list = list_child.kind == RubyKind::Identifier && self.is_written_list(list_child.value);
        let is_word_item = matches!(self.fact_builder.file_facts.expression(added_item), Expression::Text(_));
        !self.trusts_checks && is_added_once && is_local_list && (is_word_item || self.is_fixed_list(added_item))
    }

    /// Returns a list as it was before the code added items to it.
    pub(super) fn find_original_list(&self, list_value: FactId) -> FactId {
        let mut first_list = list_value;
        while let Expression::AppendedList { earlier_list, .. } = self.fact_builder.file_facts.expression(first_list) {
            first_list = earlier_list;
        }
        first_list
    }
}
