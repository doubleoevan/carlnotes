//! Says which values of a C# file are fixed for a Security check: a literal, a constant, a number, a key, a setting and
//! what a listed call makes safe.

use super::value_origins::{OriginCall, ValueOrigin};
use super::value_search::{SearchKind, SearchStep};
use super::{CheckSearch, SecurityReader};
use crate::csharp_syntax::listed_operations::has_whole_word;
use crate::csharp_syntax::security_lists::SecurityCheckLists;
use crate::linked_checks::NameSet;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{Expression, FactId, MAXIMUM_EXPRESSIONS, UNKNOWN_EXPRESSION, to_operation_index};
use crate::typed_languages::project_types::{MEMBER_CONSTANT, MEMBER_FIXED_RESULT};
use crate::typed_languages::value_types::{TypeRef, ValueType};

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Says whether a value cannot change, or is safe for the check as a whole.
    pub(super) fn is_fixed(&mut self, checked_value: FactId, check_search: CheckSearch<'link>) -> bool {
        let security_check = check_search.security_check;
        let file_facts = self.file_typing.file_facts();
        if checked_value == UNKNOWN_EXPRESSION {
            // a file past its limit of values says nothing about the rest
            return file_facts.expressions.len() >= MAXIMUM_EXPRESSIONS;
        }
        if file_facts.is_constant(checked_value) {
            return true;
        }

        // the name of a type, a number and a key hold no free text. a value that only another part of a split read
        // declares counts as fixed too
        let value_type = self.type_of(checked_value);
        if value_type.is_type_name || value_type.is_unread() || self.is_number_or_key(checked_value, value_type) {
            return true;
        }

        // so can the check's own types, the app's settings and a name that says it holds a table
        if self.is_of_safe_type(checked_value, value_type, &security_check.safe_types)
            || self.is_trusted(checked_value, value_type)
            || self.is_table_name(checked_value, value_type, security_check)
        {
            return true;
        }

        // ask the member or the call that the value comes from
        match self.find_value_origin(checked_value) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => self.is_fixed_member(checked_value, receiver_value, member_name),
            ValueOrigin::Call(origin_call) => self.is_fixed_call(checked_value, origin_call, check_search),
            ValueOrigin::Construction(_) => self.is_checked_itself(checked_value, security_check),
            ValueOrigin::Other(_) => false,
        }
    }

    /// Says whether a value is a number, a date or a key.
    pub(super) fn is_number_or_key(&mut self, checked_value: FactId, value_type: ValueType) -> bool {
        self.is_of_safe_type(checked_value, value_type, &self.security_lists.known_values.safe_types)
    }

    /// Says whether a value is of a safe type, or is what a call on the name of one returns, as `int.Parse(text)` is.
    /// So is each value of `texts.Select(int.Parse)`.
    fn is_of_safe_type(&mut self, checked_value: FactId, value_type: ValueType, safe_types: &NameSet) -> bool {
        if self.is_safe_type(value_type, safe_types) {
            return true;
        }
        let ValueOrigin::Call(origin_call) = self.find_value_origin(checked_value) else {
            return false;
        };

        // a call such as `ids.Select(int.Parse)` maps each element with the function
        let mapping_function = self.find_mapping_function(origin_call);
        let calling_value = mapping_function.map_or(origin_call.receiver, |(mapping_receiver, _)| mapping_receiver);
        if !self.is_type_name(calling_value) {
            return false;
        }

        // no rule lists a member of `Guid`, so only its name says what it is
        let calling_type = self.type_of(calling_value);
        let named_type = match self.find_value_origin(calling_value) {
            ValueOrigin::Member { member_name, .. } if calling_type.is_none() => {
                ValueType::of(TypeRef::outside(member_name))
            }
            _ => calling_type,
        };
        self.is_safe_type(named_type, safe_types)
    }

    /// Says whether a type is a safe one. A list of values of a safe type is safe too, unless they make a text
    /// together.
    fn is_safe_type(&self, value_type: ValueType, safe_types: &NameSet) -> bool {
        let text_element_types = &self.security_lists.known_values.text_element_types;
        let is_list_of_safe_values = value_type.argument_count == 1
            && self.is_platform_type(value_type.base_type)
            && self.is_listed_type(value_type.argument_type, safe_types)
            && !self.is_listed_type(value_type.argument_type, text_element_types);
        is_list_of_safe_values || self.is_listed_type(value_type.base_type, safe_types)
    }

    /// Says whether a type is a listed one. The code can write a type of .NET with its namespace, as `System.Guid`.
    fn is_listed_type(&self, type_ref: TypeRef, listed_types: &NameSet) -> bool {
        let link_index = self.file_typing.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let type_names = self.file_typing.list_outside_names(ValueType::of(type_ref));

        // the rules write a type with its namespace or with its name alone
        type_names.into_iter().any(|type_name| {
            let platform_type = value_type_lists.to_platform_type(&link_index.name_table, type_name);
            listed_types.contains(&type_name)
                || platform_type.is_some_and(|platform_type| listed_types.contains(&platform_type))
        })
    }

    /// Says whether a value holds settings or says something about the server. The name of its type can say so for a
    /// value that the app keeps. Any other object with such a name can come from a request or from a database.
    fn is_trusted(&mut self, checked_value: FactId, value_type: ValueType) -> bool {
        // the rules list the settings of the known frameworks
        let known_values = &self.security_lists.known_values;
        if self.has_trusted_type(value_type) {
            return true;
        }

        // any other class of settings is known by its name
        has_whole_word(self.to_own_type_name(value_type), &known_values.trusted_type_words)
            && self.is_kept_by_app(checked_value, value_type)
            && !self.has_request_value(checked_value)
    }

    /// Says whether the rules list a type for the settings of a framework or for what says something about the server.
    fn has_trusted_type(&self, value_type: ValueType) -> bool {
        let trusted_types = &self.security_lists.known_values.trusted_types;
        self.file_typing.has_listed_type(value_type, trusted_types)
    }

    /// Says whether the app keeps a value: in a member of the class around the code, in a static member, as an argument
    /// of the constructor or as a service that a call names by its type. A new object of a package counts too.
    fn is_kept_by_app(&mut self, checked_value: FactId, value_type: ValueType) -> bool {
        let start_value = self.to_start_value(checked_value);
        match self.find_value_origin(start_value) {
            ValueOrigin::Member { receiver_value, .. } => {
                self.is_own_instance(receiver_value) || self.is_type_name(receiver_value)
            }
            ValueOrigin::Call(origin_call) => origin_call.has_type_argument && origin_call.arguments.is_empty(),
            ValueOrigin::Construction(_) => value_type.base_type.to_project().is_none(),
            ValueOrigin::Other(Expression::Value(_)) => self.is_constructor_parameter(start_value),
            ValueOrigin::Other(_) => false,
        }
    }

    /// Says whether a name says that a value is the name of a table or a part of one, as `tableName` does. The word
    /// alone says nothing about a local name, because a list of rows can be a `table` too.
    fn is_table_name(
        &mut self,
        checked_value: FactId,
        value_type: ValueType,
        security_check: &SecurityCheckLists,
    ) -> bool {
        let safe_words = &security_check.safe_name_words;
        if safe_words.is_empty() || !self.can_be_text(value_type) {
            return false;
        }

        // the name of a member or of a call can name a table
        let name_table = &self.file_typing.link_index().name_table;
        let has_safe_member_name = match self.find_value_origin(checked_value) {
            ValueOrigin::Member {
                member_name: value_name,
                ..
            }
            | ValueOrigin::Call(OriginCall { name: value_name, .. }) => {
                has_word_with_start(name_table.text(value_name), safe_words)
            }
            _ => false,
        };

        // so can the name of a variable, with a word before or after it
        let has_safe_name = has_safe_member_name
            || self.list_names(checked_value).iter().any(|named_value| {
                let name_text = name_table.text(named_value.name);
                // the whole name of the variable has to say more than the word
                let is_word_alone = safe_words
                    .iter()
                    .any(|safe_word| safe_word.eq_ignore_ascii_case(name_text));
                !is_word_alone && has_word_with_start(name_text, safe_words)
            });
        has_safe_name && !self.has_request_value(checked_value)
    }

    /// Says whether a value of a type can be a text or a list of texts.
    fn can_be_text(&self, value_type: ValueType) -> bool {
        let is_text_or_unknown = |type_ref: TypeRef| {
            let text_type = ValueType::of(type_ref);
            type_ref.is_none() || self.is_text_type(text_type)
        };
        is_text_or_unknown(value_type.base_type)
            || (value_type.argument_count == 1 && is_text_or_unknown(value_type.argument_type))
    }

    /// Says whether a member holds a constant, a number, the key of a row or a part of the app's own state.
    fn is_fixed_member(&mut self, checked_value: FactId, receiver_value: FactId, member_name: FactId) -> bool {
        let known_values = &self.security_lists.known_values;
        if known_values.safe_members.contains(&member_name) {
            return true;
        }
        if known_values.key_members.contains(&member_name) && !self.has_request_value(checked_value) {
            return true;
        }

        // a static member holds a value of the app, unless it holds the request at hand or something about its visitor
        let value_type = self.type_of(checked_value);
        let visitor_members = &self.security_lists.request_data.visitor_members;
        if self.is_type_name(receiver_value) && !self.has_request_type(value_type) {
            return !self.is_listed_member(receiver_value, member_name, visitor_members);
        }
        let found_member = self.file_typing.find_origin_member(checked_value);
        found_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_CONSTANT != 0)
    }

    /// Says whether a call returns a value that cannot change or that is safe for the check.
    fn is_fixed_call(
        &mut self,
        checked_value: FactId,
        origin_call: OriginCall<'link>,
        check_search: CheckSearch<'link>,
    ) -> bool {
        let CheckSearch {
            security_check,
            is_decoded,
        } = check_search;

        // look at the called name first
        let known_values = &self.security_lists.known_values;
        let is_listed_call = known_values.safe_calls.contains(&origin_call.name)
            || self
                .file_typing
                .is_operation(checked_value, &known_values.safe_operations);

        // then look at what the call does. an escape counts only if nothing decodes the text after it
        if is_listed_call
            || self.has_fixed_result(checked_value, origin_call)
            || self.is_checked_itself(checked_value, security_check)
            || (!is_decoded && self.is_escaped(checked_value, origin_call, security_check))
        {
            return true;
        }

        // a value of the settings is fixed, no matter what its key is. a call that joins its arguments passes them on
        let receiver_type = self.type_of(origin_call.receiver);
        !self.is_joining_call(checked_value) && self.has_trusted_type(receiver_type)
    }

    /// Says whether a call makes what it returns safe for the check.
    fn is_escaped(
        &mut self,
        checked_value: FactId,
        origin_call: OriginCall<'link>,
        security_check: &'link SecurityCheckLists,
    ) -> bool {
        // a name such as `EscapeText` says so, unless the call escapes for something else. a function that a list call
        // gets by its name escapes each element
        let name_table = &self.file_typing.link_index().name_table;
        let is_safe_name =
            |called_name: FactId| has_whole_word(name_table.text(called_name), &security_check.safe_call_words);

        // the function that maps each element decides
        if let Some((receiver_value, called_name)) = self.find_mapping_function(origin_call) {
            return (is_safe_name(called_name)
                && !self.is_listed_member(receiver_value, called_name, &security_check.other_escapes))
                || self.is_listed_member(receiver_value, called_name, &security_check.safe_operations);
        }

        // the name of the call decides next, unless the call escapes for another kind of text or nothing at all
        if is_safe_name(origin_call.name)
            && !self
                .file_typing
                .is_operation(checked_value, &security_check.other_escapes)
            && !self.has_unsafe_member(origin_call.receiver, security_check)
        {
            return true;
        }

        // a call such as `name.Split(Path.GetInvalidFileNameChars())` takes the listed signs out
        let mut given_values = origin_call.arguments.iter().chain([&origin_call.receiver]);
        if given_values.any(|given_value| {
            self.file_typing
                .is_operation(*given_value, &security_check.removed_signs)
        }) {
            return true;
        }

        // no operation makes a listed member safe, such as the name that a visitor gives a file
        let mut argument_values = origin_call.arguments.iter();
        self.file_typing
            .is_operation(checked_value, &security_check.safe_operations)
            && !argument_values.any(|argument_value| self.has_unsafe_member(*argument_value, security_check))
    }

    /// Says whether a call runs a function of the read whose code returns nothing but fixed values.
    fn has_fixed_result(&mut self, checked_value: FactId, origin_call: OriginCall<'_>) -> bool {
        let Some(operation_index) = to_operation_index(checked_value) else {
            return false;
        };

        // the declaration of a method says it
        if let Some(found_member) = self.file_typing.resolve_operation(operation_index).found_member {
            return found_member.type_member.flags & MEMBER_FIXED_RESULT != 0;
        }

        // so does the declaration of a function inside a method
        let local_functions = &self.file_typing.file_scope.visible_names.local_functions;
        let function_index = local_functions.get(&origin_call.name).filter(|_| origin_call.is_bare);
        let local_function =
            function_index.and_then(|function_index| self.file_typing.file_facts().functions.get(*function_index));
        local_function.is_some_and(|local_function| local_function.has_fixed_result)
    }

    /// Says whether a value is an operation whose arguments the check reads where the operation stands.
    fn is_checked_itself(&mut self, checked_value: FactId, security_check: &SecurityCheckLists) -> bool {
        let used_operation = to_operation_index(checked_value)
            .and_then(|operation_index| UsedOperation::read(self.file_typing, operation_index));
        used_operation.is_some_and(|used_operation| {
            let mut checked_arguments = security_check.checked_arguments.iter();
            checked_arguments.any(|checked_argument| self.is_checked_operation(&used_operation, checked_argument))
        })
    }

    /// Says whether a value holds a member that no operation makes safe.
    fn has_unsafe_member(&mut self, checked_value: FactId, security_check: &'link SecurityCheckLists) -> bool {
        let unsafe_members = &security_check.unsafe_members;
        let search_kind = SearchKind::UnsafeMember(security_check.check_index);
        self.search_parts(checked_value, search_kind, |security_reader, value_part| {
            match security_reader.find_value_origin(value_part) {
                ValueOrigin::Member {
                    receiver_value,
                    member_name,
                } if unsafe_members.has_name(member_name) => {
                    // a file of a list of files has no type of its own
                    let is_untyped_file = security_reader.type_of(receiver_value).is_none()
                        && security_reader.has_request_value(receiver_value);

                    // look inside a member that the check does not list
                    if is_untyped_file || security_reader.is_listed_member(receiver_value, member_name, unsafe_members)
                    {
                        SearchStep::Found
                    } else {
                        SearchStep::GoInside
                    }
                }
                // look inside any other value
                _ => SearchStep::GoInside,
            }
        })
    }
}

/// Says whether a word of a name starts with one of several words in any letter case, as `tableName`, `SYS_TABLE` and
/// `dbSchema` do and `immutable` does not.
fn has_word_with_start(name_text: &str, wanted_words: &[String]) -> bool {
    wanted_words.iter().any(|wanted_word| {
        // compare the word at each position in the name
        let mut name_parts = name_text.as_bytes().windows(wanted_word.len()).enumerate();
        name_parts.any(|(part_start, name_part)| {
            if !name_part.eq_ignore_ascii_case(wanted_word.as_bytes()) {
                return false;
            }

            // a word starts after something that is no letter, or with a capital letter
            let (text_before, text_after) = name_text.split_at(part_start);
            !text_before.ends_with(char::is_alphabetic) || text_after.starts_with(char::is_uppercase)
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_start_of_a_word() {
        let wanted_words = ["prefix".to_owned(), "table".to_owned()];
        for (name_text, is_found) in [
            ("tableName", true),
            ("SYS_TABLE", true),
            ("GetTables", true),
            ("_tablePrefix", true),
            ("DATATABLE", true),
            ("größeTable", true),
            ("großtable", false),
            ("immutable", false),
            ("Constable", false),
            ("name", false),
        ] {
            assert_eq!(has_word_with_start(name_text, &wanted_words), is_found, "{name_text}");
        }
    }
}
