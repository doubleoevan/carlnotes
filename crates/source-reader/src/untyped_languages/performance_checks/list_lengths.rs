//! Says whether the code writes a list itself, limits it or lets it get any length.

use super::PerformanceReader;
use crate::untyped_languages::facts::{
    ContextKind, EMPTY_LIST, Expression, FactId, FileFacts, TypeKind, UNKNOWN_EXPRESSION,
};
use crate::untyped_languages::name_roles::{ClosureInput, FunctionResult};
use crate::untyped_languages::value_types::ValueKind;

/// Limits the lists that the search for a list's length reads.
pub(super) const MAXIMUM_READ_LISTS: usize = 64;

/// Limits the closures of one file whose loops the check looks for, because each search reads every loop of the file.
const MAXIMUM_SEARCHED_CLOSURES: usize = 256;

/// Names the method of an enum that lists its cases.
const CASES_METHOD: &str = "cases";

/// Says what limits the length of a list.
enum ListLength {
    /// Marks a list with a length that the code limits.
    Limited,
    /// Marks a list with any length.
    Unlimited,
    /// Holds the lists that give a list its length.
    DependsOnLists(Vec<FactId>),
}

impl PerformanceReader<'_, '_, '_> {
    /// Says whether a loop over a list has few rounds, because the code writes each element of the list itself or
    /// because the list holds batches.
    pub(super) fn has_few_items(&mut self, list_value: FactId) -> bool {
        self.has_fixed_length(list_value) || self.holds_batches(list_value)
    }

    /// Says whether the code writes every item of a list itself. A list that grows each time the code runs has no fixed
    /// length, even if its items are fixed.
    fn has_fixed_length(&mut self, list_value: FactId) -> bool {
        if let Some(has_fixed_length) = self.fixed_lengths.get(&list_value) {
            return *has_fixed_length;
        }
        let has_fixed_length = self.search_fixed_length(list_value);
        self.fixed_lengths.insert(list_value, has_fixed_length);
        has_fixed_length
    }

    /// Searches the lists that a list takes its items from for one that the code does not write itself.
    fn search_fixed_length(&mut self, first_list: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut waiting_lists = vec![first_list];
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_list) = waiting_lists.pop() else {
                return true;
            };

            // go on with every list that an array or a choice holds, because each of them has to be fixed
            match file_facts.expression(waiting_list) {
                // leave out a class that a constant names, because `Order.find_each` reads its rows. a name such as
                // `STATUSES` is a list, even if no selected file declares it
                Expression::ConstantName { constant_name, .. }
                    if self.file_typing.value_type(waiting_list).kind == ValueKind::ClassName
                        && self.has_lowercase_letter(constant_name) =>
                {
                    return false;
                }
                Expression::Constant | Expression::ClassConstant { .. } | Expression::ConstantName { .. } => {}
                Expression::Array(item_list) => waiting_lists.extend(list_spread_lists(file_facts, item_list)),
                Expression::Choice(choice_list) => waiting_lists.extend(file_facts.list_values(choice_list)),

                // accept the cases of an enum, as in `collect(OrderStatus::cases())`, and the fixed values that a
                // method of the read returns
                Expression::Call {
                    object_value,
                    method_name,
                    ..
                } if self.is_case_list(object_value, method_name) || self.is_fixed_call(waiting_list) => {}

                // go on with the object of a call such as `STATES.each_with_index`
                Expression::Call {
                    object_value,
                    method_name,
                    ..
                } if self.keeps_list_length(waiting_list, method_name) => waiting_lists.push(object_value),
                Expression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.returns_argument_elements(function_name) && !starts_empty_list(file_facts, argument_list) => {
                    let argument_values = file_facts.list_values(argument_list).iter().copied();
                    waiting_lists.extend(argument_values.filter(|argument_value| {
                        !matches!(file_facts.expression(*argument_value), Expression::Closure(_))
                    }));
                }

                // accept a property that nothing changes, because it keeps the items of its declaration
                Expression::Property { .. } if self.known_value_reader.read_known_value(waiting_list).is_fixed() => {}

                // go on with the list around an item. a list inside an array of fixed values is written too
                Expression::ItemOf(outer_list) | Expression::Element(outer_list)
                    if self.known_value_reader.read_known_value(waiting_list).is_fixed() =>
                {
                    waiting_lists.push(outer_list);
                }
                _ => return false,
            }
        }
        false
    }

    /// Says whether a name has a letter that is no capital one.
    fn has_lowercase_letter(&self, name_id: FactId) -> bool {
        let name_text = self.file_typing.link_index.name_table.text(name_id);
        name_text.contains(char::is_lowercase)
    }

    /// Says whether a call lists the cases of an enum of the read.
    fn is_case_list(&self, object_value: FactId, method_name: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        let object_class = self.file_typing.value_type(object_value).class;
        let linked_type = object_class
            .to_project()
            .and_then(|type_id| link_index.linked_type(type_id));

        // look for the method of an enum, because any other class can have a method of this name
        linked_type.is_some_and(|linked_type| linked_type.kind == TypeKind::Enum)
            && link_index
                .name_table
                .text(method_name)
                .eq_ignore_ascii_case(CASES_METHOD)
    }

    /// Says whether a call returns the fixed values of a method of the read, as `Rental.statuses` does in Ruby.
    fn is_fixed_call(&self, call_value: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        let called_function = self.file_typing.called_function(call_value);
        !link_index.language_data.has_enum_types
            && called_function
                .and_then(|function_id| link_index.linked_function(function_id))
                .is_some_and(|linked_function| linked_function.has_fixed_result)
    }

    /// Says whether a call returns a list that is no longer than the one that it is made on.
    fn keeps_list_length(&self, call_value: FactId, method_name: FactId) -> bool {
        let method_name = self.file_typing.link_index.name_key(method_name);
        self.performance_lists.kept_length_methods.contains(&method_name)
            && self.file_typing.called_function(call_value).is_none()
    }

    /// Says whether a function returns only elements of its arguments, as `collect` and `array_filter` do.
    fn returns_argument_elements(&self, function_name: FactId) -> bool {
        let function_roles = self.file_typing.link_index.find_function_roles(function_name);
        function_roles.is_some_and(|function_roles| function_roles.result == FunctionResult::SameList)
    }

    /// Says whether each element of a list is a batch of a larger one, as in `array_chunk($ids, 500)` and
    /// `$orders->chunk(500)`.
    fn holds_batches(&self, list_value: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        match self.file_typing.file_facts.expression(list_value) {
            Expression::Call { method_name, .. } => {
                link_index.find_method_roles(method_name).closure_input == ClosureInput::Batch
            }

            // look for a function such as `array_chunk`, which splits a list without a closure
            Expression::FunctionCall { function_name, .. } => {
                let function_name = link_index.name_key(function_name);
                self.performance_lists.batch_functions.contains(&function_name)
            }
            _ => false,
        }
    }

    /// Says whether the code limits the length of a list. Every list that gives it its length has to be limited.
    pub(super) fn has_limited_length(&mut self, list_value: FactId) -> bool {
        if let Some(has_limited_length) = self.limited_lengths.get(&list_value) {
            return *has_limited_length;
        }
        let has_limited_length = self.search_limited_length(list_value);
        self.limited_lengths.insert(list_value, has_limited_length);
        has_limited_length
    }

    /// Searches the lists that give a list its length for one with no limit.
    fn search_limited_length(&mut self, first_list: FactId) -> bool {
        let mut waiting_lists = vec![first_list];
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_list) = waiting_lists.pop() else {
                return true;
            };
            match self.read_list_length(waiting_list) {
                ListLength::Limited => {}
                ListLength::Unlimited => return false,
                ListLength::DependsOnLists(source_lists) => waiting_lists.extend(source_lists),
            }
        }
        false
    }

    /// Reads what limits the length of a list.
    fn read_list_length(&mut self, list_value: FactId) -> ListLength {
        let (link_index, file_facts) = (self.file_typing.link_index, self.file_typing.file_facts);
        if self.has_fixed_length(list_value) {
            return ListLength::Limited;
        }
        match file_facts.expression(list_value) {
            // go on with every list that the code spreads into an array. the rest is as long as the code writes it
            Expression::Array(item_list) => ListLength::DependsOnLists(list_spread_lists(file_facts, item_list)),

            // go on with the list that a method is called on
            Expression::Call {
                object_value,
                method_name,
                ..
            } => {
                // compare the method's name with the ones that limit the length
                let method_name = link_index.name_key(method_name);
                if self.performance_lists.limiting_methods.contains(&method_name) {
                    ListLength::Limited
                } else {
                    ListLength::DependsOnLists(vec![object_value])
                }
            }

            // go on with the list beside the closure of `array_map`, which is as long as the result
            Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } => {
                let function_name = link_index.name_key(function_name);
                if self.performance_lists.limiting_functions.contains(&function_name) {
                    return ListLength::Limited;
                }
                match (
                    self.file_typing.find_element_list(function_name, argument_list, 0),
                    file_facts.list_values(argument_list),
                ) {
                    (Some(element_list), _) => ListLength::DependsOnLists(vec![element_list]),
                    // count the list of a function that gets nothing as unlimited, because only its own code knows it
                    (None, []) => ListLength::Unlimited,
                    (None, argument_values) => ListLength::DependsOnLists(argument_values.to_vec()),
                }
            }

            // follow the values that a value stands for
            Expression::NamedArgument {
                argument_value: inner_value,
                ..
            }
            | Expression::ChangedVariable {
                changing_call: inner_value,
                ..
            } => ListLength::DependsOnLists(vec![inner_value]),
            Expression::Choice(value_list) => ListLength::DependsOnLists(file_facts.list_values(value_list).to_vec()),
            Expression::Closure(context_id) => self.read_started_requests(context_id),
            Expression::AppendedList { added_item, .. } => self.find_loop_lists(added_item),

            // count one of several batches as limited
            Expression::ItemOf(batch_list) | Expression::Element(batch_list) if self.holds_batches(batch_list) => {
                ListLength::Limited
            }
            Expression::ClosureParameter {
                context_id,
                parameter_index: 0,
            } if self.takes_batch(context_id) => ListLength::Limited,
            _ => ListLength::Unlimited,
        }
    }

    /// Reads what limits the requests that the closure of a pool starts. The closure returns them, or it starts one
    /// after another in a loop.
    fn read_started_requests(&mut self, closure_id: FactId) -> ListLength {
        let code_contexts = &self.file_typing.file_facts.contexts;
        let returned_value = code_contexts
            .get(closure_id as usize)
            .map_or(UNKNOWN_EXPRESSION, |closure_context| closure_context.returned_value);
        if returned_value != UNKNOWN_EXPRESSION {
            return ListLength::DependsOnLists(vec![returned_value]);
        }

        // count a closure past the limit as one with no loop
        if self.searched_closure_count == MAXIMUM_SEARCHED_CLOSURES {
            return ListLength::Limited;
        }
        self.searched_closure_count += 1;

        // read the loops right inside the closure
        let mut loop_lists = Vec::new();
        for context_fact in code_contexts
            .iter()
            .filter(|context_fact| context_fact.parent == closure_id)
        {
            match context_fact.kind {
                ContextKind::ItemLoop => loop_lists.push(context_fact.list_or_call),
                ContextKind::ConditionLoop => return ListLength::Unlimited,
                ContextKind::Closure | ContextKind::Batch => {}
            }
        }
        ListLength::DependsOnLists(loop_lists)
    }

    /// Finds the lists whose loops add an item to another list, as in
    /// `foreach ($urls as $url) { $promises[] = $client->getAsync($url); }`.
    fn find_loop_lists(&self, added_item: FactId) -> ListLength {
        let file_facts = self.file_typing.file_facts;
        let mut loop_lists = Vec::new();
        let mut waiting_values = vec![added_item];

        // look inside the item for the elements of a loop
        for _ in 0..MAXIMUM_READ_LISTS {
            let Some(waiting_value) = waiting_values.pop() else {
                break;
            };
            match file_facts.expression(waiting_value) {
                Expression::ItemOf(loop_list) | Expression::KeyOf(loop_list) => loop_lists.push(loop_list),
                list_expression => {
                    file_facts.visit_inner_values(list_expression, &mut |inner_value| waiting_values.push(inner_value));
                }
            }
        }

        // go on with the lists of the loops. an item that names no loop says nothing about how many there are
        if loop_lists.is_empty() {
            ListLength::Unlimited
        } else {
            ListLength::DependsOnLists(loop_lists)
        }
    }

    /// Says whether a closure gets a batch of a larger list, as the one of `chunk` and the one of an `each` over
    /// chunks do.
    fn takes_batch(&self, closure_id: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let closure_context = file_facts.contexts.get(closure_id as usize);
        let receiving_call = closure_context.map(|closure_context| file_facts.expression(closure_context.list_or_call));
        let Some(Expression::Call {
            object_value,
            method_name,
            ..
        }) = receiving_call
        else {
            return false;
        };

        // read what the receiving method gives its closure
        match self.file_typing.link_index.find_method_roles(method_name).closure_input {
            ClosureInput::Batch => true,
            ClosureInput::EachElement => self.holds_batches(object_value),
            _ => false,
        }
    }
}

/// Says whether a call such as `collect()` or `collect([])` starts an empty list. `push` fills it later.
fn starts_empty_list(file_facts: &FileFacts, argument_list: FactId) -> bool {
    let mut argument_values = file_facts.list_values(argument_list).iter();
    argument_values
        .all(|argument_value| matches!(file_facts.expression(*argument_value), Expression::Array(EMPTY_LIST)))
}

/// Lists the lists that the code spreads into an array.
fn list_spread_lists(file_facts: &FileFacts, item_list: FactId) -> Vec<FactId> {
    let item_values = file_facts.list_values(item_list).iter();
    let spread_lists = item_values.filter_map(|item_value| match file_facts.expression(*item_value) {
        Expression::Spread(spread_list) => Some(spread_list),
        _ => None,
    });
    spread_lists.collect()
}
