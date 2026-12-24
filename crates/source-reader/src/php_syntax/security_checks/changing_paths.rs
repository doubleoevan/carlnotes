//! Says whether the path or the host that an operation gets can change. The folder that an object was set up with and a
//! file that the code names do not count.

use std::rc::Rc;

use super::SecurityReader;
use super::value_search::ValueSearch;
use crate::name_table::FactId;
use crate::php_syntax::facts::{PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::known_values::KnownValue;
use crate::php_syntax::linked_rules::SecurityCheck;
use crate::php_syntax::value_types::ValueKind;

/// Ends the text before a host, as in `tcp://` and in an address that takes its scheme from the page.
const HOST_MARK: &str = "//";

/// Stands between the scheme of an address and its host.
const SCHEME_MARK: &str = "://";

/// Lists the schemes of a web address.
const WEB_SCHEMES: &[&str] = &["http", "https"];

/// Lists what the scheme of a web address can end with after its start.
const WEB_SCHEME_ENDS: &[&str] = &["", "s"];

/// Lists the signs that end the host of an address.
const HOST_ENDS: [char; 3] = ['/', '?', '#'];

/// Limits the known texts of a host that the search for the changing part reads.
const MAXIMUM_HOST_TEXTS: usize = 8;

impl SecurityReader<'_, '_, '_> {
    /// Says whether a path can change. The folder that an object was set up with does not count.
    pub(super) fn can_change_path(&mut self, path_value: FactId, security_check: &SecurityCheck) -> bool {
        let text_parts = self.list_text_parts(path_value);
        !self.starts_with_object_property(&text_parts, security_check)
            && !self.has_fixed_file_name(&text_parts, security_check)
            && self.can_change_value(path_value, security_check)
    }

    /// Lists the parts of a text in their order. A `.` joins two parts, and each can be joined itself.
    fn list_text_parts(&self, path_value: FactId) -> Vec<FactId> {
        let file_facts = self.file_typing.file_facts;
        let mut text_parts = Vec::new();
        let mut value_search = ValueSearch::new(path_value);
        while let Some(searched_value) = value_search.next() {
            match file_facts.expression(searched_value) {
                PhpExpression::Address { address_text, .. } => value_search.add_value_parts([address_text].into_iter()),

                // add the parts in reverse, because the search reads the last value first
                PhpExpression::Joined(part_list) => {
                    value_search.add_value_parts(file_facts.list_values(part_list).iter().rev().copied());
                }

                // go on with the path of `url($path)`, which returns a whole address as it is
                PhpExpression::FunctionCall {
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
        let lower_name = self.file_typing.link_index.lower_name(function_name);
        self.security_lists.address_functions.contains(&lower_name)
    }

    /// Says whether the parts of a text are a property of an object and then known texts, as in
    /// `$this->baseUrl . '/orders'` and `rtrim($this->folder, '/') . '/report.pdf'`. A property of the request never
    /// counts.
    fn starts_with_object_property(&mut self, text_parts: &[FactId], security_check: &SecurityCheck) -> bool {
        let [first_part, other_parts @ ..] = text_parts else {
            return false;
        };

        let base_value = self.to_passed_through_value(*first_part);
        let base_expression = self.file_typing.file_facts.expression(base_value);
        let mut later_parts = other_parts.iter();
        matches!(base_expression, PhpExpression::Property { .. })
            && !other_parts.is_empty()
            && !self.holds_request_value(*first_part)
            && later_parts.all(|path_part| !self.can_change_value(*path_part, security_check))
    }

    /// Returns the first argument of a function that passes its arguments on, as `rtrim($folder, '/')` does, and any
    /// other value as it is.
    fn to_passed_through_value(&self, given_value: FactId) -> FactId {
        let file_facts = self.file_typing.file_facts;
        let PhpExpression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(given_value)
        else {
            return given_value;
        };

        // keep the call of every other function
        let is_pass_through_function =
            self.is_pass_through_function(self.file_typing.link_index.lower_name(function_name));
        let first_argument = file_facts
            .list_values(argument_list)
            .first()
            .filter(|_| is_pass_through_function);
        first_argument.copied().unwrap_or(given_value)
    }

    /// Says whether the code names the file of a path and only its folder can change, as in
    /// `$root . 'includes/session.php'`. The ending in `'includes/session.' . $extension` can change too. A folder and
    /// an ending that the request names never pass.
    fn has_fixed_file_name(&mut self, text_parts: &[FactId], security_check: &SecurityCheck) -> bool {
        let [folder_part, file_parts @ ..] = text_parts else {
            return false;
        };
        let link_index = self.file_typing.link_index;
        let file_facts = self.file_typing.file_facts;
        let to_text = |path_part: &FactId| match file_facts.expression(*path_part) {
            PhpExpression::Text(known_text) => link_index.name_table.text(known_text),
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
        name_parts.iter().any(|path_part| to_text(path_part).contains('/'))
            && !self.holds_request_value(*folder_part)
            && !name_parts
                .iter()
                .any(|path_part| self.can_change_value(*path_part, security_check))
    }

    /// Says whether a value is a web address. The scheme can be a value of its own, as in
    /// `(is_ssl() ? 'https' : 'http') . '://' . $host`.
    pub(super) fn is_address(&mut self, checked_value: FactId) -> bool {
        if matches!(
            self.known_value_reader.read_known_value(checked_value),
            KnownValue::Address { .. }
        ) {
            return true;
        }

        // look for `://` after the scheme
        let text_parts = self.list_text_parts(checked_value);
        let Some((mark_index, _)) = self.find_scheme_mark(&text_parts) else {
            return false;
        };

        // look for a web scheme before the mark, because the file functions of PHP also open addresses with a scheme
        // such as `zip`
        match &text_parts[..mark_index] {
            [scheme_part] => self.is_one_of_texts(*scheme_part, WEB_SCHEMES),
            [start_part, end_part] => {
                self.is_one_of_texts(*start_part, WEB_SCHEMES) && self.is_one_of_texts(*end_part, WEB_SCHEME_ENDS)
            }
            _ => false,
        }
    }

    /// Finds the part of a text that goes on with `://` after a scheme, and returns its index and its text. The scheme
    /// can have two parts, as in `'http' . ($is_secure ? 's' : '') . '://'`.
    fn find_scheme_mark(&mut self, text_parts: &[FactId]) -> Option<(usize, Rc<str>)> {
        let mut later_parts = text_parts.iter().enumerate().skip(1).take(2);
        later_parts.find_map(
            |(part_index, text_part)| match self.known_value_reader.read_known_value(*text_part) {
                KnownValue::Text(known_text) if known_text.starts_with(SCHEME_MARK) => Some((part_index, known_text)),
                _ => None,
            },
        )
    }

    /// Says whether a value is one of some texts, no matter what the code chooses.
    fn is_one_of_texts(&mut self, checked_value: FactId, known_texts: &[&str]) -> bool {
        let mut choice_values = self.file_typing.file_facts.list_choices(&checked_value).iter();
        choice_values.all(|choice_value| {
            let known_value = self.known_value_reader.read_known_value(*choice_value);
            matches!(known_value, KnownValue::Text(known_text) if known_texts.contains(&&*known_text))
        })
    }

    /// Says whether the host of an address can change. A relative address goes to the host of its client.
    pub(super) fn can_change_host(&mut self, address_value: FactId, security_check: &SecurityCheck) -> bool {
        self.find_changing_host(address_value, security_check).is_some()
    }

    /// Finds the part of an address that holds its host, if it can change.
    pub(super) fn find_changing_host(
        &mut self,
        address_value: FactId,
        security_check: &SecurityCheck,
    ) -> Option<FactId> {
        // find the start of the host. it stands after `https://`, which a constant can hold too
        let host_index = match self.known_value_reader.read_known_value(address_value) {
            KnownValue::Address {
                has_fixed_host: true, ..
            } => return None,
            KnownValue::Address { .. } => 1,
            _ => 0,
        };
        let text_parts = self.list_text_parts(address_value);
        let mut host_parts = text_parts.get(host_index..).unwrap_or_default();
        let mut has_scheme = host_index > 0;

        // stop if the text after the scheme holds the whole host
        if let Some((mark_index, mark_text)) = self.find_scheme_mark(host_parts) {
            if mark_text[SCHEME_MARK.len()..].contains(HOST_ENDS) {
                return None;
            }

            // go on with the next part for a host such as `api.`
            has_scheme = true;
            host_parts = &host_parts[mark_index + 1..];
        }

        // read the parts up to the end of the host. `//` and `tcp://` start an address with any host. a text with no
        // such start is the path of a relative address
        for _ in 0..MAXIMUM_HOST_TEXTS {
            let (first_part, other_parts) = host_parts.split_first()?;
            let KnownValue::Text(known_text) = self.known_value_reader.read_known_value(*first_part) else {
                // leave out an address that starts with a base of the application, because only its path can change. a
                // host that a row holds is no such base
                let has_base_address = !self.is_stored_property(*first_part)
                    && self.starts_with_object_property(&host_parts[..host_parts.len().min(2)], security_check);
                return (!has_base_address && self.can_change_value(*first_part, security_check))
                    .then_some(*first_part);
            };

            // stop at the path or at the end of the host, which comes before anything that can change
            let is_scheme = ends_before_host(&known_text);
            if !is_scheme && (!has_scheme || known_text.contains(HOST_ENDS)) {
                return None;
            }

            // look at the next part
            has_scheme = true;
            host_parts = other_parts;
        }

        // count any later part that can change as one of the host past the limit
        let mut later_parts = host_parts.iter().copied();
        later_parts.find(|later_part| self.can_change_value(*later_part, security_check))
    }

    /// Says whether a value is a column of a row, as `$webhook->url` and `rtrim($webhook->url, '/')` are.
    fn is_stored_property(&self, checked_value: FactId) -> bool {
        let passed_value = self.to_passed_through_value(checked_value);
        let PhpExpression::Property { object_value, .. } = self.file_typing.file_facts.expression(passed_value) else {
            return false;
        };
        self.file_typing.value_type(object_value).kind == ValueKind::Row
    }
}

/// Says whether a text ends right before a host. A `file:///` starts a path.
fn ends_before_host(address_text: &str) -> bool {
    address_text
        .strip_suffix(HOST_MARK)
        .is_some_and(|scheme_text| !scheme_text.ends_with('/'))
}
