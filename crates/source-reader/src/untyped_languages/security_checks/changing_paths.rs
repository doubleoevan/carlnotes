//! Says whether the path that an operation gets can change. The folder that an object was set up with and a file that the
//! code names do not count.

use super::SecurityReader;
use super::value_search::ValueSearch;
use crate::name_table::FactId;
use crate::untyped_languages::facts::{Expression, UNKNOWN_EXPRESSION};
use crate::untyped_languages::known_values::{KnownValue, KnownValueReader};
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::value_types::ValueKind;

/// Limits the paths that the search for a changing name reads.
const MAXIMUM_PATH_CHOICES: usize = 16;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a path can change. The folder that an object was set up with does not count.
    pub(super) fn can_change_path(&mut self, path_value: FactId, security_check: &SecurityCheck) -> bool {
        let text_parts = self.list_text_parts(path_value);
        let has_joined_name = self.joins_folder(path_value);
        !self.starts_with_object_property(&text_parts, security_check)
            && !self.has_fixed_file_name(&text_parts, has_joined_name, security_check)
            && self.can_change_value(path_value, security_check)
    }

    /// Says whether a call adds a name to the folder before it, as `folder.join(name)` does. The only argument of a
    /// list's `join` is a sign that stands between its items.
    pub(super) fn joins_folder(&self, call_value: FactId) -> bool {
        let file_facts = self.file_typing.file_facts;
        let Expression::Call {
            object_value,
            method_name,
            argument_list,
        } = file_facts.expression(call_value)
        else {
            return false;
        };

        // leave out any other method and one of the project
        let link_index = self.file_typing.link_index;
        let path_joining_methods = &self.security_lists.path_joining_methods;
        let is_joining_method = path_joining_methods.contains(&link_index.name_key(method_name));
        if !is_joining_method || self.file_typing.called_function(call_value).is_some() {
            return false;
        }

        // leave out a list that the code writes
        if self.is_array_value(object_value) || self.is_constant_list(object_value) {
            return false;
        }

        // look for an argument that is no such sign
        let mut argument_values = file_facts.list_values(argument_list).iter();
        argument_values.any(|argument_value| match file_facts.expression(*argument_value) {
            Expression::Text(known_text) => {
                let known_text = link_index.name_table.text(known_text);
                known_text.contains(|text_letter: char| text_letter.is_alphanumeric())
            }
            argument_expression => !argument_expression.is_written(),
        })
    }

    /// Says whether a value is a constant with a list that the code writes. A constant with the text of a folder does
    /// not count.
    fn is_constant_list(&self, object_value: FactId) -> bool {
        let file_typing = self.file_typing;
        let object_expression = file_typing.file_facts.expression(object_value);
        if !matches!(object_expression, Expression::ConstantName { .. }) {
            return false;
        }

        // read what the constant holds. it can stand in another file
        let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
        let mut known_value_reader = KnownValueReader::new(link_index, file_typing.linked_file, file_facts);
        known_value_reader.read_known_value(object_value) == KnownValue::Constant
    }

    /// Says whether a part of a path after its first one can change. The first part can be one of several paths itself.
    pub(super) fn has_changing_name(&mut self, path_value: FactId, security_check: &SecurityCheck) -> bool {
        let file_facts = self.file_typing.file_facts;
        let mut waiting_paths = vec![path_value];
        for _ in 0..MAXIMUM_PATH_CHOICES {
            let Some(waiting_path) = waiting_paths.pop() else {
                return false;
            };

            // look at the parts after the first one
            let text_parts = self.list_text_parts(waiting_path);
            let mut later_parts = text_parts.iter().skip(1);
            if later_parts.any(|later_part| self.can_change_value(*later_part, security_check)) {
                return true;
            }

            // go on with each path that the first part can be
            if let Some(Expression::Choice(choice_list)) =
                text_parts.first().map(|first_part| file_facts.expression(*first_part))
            {
                waiting_paths.extend(file_facts.list_values(choice_list));
            }
        }
        false
    }

    /// Lists the parts of a text in their order. A part that is joined itself gives its own parts.
    pub(super) fn list_text_parts(&self, path_value: FactId) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts;
        let mut text_parts = Vec::new();
        let mut value_search = ValueSearch::new(path_value);
        while let Some(searched_value) = value_search.next() {
            match file_facts.expression(searched_value) {
                Expression::Address { address_text, .. } => value_search.add_value_parts([address_text].into_iter()),
                Expression::NamedArgument { argument_value, .. } => {
                    value_search.add_value_parts([argument_value].into_iter());
                }

                // add the parts in reverse, because the search reads the last value first
                Expression::Joined(part_list) => {
                    value_search.add_value_parts(file_facts.list_values(part_list).iter().rev().copied());
                }

                // go on with a folder, and then with the names after it
                Expression::Call {
                    object_value,
                    argument_list,
                    ..
                } if self.joins_folder(searched_value) => {
                    value_search.add_value_parts(file_facts.list_values(argument_list).iter().rev().copied());
                    value_search.add_value_parts([object_value].into_iter());
                }

                // go on with the text before a call that got it, and then with what the call adds to it
                Expression::ChangedVariable {
                    earlier_value,
                    changing_call,
                } if !self.is_given_part(changing_call) => {
                    let added_text = self.adds_to_argument(changing_call).then_some(changing_call);
                    value_search.add_value_parts(added_text.into_iter());
                    value_search.add_value_parts([earlier_value].into_iter());
                }

                // go on with the path of `url($path)`, which returns a whole address as it is
                Expression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } if self.is_address_function(function_name) => {
                    let first_argument = file_facts.list_values(argument_list).first();
                    value_search.add_value_parts(first_argument.copied().into_iter());
                }
                _ => text_parts.push(searched_value),
            }
        }

        // add unknown parts for those that the limit left out. the last part alone could count as the ending of a file
        if value_search.is_incomplete {
            text_parts.extend([UNKNOWN_EXPRESSION; 2]);
        }
        text_parts
    }

    /// Says whether a function puts the application's address before a path and returns a whole address as it is.
    fn is_address_function(&self, function_name: FactId) -> bool {
        let name_key = self.file_typing.link_index.name_key(function_name);
        self.security_lists.address_functions.contains(&name_key)
    }

    /// Says whether the parts of a text are a property of an object and then known texts, as in
    /// `$this->baseUrl . '/orders'`, `rtrim($this->folder, '/') . '/report.pdf'` and `"#{config.base_url}/orders"`. A
    /// property of the request never counts.
    pub(super) fn starts_with_object_property(
        &mut self,
        text_parts: &[FactId],
        security_check: &SecurityCheck,
    ) -> bool {
        let [first_part, other_parts @ ..] = text_parts else {
            return false;
        };

        let base_value = self.to_passed_through_value(*first_part);
        let mut later_parts = other_parts.iter();
        self.is_object_setting(base_value, security_check)
            && !other_parts.is_empty()
            && !self.holds_request_value(*first_part)
            && later_parts.all(|path_part| !self.can_change_value(*path_part, security_check))
    }

    /// Says whether a value is a property of an object. A language that calls methods on the object around the code
    /// also has settings such as `base_url`, `config.base_url` and `config.fetch(:host)`. The column of a row does not
    /// count.
    fn is_object_setting(&mut self, base_value: FactId, security_check: &SecurityCheck) -> bool {
        let file_facts = self.file_typing.file_facts;
        if !self.file_typing.link_index.language_data.has_implicit_object {
            return matches!(file_facts.expression(base_value), Expression::Property { .. });
        }

        // go back to the object that the chain of members starts at
        let mut next_value = base_value;
        loop {
            next_value = match file_facts.expression(next_value) {
                Expression::Call {
                    object_value,
                    argument_list,
                    ..
                } => {
                    let mut argument_values = file_facts.list_values(argument_list).iter();
                    if argument_values.any(|argument_value| self.can_change_value(*argument_value, security_check)) {
                        return false;
                    }
                    object_value
                }
                Expression::Element(list_value) => list_value,
                Expression::Property { .. } => return true,
                _ => return next_value != base_value && self.is_own_object(next_value),
            };
            if self.file_typing.value_type(next_value).kind == ValueKind::Row {
                return false;
            }
        }
    }

    /// Returns the first argument of a function that passes its arguments on, as `rtrim($folder, '/')` does, and any
    /// other value as it is.
    pub(super) fn to_passed_through_value(&self, given_value: FactId) -> FactId {
        let file_facts = self.file_typing.file_facts;
        let Expression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(given_value)
        else {
            return given_value;
        };

        // keep the call of every other function
        let is_pass_through_function =
            self.is_pass_through_function(self.file_typing.link_index.name_key(function_name));
        let first_argument = file_facts
            .list_values(argument_list)
            .first()
            .filter(|_| is_pass_through_function);
        first_argument.copied().unwrap_or(given_value)
    }

    /// Says whether the code names the file of a path and only its folder can change, as in
    /// `$root . 'includes/session.php'` and `folder.join('session.rb')`. The ending in
    /// `'includes/session.' . $extension` can change too. A folder and an ending that the request names never pass.
    fn has_fixed_file_name(
        &mut self,
        text_parts: &[FactId],
        has_joined_name: bool,
        security_check: &SecurityCheck,
    ) -> bool {
        let [folder_part, file_parts @ ..] = text_parts else {
            return false;
        };
        let link_index = self.file_typing.link_index;
        let file_facts = self.file_typing.file_facts;
        let to_text = |path_part: &FactId| match file_facts.expression(*path_part) {
            Expression::Text(known_text) => link_index.name_table.text(known_text),
            _ => "",
        };

        // leave out the ending of the file's name
        let name_parts = match file_parts {
            [name_parts @ .., end_part]
                if name_parts
                    .last()
                    .is_some_and(|path_part| to_text(path_part).ends_with('.')) =>
            {
                // an ending from the request can make the file a script
                if self.holds_request_value(*end_part) {
                    return false;
                }
                name_parts
            }
            _ => file_parts,
        };

        // look for a folder of its own in the name
        (has_joined_name || name_parts.iter().any(|path_part| to_text(path_part).contains('/')))
            && !self.holds_request_value(*folder_part)
            && !name_parts
                .iter()
                .any(|path_part| self.can_change_value(*path_part, security_check))
    }
}
