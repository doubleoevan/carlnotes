//! Tells a list that stays short from one that grows with the data.

use super::PerformanceReader;
use crate::csharp_syntax::extension_fit::is_interface_name;
use crate::typed_languages::facts::{Expression, FactId, to_operation_index};
use crate::typed_languages::project_types::{MEMBER_FIXED_SIZE_LIST, TypeMember};
use crate::typed_languages::value_types::ValueType;

/// Limits the calls and the names between a list and its start.
const MAXIMUM_LIST_STEPS: usize = 32;

/// Names the call that turns each item of a list into several.
const FLATTENING_CALL: &str = "SelectMany";

/// Says how many items a list has.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum ListSize {
    /// Holds as many items as the code writes.
    Fixed,
    /// Holds the parts of a longer list. The code works on many items at once.
    Parts,
    /// Holds as many items as a call allows, or the items of one part of a longer list.
    Limited,
    /// Holds the messages of a queue. Each one comes on its own, for as long as the program runs.
    Stream,
    /// Grows with the data.
    Growing,
}

impl ListSize {
    /// Says whether a query that runs for each item of the list can run many times in a row.
    pub(super) fn can_repeat_query(self) -> bool {
        matches!(self, Self::Limited | Self::Growing)
    }
}

impl PerformanceReader<'_, '_, '_> {
    /// Finds how many items a list has by following its calls and its names back to its start. The number of its items
    /// leads to the list too.
    pub(super) fn find_list_size(&mut self, expression_id: FactId) -> ListSize {
        self.find_list_size_in_steps(expression_id, MAXIMUM_LIST_STEPS)
    }

    /// Finds how many items a list has in a number of steps. A list that holds this one takes the steps that are left.
    fn find_list_size_in_steps(&mut self, expression_id: FactId, maximum_steps: usize) -> ListSize {
        let file_facts = self.file_typing.file_facts();
        let count_members = &self.performance_lists.lists.count_members;
        let mut current_id = expression_id;
        for remaining_steps in (0..maximum_steps).rev() {
            // a list that the code adds items to holds more than it started with
            if self.filled_lists.contains(&current_id) {
                break;
            }
            current_id = match file_facts.expression(current_id) {
                Expression::FixedSizeList => return ListSize::Fixed,
                Expression::Typed { origin_id, .. } => origin_id,
                Expression::Awaited(task_id) => task_id,
                // a member that only another part of a split read declares can be a list of fixed values too
                Expression::Member { .. }
                    if self.is_fixed_member(current_id)
                        || self.is_service_list(current_id)
                        || self.file_typing.type_of(current_id).is_unread() =>
                {
                    return ListSize::Fixed;
                }
                Expression::Member {
                    receiver_id,
                    member_name,
                } if count_members.contains(&member_name) => receiver_id,
                Expression::Element(outer_list_id)
                    if self.find_list_size_in_steps(outer_list_id, remaining_steps) == ListSize::Parts =>
                {
                    return ListSize::Limited;
                }
                Expression::Result {
                    receiver_id,
                    member_name,
                } => match self.find_returned_size(current_id, member_name) {
                    Some(returned_size) => return returned_size,
                    None => receiver_id,
                },
                _ => break,
            };
        }
        ListSize::Growing
    }

    /// Says how many items a call returns, or nothing for a call that returns at most the items of the list before it.
    fn find_returned_size(&mut self, call_id: FactId, called_name: FactId) -> Option<ListSize> {
        // the name of the call can say it
        let performance_lists = self.performance_lists;
        if performance_lists.lists.chunk_operations.contains(&called_name) {
            return Some(ListSize::Parts);
        }
        if performance_lists.lists.stream_operations.contains(&called_name) {
            return Some(ListSize::Stream);
        }

        // so can its arguments
        if performance_lists.queries.limit_operations.contains(&called_name) {
            return Some(ListSize::Limited);
        }
        if self.is_fixed_size_list_call(call_id) {
            return Some(ListSize::Fixed);
        }

        // a method that only another part of a split read declares can return the parts of a list
        if self.file_typing.type_of(call_id).is_unread() {
            return Some(ListSize::Parts);
        }

        // any other method of the read can return a list of any size
        if let Some(called_method) = self.file_typing.find_origin_member(call_id) {
            let has_inner_lists = self.is_list_of_lists(called_method.type_member.value_type);
            return Some(if has_inner_lists {
                ListSize::Parts
            } else {
                ListSize::Growing
            });
        }

        // this call makes several items of each one
        let called_text = self.file_typing.link_index().name_table.text(called_name);
        (called_text == FLATTENING_CALL).then_some(ListSize::Growing)
    }

    /// Says whether a type is a list of lists, as a method returns it that splits one list into parts.
    fn is_list_of_lists(&self, value_type: ValueType) -> bool {
        // the one argument of the type is the type of its items
        let item_type = self.file_typing.find_platform_type(value_type.argument_type);
        let part_types = &self.performance_lists.lists.part_types;
        value_type.argument_count == 1 && item_type.is_some_and(|item_type| part_types.contains(&item_type))
    }

    /// Says whether a value is a list of the repository that holds as many items as its declaration writes.
    fn is_fixed_member(&mut self, expression_id: FactId) -> bool {
        let read_member = self.file_typing.find_origin_member(expression_id);
        read_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_FIXED_SIZE_LIST != 0)
    }

    /// Says whether a value lists the services that the code registers: a field or a parameter of the constructor of a
    /// type such as `IEnumerable<IValidator>`. ASP.NET Core passes every service of an interface that way. An interface
    /// of the repository with no method, such as `IKeyedModel`, describes rows and no service.
    fn is_service_list(&mut self, expression_id: FactId) -> bool {
        let file_facts = self.file_typing.file_facts();
        let is_own_member = matches!(
            file_facts.expression(expression_id),
            Expression::Member { receiver_id, .. } if matches!(file_facts.expression(receiver_id), Expression::Own(_))
        );
        if !is_own_member {
            return false;
        }

        // compare the list's type and the name of what it holds
        let value_type = self.file_typing.type_of(expression_id);
        let link_index = self.file_typing.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let list_type = self.file_typing.find_platform_type(value_type.base_type);
        let element_type = value_type.argument_type;
        let (element_name, has_method) = match element_type.to_project() {
            Some(type_id) => (self.find_type_name(type_id), self.has_method(type_id)),
            None => (element_type.to_outside(), true),
        };
        list_type == Some(value_type_lists.enumerable_type)
            && has_method
            && element_name.is_some_and(|type_name| is_interface_name(link_index.name_table.text(type_name)))
    }

    /// Says whether a type of the repository declares a method or inherits one from another type of the repository. A
    /// type with unread members can have one.
    fn has_method(&self, type_id: u32) -> bool {
        let project_types = &self.file_typing.link_index().project_types;
        let type_lineage = project_types.list_lineage(type_id).into_iter();
        let mut type_members = type_lineage.flat_map(|lineage_type| project_types.list_every_member(lineage_type));
        type_members.any(TypeMember::is_method) || project_types.has_unread_members(type_id)
    }

    /// Says whether a number is one that the code or its settings choose, such as `Environment.ProcessorCount`.
    pub(super) fn is_chosen_count(&mut self, expression_id: FactId) -> bool {
        if self.file_typing.is_constant_value(expression_id) {
            return true;
        }
        let Expression::Member { member_name, .. } = self.file_typing.file_facts().expression(expression_id) else {
            return false;
        };

        // the name of a setting can say that it is a count
        let member_text = self.file_typing.link_index().name_table.text(member_name);
        let member_text = member_text.to_ascii_lowercase();
        let count_words = &self.performance_lists.lists.count_words;
        count_words.iter().any(|count_word| member_text.contains(count_word))
    }

    /// Says whether a call returns a list whose length the code says, such as every value of an enum.
    fn is_fixed_size_list_call(&mut self, expression_id: FactId) -> bool {
        let list_calls = &self.performance_lists.lists;
        let fixed_size_list_operations = &list_calls.fixed_size_list_operations;
        if self.file_typing.is_operation(expression_id, fixed_size_list_operations) {
            return true;
        }

        // any other call has to take the length as an argument
        let counted_operations = &list_calls.counted_list_operations;
        if !self.file_typing.is_operation(expression_id, counted_operations) {
            return false;
        }

        // the code has to choose every argument
        let file_facts = self.file_typing.file_facts();
        let call_operation =
            to_operation_index(expression_id).and_then(|operation_index| file_facts.operations.get(operation_index));

        // a value that no call makes has no arguments
        let argument_ids = call_operation.map_or(&[][..], |operation_fact| file_facts.list_arguments(operation_fact));
        argument_ids
            .iter()
            .all(|argument_id| self.is_chosen_count(*argument_id))
    }
}
