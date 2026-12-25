//! Finds what a member of a type outside the repository returns, from the tables of packages and from the rule files.

use crate::csharp_syntax::used_members::CSharpCall;
use crate::csharp_syntax::value_type_lists::TASK_CALL_ENDING;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, MemberLookup};

impl FileTyping<'_, '_> {
    /// Returns what a method that no file declares returns, from the tables of the packages or from the rule file. What
    /// the rule file lists becomes a task if the name of the method ends in `Async`.
    pub(super) fn find_outside_result(&mut self, csharp_call: CSharpCall) -> ValueType {
        let MemberLookup {
            receiver_type,
            member_name,
            ..
        } = csharp_call.member_lookup;
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;

        // a call on a task yields a task again or what the task holds
        if receiver_type.is_task {
            return if value_type_lists.is_same_task_call(member_name) {
                receiver_type
            } else {
                self.find_task_result(receiver_type, member_name)
            };
        }

        // the type between the angle brackets names what the call returns or what the returned list holds
        let type_argument = self.file_scope.type_of_written(csharp_call.type_argument);
        let package_type = self
            .find_generic_extension(receiver_type, member_name, type_argument)
            .or_else(|| self.find_package_member(receiver_type, member_name, type_argument));
        if let Some(package_type) = package_type {
            return package_type;
        }

        // the written type fills what a listed member returns
        let returned_type = if let Some(member_type) = self.find_listed_member_type(receiver_type, member_name) {
            if csharp_call.type_argument == NO_FACT {
                member_type
            } else {
                ValueType {
                    argument_type: type_argument.base_type,
                    argument_count: 1,
                    ..member_type
                }
            }
        } else if value_type_lists.type_argument_operations.contains(&member_name) && !type_argument.is_none() {
            // the operation returns one value of the written type
            type_argument
        } else if value_type_lists.type_argument_list_operations.contains(&member_name) && !type_argument.is_none() {
            ValueType::elements_of(type_argument.base_type)
        } else {
            self.find_list_call_type(receiver_type, member_name)
        };

        // an extension method of a package comes last, because most names of lists and queries are such methods too
        let is_extension = returned_type.is_none()
            && !csharp_call.is_bare
            && !self.is_type_receiver(receiver_type, csharp_call.receiver_id);
        if is_extension
            && let Some(package_type) = self.find_package_extension(receiver_type, member_name, type_argument)
        {
            return package_type;
        }

        // an asynchronous call returns a task
        if link_index.name_table.text(member_name).ends_with(TASK_CALL_ENDING) {
            returned_type.to_task()
        } else {
            returned_type
        }
    }

    /// Returns what a call on a query or on a list returns: a value of the same type, a list in memory or one element.
    pub(super) fn find_list_call_type(&self, receiver_type: ValueType, member_name: FactId) -> ValueType {
        let value_type_lists = &self.link_index().linked_rules.value_type_lists;
        let list_type = self.to_list_type(receiver_type);
        if value_type_lists.same_type_operations.contains(&member_name) {
            list_type
        } else if value_type_lists.list_operations.contains(&member_name) {
            // the rows are a list in memory now
            ValueType::elements_of(list_type.argument_type)
        } else if value_type_lists.element_members.contains(&member_name) {
            list_type.to_element()
        } else {
            ValueType::NONE
        }
    }

    /// Returns a value's type if it has one type argument. For a type of the repository, returns the nearest type with
    /// one type argument that it extends, such as `List<Order>` for `class OrderList : List<Order>`.
    fn to_list_type(&self, value_type: ValueType) -> ValueType {
        let possible_types = if value_type.argument_count == 1 || value_type.base_type.to_project().is_none() {
            vec![value_type]
        } else {
            let project_types = &self.link_index().project_types;
            project_types.list_outside_ancestors(value_type)
        };

        // take the nearest one that has a single type argument
        let list_type = possible_types
            .into_iter()
            .find(|listed_type| listed_type.argument_count == 1);
        list_type.map_or(ValueType::NONE, |list_type| ValueType {
            is_type_name: false,
            ..list_type
        })
    }

    /// Returns what a member of a task returns: what the task yields, or nothing that the read knows.
    pub(super) fn find_task_result(&self, task_type: ValueType, member_name: FactId) -> ValueType {
        let value_type_lists = &self.link_index().linked_rules.value_type_lists;
        if value_type_lists.task_result_members.contains(&member_name) {
            task_type.to_awaited()
        } else {
            ValueType::NONE
        }
    }

    /// Returns the type that a member of a value has. The table of a package says it exactly, and a rule file says what
    /// is known about the packages that have no table.
    pub(super) fn find_member_type(&self, value_type: ValueType, member_name: FactId) -> Option<ValueType> {
        self.find_package_member(value_type, member_name, ValueType::NONE)
            .or_else(|| self.find_listed_member_type(value_type, member_name))
    }

    /// Returns the type that the rule file lists for a member of a value's type or of a type that it extends.
    fn find_listed_member_type(&self, value_type: ValueType, member_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let outside_ancestors = link_index.project_types.list_outside_ancestors(value_type);

        // take the member of the nearest type that has it
        outside_ancestors.into_iter().find_map(|ancestor_type| {
            let ancestor_name = ancestor_type.base_type.to_outside()?;
            let member_type = value_type_lists.find_member_type(ancestor_name, member_name)?;
            Some(member_type.to_value_type(ancestor_type))
        })
    }
}
