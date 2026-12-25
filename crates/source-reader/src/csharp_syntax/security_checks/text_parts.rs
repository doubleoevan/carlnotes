//! Reads the parts of a path and of a web address in their order, to say whether the part that decides where it leads
//! can change.

use std::collections::HashSet;

use super::SecurityReader;
use super::value_origins::{OriginCall, ValueOrigin};
use super::value_search::MAXIMUM_CHECKED_VALUES;
use crate::csharp_syntax::security_lists::SecurityCheckLists;
use crate::typed_languages::facts::{Expression, FactId, TextKind, to_operation_index};

/// Holds a part of a path or of an address.
#[derive(Clone, Copy, Debug)]
struct TextPart {
    /// Marks the part's value.
    value: FactId,
    /// Says whether a slash stands before the part.
    has_slash_before: bool,
}

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Says whether a path can lead to a file that the code did not mean. A fixed file in a folder that can change does
    /// not, unless a visitor sent the folder.
    pub(super) fn can_change_path(&mut self, checked_value: FactId, security_check: &'link SecurityCheckLists) -> bool {
        let chosen_values = self.list_choices(checked_value);
        chosen_values.into_iter().any(|chosen_value| {
            // find out which parts of the path can change
            let text_parts = self.list_text_parts(chosen_value);
            let changing_parts: Vec<bool> = text_parts
                .iter()
                .map(|text_part| self.can_change(text_part.value, security_check))
                .collect();
            if !changing_parts.contains(&true) {
                return false;
            }

            // only the folder before the first slash can change
            let is_later_fixed = !changing_parts.get(1..).unwrap_or_default().contains(&true);
            !(is_later_fixed && self.has_leading_folder(&text_parts))
        })
    }

    /// Says whether a path starts with a folder that no visitor sent and goes on after a slash. The folder of a member
    /// needs no slash, because its value can end with one.
    fn has_leading_folder(&mut self, text_parts: &[TextPart]) -> bool {
        let Some((first_part, later_parts)) = text_parts.split_first() else {
            return false;
        };

        // a slash after the first part shows that it is a folder
        let is_member = matches!(self.find_value_origin(first_part.value), ValueOrigin::Member { .. });
        let has_slash = later_parts
            .iter()
            .any(|text_part| text_part.has_slash_before || self.is_text_with_slash(text_part.value));
        !later_parts.is_empty() && (is_member || has_slash) && !self.has_request_value(first_part.value)
    }

    /// Says whether the host of a web address can change. An address inside another one can name a host too.
    pub(super) fn can_change_host(&mut self, checked_value: FactId, security_check: &'link SecurityCheckLists) -> bool {
        let mut waiting_values = vec![checked_value];
        let mut checked_values = HashSet::new();
        while let Some(waiting_value) = waiting_values.pop() {
            // look at each value once
            if !checked_values.insert(waiting_value) {
                continue;
            }
            if checked_values.len() > MAXIMUM_CHECKED_VALUES {
                return false;
            }

            // go on with what decides the host of an object. any other value is a text
            for chosen_value in self.list_choices(waiting_value) {
                if let Some(host_values) = self.list_host_values(self.to_start_value(chosen_value)) {
                    waiting_values.extend(host_values.into_iter().rev());
                } else if self.has_changing_host(chosen_value, security_check) {
                    return true;
                }
            }
        }

        // no value that the host can come from can change
        false
    }

    /// Lists the values that the host of an address can come from: the texts that an object of an address is made of,
    /// what the code gives its host later, and the value that a call or a member returns with the same host. Lists
    /// nothing for a text.
    fn list_host_values(&mut self, address_value: FactId) -> Option<Vec<FactId>> {
        let passed_values = &self.security_lists.passed_values;
        match self.find_value_origin(address_value) {
            ValueOrigin::Construction(address_parts) => {
                // the code can name another host after it makes the object
                let mut host_values = address_parts.to_vec();
                for host_member in &passed_values.host_members {
                    host_values.extend(self.list_member_values(address_value, *host_member));
                }
                Some(host_values)
            }

            // a listed member or call returns the same address in another form
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => self
                .is_listed_member(receiver_value, member_name, &passed_values.address_builders)
                .then(|| vec![receiver_value]),
            ValueOrigin::Call(origin_call) => self
                .has_same_address(address_value, origin_call)
                .then(|| vec![origin_call.receiver]),
            ValueOrigin::Other(_) => None,
        }
    }

    /// Says whether the part of an address that names its host can change: the code after `https://`, or the first part
    /// of an address that starts with no fixed text.
    fn has_changing_host(&mut self, checked_value: FactId, security_check: &'link SecurityCheckLists) -> bool {
        let text_parts = self.list_text_parts(checked_value);
        let Some(first_part) = text_parts.first() else {
            return false;
        };

        // a fixed text names the host or goes on from a fixed one, unless it ends before the host
        let first_expression = self.file_typing.file_facts().expression(first_part.value);
        if first_expression == Expression::KnownText(TextKind::HostStart) {
            let host_part = text_parts.get(1);
            return host_part.is_some_and(|host_part| self.can_change(host_part.value, security_check));
        }

        // a member with more text after it is the app's own address, unless the app loads it
        self.can_change(first_part.value, security_check)
            && (!self.has_leading_folder(&text_parts) || self.has_loaded_value(first_part.value))
    }

    /// Lists the values that a value is one of.
    fn list_choices(&mut self, checked_value: FactId) -> Vec<FactId> {
        let mut chosen_values = Vec::new();
        let mut waiting_values = vec![checked_value];
        for _ in 0..MAXIMUM_CHECKED_VALUES {
            let Some(waiting_value) = waiting_values.pop().filter(|_| self.can_check_another_value()) else {
                break;
            };

            // go into both sides of a choice
            match self
                .file_typing
                .file_facts()
                .expression(self.to_start_value(waiting_value))
            {
                Expression::Choice {
                    first_value,
                    second_value,
                } => waiting_values.extend([second_value, first_value]),
                _ => chosen_values.push(waiting_value),
            }
        }
        chosen_values
    }

    /// Lists the parts of a text in their order. A call that joins its arguments gives several parts, and a changed
    /// copy of a text the parts of the text.
    fn list_text_parts(&mut self, checked_value: FactId) -> Vec<TextPart> {
        let mut text_parts: Vec<TextPart> = Vec::new();
        let mut waiting_parts = vec![TextPart {
            value: checked_value,
            has_slash_before: false,
        }];
        for _ in 0..MAXIMUM_CHECKED_VALUES {
            let Some(waiting_part) = waiting_parts.pop().filter(|_| self.can_check_another_value()) else {
                break;
            };

            // go into a part that joins others
            let inner_parts = self.list_joined_parts(waiting_part);
            if !inner_parts.is_empty() {
                waiting_parts.extend(inner_parts.into_iter().rev());
                continue;
            }

            // a text such as `/orders/` puts a slash before the next part
            let is_after_slash = text_parts
                .last()
                .is_some_and(|last_part| self.is_text_with_slash(last_part.value));
            text_parts.push(TextPart {
                has_slash_before: waiting_part.has_slash_before || is_after_slash,
                ..waiting_part
            });
        }
        text_parts
    }

    /// Lists the parts that a part joins, or nothing for one that joins none.
    fn list_joined_parts(&mut self, text_part: TextPart) -> Vec<TextPart> {
        let to_text_parts = |part_values: &[FactId], is_path: bool| -> Vec<TextPart> {
            let part_values = part_values.iter().enumerate();
            part_values
                .map(|(part_index, part_value)| TextPart {
                    value: *part_value,
                    has_slash_before: (part_index == 0 && text_part.has_slash_before) || (part_index > 0 && is_path),
                })
                .collect()
        };
        match self.find_value_origin(text_part.value) {
            ValueOrigin::Other(Expression::Joined {
                left_value,
                right_value,
            }) => to_text_parts(&[left_value, right_value], false),
            ValueOrigin::Other(Expression::Typed { origin_id, .. }) if self.is_joined(origin_id) => {
                to_text_parts(&[origin_id], false)
            }
            ValueOrigin::Call(origin_call) => {
                let passed_values = &self.security_lists.passed_values;
                let call_value = text_part.value;
                let mut is_listed_call =
                    |listed_operations| self.file_typing.is_operation(call_value, listed_operations);

                // a call that joins its arguments can put a slash or another separator between them
                if is_listed_call(&passed_values.path_operations) {
                    return to_text_parts(origin_call.arguments, true);
                }
                if is_listed_call(&passed_values.separator_operations) {
                    return to_text_parts(origin_call.arguments.get(1..).unwrap_or_default(), false);
                }

                // a call can join its arguments with nothing between them
                if is_listed_call(&passed_values.joining_operations) {
                    return to_text_parts(origin_call.arguments, false);
                }

                // the text before a call that changes this text is the only part
                if self.has_same_address(call_value, origin_call) {
                    to_text_parts(&[origin_call.receiver], false)
                } else {
                    Vec::new()
                }
            }
            _ => Vec::new(),
        }
    }

    /// Says whether a value is a web address or a text that can hold one.
    pub(super) fn is_address(&mut self, checked_value: FactId) -> bool {
        let passed_values = &self.security_lists.passed_values;
        let value_type = self.type_of(checked_value);
        let is_changed_address = match self.find_value_origin(checked_value) {
            ValueOrigin::Call(origin_call) => passed_values.address_operations.contains(&origin_call.name),
            _ => false,
        };
        is_changed_address
            || self
                .file_typing
                .has_listed_type(value_type, &passed_values.address_types)
            || self.is_text(checked_value)
    }

    /// Says whether a call returns the text or the address that it is on, or a changed copy with the same host.
    fn has_same_address(&mut self, checked_value: FactId, origin_call: OriginCall<'_>) -> bool {
        self.is_text_change(origin_call.name, origin_call.arguments) || self.has_same_host(checked_value, origin_call)
    }

    /// Says whether a call on a web address returns an address with the same host: a listed call, or a call of the app
    /// whose result has the type of an address.
    fn has_same_host(&mut self, checked_value: FactId, origin_call: OriginCall<'_>) -> bool {
        let passed_values = &self.security_lists.passed_values;
        let value_type = self.type_of(checked_value);
        let address_types = &passed_values.address_types;
        passed_values.address_operations.contains(&origin_call.name)
            || (self.file_typing.has_listed_type(value_type, address_types) && self.is_address(origin_call.receiver))
    }

    /// Says whether a declared name starts as a joined text or as the result of a call. A call can join texts too.
    fn is_joined(&self, checked_value: FactId) -> bool {
        matches!(
            self.find_value_origin(checked_value),
            ValueOrigin::Other(Expression::Joined { .. }) | ValueOrigin::Call(_)
        )
    }

    /// Says whether a call returns a changed copy of the text that it is on, with nothing new that can change.
    fn is_text_change(&self, called_name: FactId, argument_values: &[FactId]) -> bool {
        let file_facts = self.file_typing.file_facts();
        let mut argument_values = argument_values.iter();
        self.security_lists.passed_values.text_operations.contains(&called_name)
            && argument_values.all(|argument_value| file_facts.is_constant(*argument_value))
    }

    /// Says whether a call joins its arguments into one text or returns one of them in another form.
    pub(super) fn is_joining_call(&mut self, checked_value: FactId) -> bool {
        let passed_values = &self.security_lists.passed_values;
        to_operation_index(checked_value).is_some()
            && [
                &passed_values.joining_operations,
                &passed_values.separator_operations,
                &passed_values.path_operations,
            ]
            .into_iter()
            .any(|operation_list| self.file_typing.is_operation(checked_value, operation_list))
    }

    /// Says whether a value is a fixed text with a slash. A web address always has one.
    fn is_text_with_slash(&self, checked_value: FactId) -> bool {
        matches!(
            self.file_typing.file_facts().expression(checked_value),
            Expression::KnownText(TextKind::HostStart | TextKind::Path)
        )
    }
}
