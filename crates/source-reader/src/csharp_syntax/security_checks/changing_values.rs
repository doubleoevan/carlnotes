//! Says whether a value of a C# file can change for a Security check. A literal, a constant, a number, a key and a
//! setting cannot, and neither can a value that a listed call makes safe. Any other value can change if a part of it
//! can.

use super::value_origins::{OriginCall, ValueOrigin};
use super::value_search::{SearchKind, SearchStep};
use super::{CheckSearch, SecurityReader};
use crate::csharp_syntax::listed_operations::has_whole_word;
use crate::csharp_syntax::security_lists::SecurityCheckLists;
use crate::typed_languages::facts::{Expression, FactId};
use crate::typed_languages::value_types::{TypeRef, ValueType};

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Says whether some part of a value can change and no call makes it safe for the check.
    pub(super) fn can_change(&mut self, checked_value: FactId, security_check: &'link SecurityCheckLists) -> bool {
        self.has_changing_part(
            checked_value,
            CheckSearch {
                security_check,
                is_decoded: false,
            },
        )
    }

    /// Searches a value for a part that can change.
    fn has_changing_part(&mut self, checked_value: FactId, check_search: CheckSearch<'link>) -> bool {
        let CheckSearch {
            security_check,
            is_decoded,
        } = check_search;
        let search_kind = SearchKind::Changing {
            check_index: security_check.check_index,
            is_decoded,
        };
        self.search_parts(checked_value, search_kind, |security_reader, value_part| {
            if security_reader.is_fixed(value_part, check_search) {
                SearchStep::PassOver
            } else if security_reader.is_changing_value(value_part, security_check) {
                SearchStep::Found
            } else if !is_decoded && security_reader.is_decoding_call(value_part) {
                // read the call once more as if nothing inside it was escaped
                let decoded_search = CheckSearch {
                    is_decoded: true,
                    ..check_search
                };
                if security_reader.has_changing_part(value_part, decoded_search) {
                    SearchStep::Found
                } else {
                    SearchStep::PassOver
                }
            } else if security_reader.is_decided_by_arguments(value_part, security_check) {
                // only the arguments decide whether the result of this call can change
                SearchStep::GoIntoArguments
            } else {
                SearchStep::GoInside
            }
        })
    }

    /// Says whether a value is a call that takes back what an escape inside it did, as `HtmlDecode` does.
    fn is_decoding_call(&self, checked_value: FactId) -> bool {
        let decoding_words = &self.security_lists.passed_values.decoding_words;
        let name_table = &self.file_typing.link_index().name_table;
        match self.find_value_origin(checked_value) {
            ValueOrigin::Call(origin_call) => has_whole_word(name_table.text(origin_call.name), decoding_words),
            _ => false,
        }
    }

    /// Says whether only the arguments decide if a value can change, and not the value that a call is on.
    fn is_decided_by_arguments(&mut self, checked_value: FactId, security_check: &SecurityCheckLists) -> bool {
        let receiver_value = match self.find_value_origin(checked_value) {
            ValueOrigin::Member { receiver_value, .. } => receiver_value,
            ValueOrigin::Call(origin_call) if self.returns_query_text(origin_call, security_check) => return true,
            ValueOrigin::Call(origin_call) => origin_call.receiver,
            _ => return false,
        };

        // a text that a service holds is the app's own, such as the folder of its files
        let value_type = self.type_of(checked_value);
        security_check.should_trust_services && self.is_text_type(value_type) && self.is_own_service(receiver_value)
    }

    /// Says whether a call gets the text of a query and returns that text. A call that adds the text to the one before
    /// it returns both.
    fn returns_query_text(&mut self, origin_call: OriginCall, security_check: &SecurityCheckLists) -> bool {
        let passed_values = &self.security_lists.passed_values;
        let is_text_part = passed_values.fill_operations.contains(&origin_call.name)
            || passed_values.text_operations.contains(&origin_call.name);

        // only a check of queries knows such a text
        let is_query_check = !security_check.query_text_words.is_empty();
        let mut argument_values = origin_call.arguments.iter();
        is_query_check && !is_text_part && argument_values.any(|argument_value| self.is_query_text(*argument_value))
    }

    /// Says whether a value can change by itself, whatever it is made of: a parameter, what a visitor sent, what comes
    /// from other code or from outside the app, and an object of a type that no list names.
    fn is_changing_value(&mut self, checked_value: FactId, security_check: &SecurityCheckLists) -> bool {
        let value_type = self.type_of(checked_value);
        if self.has_request_type(value_type) || self.is_loaded_value(checked_value, value_type) {
            return true;
        }

        // ask the member or the call that the value comes from
        let changing_operations = &security_check.changing_operations;
        let visitor_members = &self.security_lists.request_data.visitor_members;
        match self.find_value_origin(checked_value) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => {
                (self.is_own_instance(receiver_value) && !self.has_later_values(checked_value))
                    || self.is_listed_member(receiver_value, member_name, changing_operations)
                    || self.is_listed_member(receiver_value, member_name, visitor_members)
            }

            // a listed call reads from outside the app, or gets what a visitor sent
            ValueOrigin::Call(origin_call) => {
                self.file_typing.is_operation(checked_value, changing_operations)
                    || self.is_request_call(checked_value, origin_call.name)
            }
            ValueOrigin::Construction(_) => !self.is_passing_type(value_type),

            // a static call such as `Files.TryRead(name, out var text)` writes an unknown value into its `out` name.
            // the facts hold the value as an element of the type's name
            ValueOrigin::Other(Expression::Element(list_value)) => self.is_type_name(list_value),
            ValueOrigin::Other(other_expression) => {
                matches!(other_expression, Expression::Unknown | Expression::Value(_))
            }
        }
    }

    /// Says whether a part of a value comes from a database or is an object that the app loads.
    pub(super) fn has_loaded_value(&mut self, checked_value: FactId) -> bool {
        self.search_parts(checked_value, SearchKind::Loaded, |security_reader, value_part| {
            // any part of a joined text counts
            let value_type = security_reader.type_of(value_part);
            if security_reader.is_loaded_value(value_part, value_type) {
                SearchStep::Found
            } else {
                SearchStep::GoInside
            }
        })
    }

    /// Says whether a value of a type comes from a database or is an object that the app loads.
    fn is_loaded_value(&mut self, checked_value: FactId, value_type: ValueType) -> bool {
        let loaded_types = &self.security_lists.loaded_types;
        self.file_typing.has_listed_type(value_type, loaded_types)
            || match self.find_value_origin(checked_value) {
                ValueOrigin::Call(origin_call) => self.is_object_load(value_type, origin_call),
                _ => false,
            }
    }

    /// Says whether a call loads an object of the app, as `posts.Find(id)` does. What the object holds stands in no
    /// code. A call loads none if it returns the kind of object that it is on, if it only names the type of a service,
    /// as `services.Get<IClock>()` does, or if it makes the object of literals, as `Icons.Make("home")` does.
    fn is_object_load(&mut self, value_type: ValueType, origin_call: OriginCall<'_>) -> bool {
        let is_own_type = |type_ref: TypeRef| type_ref.to_project().is_some();
        let is_own_list = value_type.argument_count == 1
            && is_own_type(value_type.argument_type)
            && self.is_platform_type(value_type.base_type);
        if value_type.is_type_name || !(is_own_list || is_own_type(value_type.base_type)) {
            return false;
        }

        // leave out a call that only names the type of a service, and a call that makes its object of literals
        let OriginCall {
            receiver: receiver_value,
            arguments: argument_values,
            ..
        } = origin_call;
        if argument_values.is_empty() {
            // a type argument names the type that the call makes
            if origin_call.has_type_argument && value_type.argument_count == 0 {
                return false;
            }
        } else if argument_values
            .iter()
            .all(|argument_value| self.is_literal(*argument_value))
            && self.is_type_name(receiver_value)
        {
            // a call such as `Icons.Make("home")` makes the same object each time
            return false;
        }

        // a value that the call changes keeps its type
        self.type_of(receiver_value).base_type != value_type.base_type
    }

    /// Says whether an object of a type is made of the arguments of its constructor: an object of the repository, a
    /// list or a text builder of .NET, and an object of a listed type.
    fn is_passing_type(&self, value_type: ValueType) -> bool {
        let passing_types = &self.security_lists.passed_values.passing_types;
        value_type.base_type.to_outside().is_none()
            || self.is_platform_type(value_type.base_type)
            || self.file_typing.has_listed_type(value_type, passing_types)
    }
}
