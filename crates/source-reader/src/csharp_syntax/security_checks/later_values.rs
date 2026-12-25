//! Reads what the code gives a value after its start: the items of a list, the texts of a text builder, the values of a
//! member and what a call can write into an object. The order of the code does not count, because another method can
//! run first.

use std::collections::HashMap;

use super::SecurityReader;
use super::value_origins::ValueOrigin;
use crate::typed_languages::facts::{
    ARRAY_TYPE_NAME, Expression, FactId, NO_FACT, OperationFact, OperationKind, UNKNOWN_EXPRESSION, to_result_id,
};

/// Limits the calls and the elements of one chain, such as `sql.Append(first).Append(second)`.
const MAXIMUM_FILL_STEPS: usize = 256;

/// Limits the members on the way from an object to what the code writes to.
const MAXIMUM_MEMBER_NAMES: usize = 3;

/// Names what the code writes to: a value, or a member that the code reaches from it, as `Buyer` and then `Name` in
/// `order.Buyer.Name`.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
struct WriteDestination {
    /// Marks the value.
    start_value: FactId,
    /// Lists the names on the way to the member. The value itself has none.
    member_names: [FactId; MAXIMUM_MEMBER_NAMES],
}

impl WriteDestination {
    /// Returns the destination of a member, or nothing for one that is too far away.
    fn to_member_destination(mut self, member_name: FactId) -> Option<Self> {
        let next_member_name = self
            .member_names
            .iter_mut()
            .find(|member_name| **member_name == NO_FACT)?;
        *next_member_name = member_name;
        Some(self)
    }

    /// Lists the destinations of the objects around a member, the outermost first.
    fn list_outer_destinations(self) -> impl Iterator<Item = Self> {
        let name_count = self
            .member_names
            .iter()
            .take_while(|member_name| **member_name != NO_FACT)
            .count();

        // leave out one member after the other
        (0..name_count).map(move |kept_name_count| {
            let mut outer_destination = self;
            outer_destination.member_names[kept_name_count..].fill(NO_FACT);
            outer_destination
        })
    }
}

/// Holds what the code of one file gives its values later.
#[derive(Debug, Default)]
pub(super) struct LaterValues {
    /// Lists what the code gives each destination.
    values_by_destination: HashMap<WriteDestination, Vec<FactId>>,
    /// Lists what the code gives the members of each destination's object, and the members of those members.
    values_by_object: HashMap<WriteDestination, Vec<FactId>>,
}

impl SecurityReader<'_, '_, '_> {
    /// Reads every write and every call that fills a list or a text, and the functions that the code gives to a route.
    pub(super) fn read_later_values(&mut self) {
        let file_facts = self.file_typing.file_facts();
        let item_name = self.file_typing.link_index().name_table.find(ARRAY_TYPE_NAME);
        let (passed_values, request_data) = (&self.security_lists.passed_values, &self.security_lists.request_data);
        for operation_fact in &file_facts.operations {
            let argument_values = file_facts.list_arguments(operation_fact);
            let write_destination = match operation_fact.kind {
                // `texts[1] = name` fills the list, and any other write gives a member its value
                OperationKind::Write if Some(operation_fact.name) != item_name => self
                    .find_write_destination(operation_fact.receiver)
                    .to_member_destination(operation_fact.name),
                OperationKind::Write => {
                    Some(self.find_write_destination(self.find_filled_value(operation_fact.receiver)))
                }
                OperationKind::Call if passed_values.fill_operations.contains(&operation_fact.name) => {
                    Some(self.find_write_destination(self.find_filled_value(operation_fact.receiver)))
                }
                // a route gives the request to its handlers
                OperationKind::Call | OperationKind::BareCall
                    if request_data.route_operations.contains(&operation_fact.name) =>
                {
                    self.read_route_handlers(argument_values);
                    continue;
                }
                _ => continue,
            };

            // nothing tells one unknown value from another
            let known_destination =
                write_destination.filter(|write_destination| write_destination.start_value != UNKNOWN_EXPRESSION);
            let Some(write_destination) = known_destination else {
                continue;
            };

            // keep the values for each object around the destination
            for outer_destination in write_destination.list_outer_destinations() {
                let object_values = self.later_values.values_by_object.entry(outer_destination);
                object_values.or_default().extend(argument_values);
            }

            // keep the values of the destination itself
            let destination_values = self.later_values.values_by_destination.entry(write_destination);
            destination_values.or_default().extend(argument_values);
        }

        // read the calls once the writes are known
        for (operation_index, operation_fact) in file_facts.operations.iter().enumerate() {
            self.read_filled_objects(operation_index, operation_fact);
        }
    }

    /// Keeps what a call can write into each new object that it gets or that it is on: the other arguments and the
    /// value before the call. The code of the called method can be anywhere, so each of them counts.
    fn read_filled_objects(&mut self, operation_index: usize, operation_fact: &OperationFact) {
        let passed_values = &self.security_lists.passed_values;
        let is_call = matches!(operation_fact.kind, OperationKind::Call | OperationKind::BareCall);
        if !is_call || passed_values.fill_operations.contains(&operation_fact.name) {
            return;
        }

        // find the new objects. a call on a list only reads it, unless the rules list the call
        let mut filled_objects = Vec::new();
        let argument_values = self.file_typing.file_facts().list_arguments(operation_fact);
        for argument_value in argument_values {
            if self.is_new_object(*argument_value) || self.is_new_list(*argument_value) {
                filled_objects.push(*argument_value);
            }
        }

        // a call can write into the object that it is on too
        let receiver_value = (operation_fact.kind == OperationKind::Call).then_some(operation_fact.receiver);
        filled_objects.extend(receiver_value.filter(|receiver_value| self.is_new_object(*receiver_value)));
        if filled_objects.is_empty() {
            return;
        }

        // a call that the framework fills from the request brings the request with it. a service of the app and the
        // name of a type bring no text
        let request_calls = &self.security_lists.request_data.request_calls;
        let called_values = argument_values.iter().copied().chain(receiver_value);
        let mut filling_values: Vec<FactId> = called_values
            .filter(|origin_call| !self.is_own_service(*origin_call) && !self.is_type_name(*origin_call))
            .collect();
        if request_calls.contains(&operation_fact.name) {
            filling_values.push(to_result_id(operation_index));
        }

        // no object fills itself
        for filled_object in filled_objects {
            let other_values = filling_values
                .iter()
                .copied()
                .filter(|filling_value| *filling_value != filled_object);

            // keep them as values that the code gives the object later
            let write_destination = self.find_write_destination(filled_object);
            let destination_values = self.later_values.values_by_destination.entry(write_destination);
            destination_values.or_default().extend(other_values);
        }
    }

    /// Says whether a value is a new object of the repository or a new value of a listed type. Any call can write into
    /// it.
    fn is_new_object(&mut self, checked_value: FactId) -> bool {
        let value_type = self.type_of(checked_value);
        let filled_types = &self.security_lists.passed_values.filled_types;
        matches!(
            self.find_value_origin(self.to_start_value(checked_value)),
            ValueOrigin::Construction(_)
        ) && (value_type.base_type.to_project().is_some() || self.file_typing.has_listed_type(value_type, filled_types))
    }

    /// Says whether a value is a new list or a new map. A call that gets it can write into it.
    fn is_new_list(&mut self, checked_value: FactId) -> bool {
        let start_value = self.to_start_value(checked_value);
        match self.find_value_origin(start_value) {
            ValueOrigin::Construction(_) => {
                let value_type = self.type_of(checked_value);
                value_type.argument_count > 0 && self.is_platform_type(value_type.base_type)
            }

            // a list that starts with its items is no construction
            ValueOrigin::Other(Expression::FixedSizeList | Expression::Joined { .. }) => self.is_list(start_value),
            _ => false,
        }
    }

    /// Finds the list or the text builder that a chain of filling calls starts at. Each of those calls returns it. What
    /// the code adds to an element of a list, as `parts[index].Add(text)` does, belongs to the whole list.
    fn find_filled_value(&self, receiver_value: FactId) -> FactId {
        let fill_operations = &self.security_lists.passed_values.fill_operations;
        let mut current_value = receiver_value;
        for _ in 0..MAXIMUM_FILL_STEPS {
            current_value = match self.find_value_origin(current_value) {
                ValueOrigin::Call(origin_call) if fill_operations.contains(&origin_call.name) => origin_call.receiver,
                ValueOrigin::Other(Expression::Element(whole_list)) => whole_list,
                _ => break,
            };
        }
        current_value
    }

    /// Keeps the name of each function of the type around the code that a route gets.
    fn read_route_handlers(&mut self, argument_values: &[FactId]) {
        for argument_value in argument_values {
            // a name in place of a lambda is a method of the class
            if let ValueOrigin::Member {
                receiver_value: handler_receiver,
                member_name: handler_name,
            } = self.find_value_origin(*argument_value)
                && self.is_own_instance(handler_receiver)
            {
                self.route_handlers.insert(handler_name);
            }
        }
    }

    /// Finds the destination that a value stands for. A name with a written type stands for the value that it starts as.
    fn find_write_destination(&self, searched_value: FactId) -> WriteDestination {
        let mut start_value = self.to_start_value(searched_value);
        let mut member_names = [NO_FACT; MAXIMUM_MEMBER_NAMES];
        for _ in 0..MAXIMUM_MEMBER_NAMES {
            let ValueOrigin::Member {
                receiver_value,
                member_name,
            } = self.find_value_origin(start_value)
            else {
                break;
            };

            // the first name is the one next to the start
            member_names.rotate_right(1);
            member_names[0] = member_name;
            start_value = self.to_start_value(receiver_value);
        }
        WriteDestination {
            start_value,
            member_names,
        }
    }

    /// Lists what the code gives a value after its start.
    pub(super) fn list_later_values(&self, searched_value: FactId) -> &[FactId] {
        let destination_values = self
            .later_values
            .values_by_destination
            .get(&self.find_write_destination(searched_value));
        destination_values.map_or(&[], Vec::as_slice)
    }

    /// Lists what the code gives a member of a value.
    pub(super) fn list_member_values(&self, searched_value: FactId, member_name: FactId) -> &[FactId] {
        let member_destination = self
            .find_write_destination(searched_value)
            .to_member_destination(member_name);
        let member_values = member_destination
            .and_then(|member_destination| self.later_values.values_by_destination.get(&member_destination));
        member_values.map_or(&[], Vec::as_slice)
    }

    /// Lists what the code gives all members of a value. The members of the type around the code belong to no value
    /// that a check reads as a whole.
    pub(super) fn list_object_values(&self, searched_value: FactId) -> &[FactId] {
        if self.is_own_instance(searched_value) {
            return &[];
        }

        // two names can stand for one object
        let object_values = self
            .later_values
            .values_by_object
            .get(&self.find_write_destination(searched_value));
        object_values.map_or(&[], Vec::as_slice)
    }

    /// Says whether the code gives a value something after its start.
    pub(super) fn has_later_values(&self, searched_value: FactId) -> bool {
        searched_value != NO_FACT && !self.list_later_values(searched_value).is_empty()
    }
}
