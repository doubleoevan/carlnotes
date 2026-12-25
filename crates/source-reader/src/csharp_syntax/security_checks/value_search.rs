//! Searches the parts that a value of a C# file is made of: what the code joins, what it puts into a list or an object,
//! and what a call gets.

use std::collections::HashSet;

use super::SecurityReader;
use super::value_origins::{OriginCall, ValueOrigin};
use crate::typed_languages::facts::{Expression, FactId, NO_FACT};

/// Limits the values that a search through the parts of one value visits.
pub(super) const MAXIMUM_CHECKED_VALUES: usize = 256;

/// Limits the looks at a value that all checks of one file take. A look costs about a microsecond.
const MAXIMUM_FILE_VALUES: usize = 100_000;

/// Names what a search through the parts of a value looks for. A search for one check holds the index of the check.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub(super) enum SearchKind {
    /// Looks for a part that can change and that no call makes safe for the check.
    Changing {
        /// Holds the index of the check.
        check_index: usize,
        /// Says whether a call around the value takes back what an escape did.
        is_decoded: bool,
    },
    /// Looks for a member that no operation makes safe.
    UnsafeMember(usize),
    /// Looks for data that a visitor sent.
    Request,
    /// Looks for data of a database and for an object that the app loads.
    Loaded,
}

/// Says what a search does at one part of a value.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum SearchStep {
    /// Ends the search, because it found what it looks for.
    Found,
    /// Goes on with the other parts.
    PassOver,
    /// Goes on with what the part is made of.
    GoInside,
    /// Goes on with the arguments of the part alone. A part that is no call has none.
    GoIntoArguments,
}

/// Holds a value with the members that the code reads from it, as `Buyer` and then `Name` from `order` in
/// `order.Buyer.Name`. What the code gives any other member says nothing about the text that it reads.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
struct SearchedValue {
    /// Marks the value.
    value: FactId,
    /// Marks the first two read members. A value that the code uses as a whole has none.
    read_members: [FactId; 2],
}

impl SearchedValue {
    /// Holds a value that the code uses as a whole.
    fn of_whole_value(searched_id: FactId) -> Self {
        Self {
            value: searched_id,
            read_members: [NO_FACT; 2],
        }
    }

    /// Holds another value that the code reads the same members from.
    fn with_other_value(self, searched_id: FactId) -> Self {
        Self {
            value: searched_id,
            ..self
        }
    }

    /// Holds the value before a member's name.
    fn before_member(self, receiver_value: FactId, member_name: FactId) -> Self {
        Self {
            value: receiver_value,
            read_members: [member_name, self.read_members[0]],
        }
    }

    /// Holds what the first read member got.
    fn after_member(self, member_value: FactId) -> Self {
        Self {
            value: member_value,
            read_members: [self.read_members[1], NO_FACT],
        }
    }
}

impl SecurityReader<'_, '_, '_> {
    /// Counts one look at a value and says whether the checks of the file can still take it.
    pub(super) fn can_check_another_value(&mut self) -> bool {
        self.checked_value_count += 1;
        self.checked_value_count <= MAXIMUM_FILE_VALUES
    }

    /// Searches a value and the parts that it is made of. `check_part` says what to do at each part. A value with too
    /// many parts holds nothing that the search looks for, and neither does a value of a file whose checks reached
    /// their limit.
    pub(super) fn search_parts(
        &mut self,
        searched_id: FactId,
        search_kind: SearchKind,
        mut check_part: impl FnMut(&mut Self, FactId) -> SearchStep,
    ) -> bool {
        let mut waiting_values = vec![SearchedValue::of_whole_value(searched_id)];
        let mut checked_values = HashSet::new();
        while let Some(waiting_value) = waiting_values.pop() {
            // look at each part once. a part that comes back counts too, because it takes time as well
            if !self.can_check_another_value() {
                return false;
            }
            if !checked_values.insert(waiting_value) {
                continue;
            }

            // a value with too many parts holds nothing that the search looks for
            if checked_values.len() > MAXIMUM_CHECKED_VALUES {
                return false;
            }

            // read what a value is once for each kind of search
            let step_key = (search_kind, waiting_value.value);
            let known_search_step = self.known_search_steps.get(&step_key).copied();
            let search_step = known_search_step.unwrap_or_else(|| check_part(self, waiting_value.value));
            if known_search_step.is_none() {
                self.known_search_steps.insert(step_key, search_step);
            }

            // go on with what the part is made of
            match search_step {
                SearchStep::Found => return true,
                SearchStep::PassOver => {}
                SearchStep::GoInside => self.add_value_parts(waiting_value, &mut waiting_values),
                SearchStep::GoIntoArguments => {
                    // the value before the call does not count
                    if let ValueOrigin::Call(origin_call) = self.find_value_origin(waiting_value.value) {
                        self.add_arguments(origin_call, &mut waiting_values);
                    }
                }
            }
        }
        false
    }

    /// Adds the parts that a value is made of.
    fn add_value_parts(&mut self, searched_value: SearchedValue, waiting_values: &mut Vec<SearchedValue>) {
        self.add_later_values(searched_value, waiting_values);
        match self.find_value_origin(searched_value.value) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => {
                // an address that a builder makes holds a part of each member of the builder. a member of the class
                // itself has only the values that the code gives it
                let address_builders = &self.security_lists.passed_values.address_builders;
                if self.is_listed_member(receiver_value, member_name, address_builders) {
                    waiting_values.push(SearchedValue::of_whole_value(receiver_value));
                } else if !self.is_own_instance(receiver_value) {
                    waiting_values.push(searched_value.before_member(receiver_value, member_name));
                }
            }

            // an object is made of the arguments of its constructor
            ValueOrigin::Construction(argument_values) => {
                waiting_values.extend(argument_values.iter().copied().map(SearchedValue::of_whole_value));
            }

            // a call on a list returns what its lambda returns. a call that joins its arguments returns those alone.
            // any other call can return a part of what it gets or of the value that it is on
            ValueOrigin::Call(origin_call) => {
                if self.is_mapping_call(origin_call) {
                    let mapped_value = self.find_mapped_value(origin_call);
                    waiting_values.push(searched_value.with_other_value(mapped_value));
                    return;
                }

                // go on with the arguments and with the value before the call
                self.add_arguments(origin_call, waiting_values);
                if !self.is_joining_call(searched_value.value) && !self.is_static_call(origin_call) {
                    waiting_values.push(searched_value.with_other_value(origin_call.receiver));
                }
            }
            ValueOrigin::Other(
                Expression::Joined {
                    left_value: first_value,
                    right_value: second_value,
                }
                | Expression::Choice {
                    first_value,
                    second_value,
                },
            ) => waiting_values
                .extend([first_value, second_value].map(|value_part| searched_value.with_other_value(value_part))),
            ValueOrigin::Other(
                Expression::Typed {
                    origin_id: inner_value, ..
                }
                | Expression::Element(inner_value)
                | Expression::Awaited(inner_value),
            ) => waiting_values.push(searched_value.with_other_value(inner_value)),
            ValueOrigin::Other(_) => {}
        }
    }

    /// Adds what the code gives a value after its start: its items, and what the code gives the member that it reads.
    /// The whole value holds what the code gives any of its members.
    fn add_later_values(&self, searched_value: SearchedValue, waiting_values: &mut Vec<SearchedValue>) {
        let SearchedValue {
            value: searched_id,
            read_members,
        } = searched_value;
        let own_values = self.list_later_values(searched_id).iter().take(MAXIMUM_CHECKED_VALUES);
        waiting_values.extend(own_values.map(|own_value| searched_value.with_other_value(*own_value)));
        let member_values = match read_members[0] {
            NO_FACT => self.list_object_values(searched_id),
            read_member => self.list_member_values(searched_id, read_member),
        };
        let member_values = member_values.iter().take(MAXIMUM_CHECKED_VALUES);
        waiting_values.extend(member_values.map(|member_value| searched_value.after_member(*member_value)));
    }

    /// Adds the arguments of a call. A service of the app brings no text with it, and neither does the argument that
    /// picks an element of a list.
    fn add_arguments(&mut self, origin_call: OriginCall<'_>, waiting_values: &mut Vec<SearchedValue>) {
        let lookup_operations = &self.security_lists.passed_values.lookup_operations;
        let lookup_argument_count = usize::from(lookup_operations.contains(&origin_call.name));

        // add every other argument
        for argument_value in origin_call.arguments.iter().skip(lookup_argument_count) {
            if !self.is_own_service(*argument_value) {
                waiting_values.push(SearchedValue::of_whole_value(*argument_value));
            }
        }
    }

    /// Says whether a call on a list returns what its first argument returns for each element.
    fn is_mapping_call(&self, origin_call: OriginCall<'_>) -> bool {
        let map_operations = &self.security_lists.passed_values.map_operations;
        map_operations.contains(&origin_call.name) && !origin_call.arguments.is_empty()
    }

    /// Returns the value that a call on a list returns for each element: what its lambda returns, or a part of the
    /// element for a function that it gets by its name. `Enumerable.Select` gets the list as its first argument.
    fn find_mapped_value(&mut self, origin_call: OriginCall<'_>) -> FactId {
        let is_first_argument = origin_call.has_leading_lambda || self.is_type_name(origin_call.receiver);
        let first_argument = origin_call.arguments.first().copied();
        first_argument
            .filter(|_| is_first_argument)
            .unwrap_or(origin_call.receiver)
    }

    /// Finds the function that a call on a list gets by its name, as `names.Select(Encode)` does. Returns the value
    /// before the name and the name.
    pub(super) fn find_mapping_function(&self, origin_call: OriginCall<'_>) -> Option<(FactId, FactId)> {
        if origin_call.has_leading_lambda || !self.is_mapping_call(origin_call) {
            return None;
        }
        match self.find_value_origin(*origin_call.arguments.first()?) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => Some((receiver_value, member_name)),
            _ => None,
        }
    }
}
