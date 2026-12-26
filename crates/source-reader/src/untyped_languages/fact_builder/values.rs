//! Adds the choices, the lists, the calls and the results of functions, which the readers of several languages make in
//! the same way.

use super::FactBuilder;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, DeclaredType, Expression, FactId, MAXIMUM_RETURNED_VALUES, UNKNOWN_EXPRESSION,
};

/// Limits the values of one choice.
const MAXIMUM_CHOICES: usize = 8;

impl FactBuilder<'_> {
    /// Returns one value for several that the code chooses from. A choice inside a choice adds its own values. Past the
    /// limit, a value that can change takes the place of one that the code writes itself.
    pub fn add_choice(&mut self, choice_values: &[FactId]) -> FactId {
        let mut known_choices: Vec<FactId> = Vec::new();
        for choice_value in choice_values {
            // keep each value once
            for inner_choice in self.file_facts.list_choices(choice_value) {
                if known_choices.contains(inner_choice) {
                    continue;
                }

                // add the value while there are few choices
                if known_choices.len() < MAXIMUM_CHOICES {
                    known_choices.push(*inner_choice);
                    continue;
                }

                // find the last value that the code writes itself
                let file_facts = &self.file_facts;
                let is_written_value = |choice_value: &FactId| file_facts.expression(*choice_value).is_written();
                let mut changeable_choices = known_choices.iter_mut();
                let written_choice = changeable_choices.rfind(|choice_value| is_written_value(choice_value));

                // replace that value if the new one can change
                if let Some(written_choice) = written_choice.filter(|_| !is_written_value(inner_choice)) {
                    *written_choice = *inner_choice;
                }
            }
        }

        // return a single value as it is
        if let [only_choice] = known_choices[..] {
            return only_choice;
        }
        let choice_list = self.file_facts.add_list(&known_choices);
        self.add_expression(Expression::Choice(choice_list))
    }

    /// Returns a part of a value. A part of an unknown value is unknown too.
    pub fn add_value_part(&mut self, part_expression: Expression, whole_value: FactId) -> FactId {
        if whole_value == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }
        self.add_expression(part_expression)
    }

    /// Returns an array from its keys and values. If every item is unknown, one of them stands for all.
    pub fn add_array(&mut self, array_items: &[FactId]) -> FactId {
        // keep only the first key and value of an array with no known item
        let has_known_item = array_items.iter().any(|item_value| *item_value != UNKNOWN_EXPRESSION);
        let first_item = array_items.get(..2).unwrap_or_default();
        let kept_items = if has_known_item {
            array_items
        } else {
            first_item
        };

        // keep the items as a list, and let the array hold its index
        let item_list = self.file_facts.add_list(kept_items);
        self.add_expression(Expression::Array(item_list))
    }

    /// Joins a declared type with a value. The value says more if the link can type it.
    pub fn join_declared_type(&mut self, declared_type: DeclaredType, given_value: FactId) -> FactId {
        if declared_type.is_none() {
            return given_value;
        }
        if declared_type.is_number {
            return CONSTANT_EXPRESSION;
        }

        // keep both if the value is known
        let typed_value = self.share_expression(Expression::Typed(declared_type));
        if given_value == UNKNOWN_EXPRESSION {
            return typed_value;
        }
        self.add_choice(&[typed_value, given_value])
    }

    /// Writes down a call with its operation and tells its closures that the call receives them.
    pub fn add_call(&mut self, call_expression: Expression, call_line: u32) -> FactId {
        let call_value = self.add_expression(call_expression);
        self.add_operation(call_value, call_line);
        let (Expression::Call { argument_list, .. }
        | Expression::FunctionCall { argument_list, .. }
        | Expression::New { argument_list, .. }) = call_expression
        else {
            return call_value;
        };
        self.set_closure_call(argument_list, call_value);
        call_value
    }

    /// Says whether an argument names a class or holds a closure. Such a call says something about its result or its
    /// closure even on an unknown object, as `$container->get(Order::class)` does.
    pub fn holds_class_or_closure(&self, argument_list: FactId) -> bool {
        let file_facts = &self.file_facts;
        file_facts.list_values(argument_list).iter().any(|argument_value| {
            matches!(
                file_facts.expression(*argument_value),
                Expression::ClassName(_) | Expression::Closure(_)
            )
        })
    }

    /// Says whether an argument is the text of a query. Such a call reaches a database even on an unknown object, as
    /// `$connection->query("SELECT ...")` does.
    pub fn holds_query_text(&self, argument_list: FactId) -> bool {
        let file_facts = &self.file_facts;
        let is_query =
            |argument_value: &FactId| matches!(file_facts.expression(*argument_value), Expression::Query { .. });

        // look into each value of a text that depends on a condition
        let mut argument_values = file_facts.list_values(argument_list).iter();
        argument_values.any(|argument_value| match file_facts.expression(*argument_value) {
            Expression::Choice(choice_list) => file_facts.list_values(choice_list).iter().any(is_query),
            _ => is_query(argument_value),
        })
    }

    /// Keeps the last value that a closure returns.
    pub fn set_closure_result(&mut self, closure_id: FactId, returned_value: FactId) {
        if let Some(closure_context) = self.file_facts.contexts.get_mut(closure_id as usize) {
            closure_context.returned_value = returned_value;
        }
    }

    /// Keeps the first values that a function returns and the last one.
    pub fn add_returned_value(&mut self, function_id: FactId, returned_value: FactId) {
        let Some(function_fact) = self.file_facts.functions.get_mut(function_id as usize) else {
            return;
        };

        // replace the last value once the limit is reached
        if function_fact.returned_values.len() == MAXIMUM_RETURNED_VALUES {
            function_fact.returned_values.pop();
        }
        function_fact.returned_values.push(returned_value);
    }
}
