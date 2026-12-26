//! Says whether the host of an address that an operation gets can change. A base address of the application does not
//! count, because only its path can change.

use std::sync::Arc;

use super::SecurityReader;
use crate::name_table::FactId;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::known_values::{HOST_ENDS, KnownValue, ends_with_host_name};
use crate::untyped_languages::linked_rules::SecurityCheck;
use crate::untyped_languages::value_types::ValueKind;

/// Ends the text before a host, as in `tcp://` and in an address that takes its scheme from the page.
const HOST_MARK: &str = "//";

/// Stands between the scheme of an address and its host.
const SCHEME_MARK: &str = "://";

/// Lists the schemes of a web address.
const WEB_SCHEMES: &[&str] = &["http", "https"];

/// Lists what the scheme of a web address can end with after its start.
const WEB_SCHEME_ENDS: &[&str] = &["", "s"];

/// Limits the known texts of a host that the search for the changing part reads.
const MAXIMUM_HOST_TEXTS: usize = 8;

/// Limits the addresses that the search for a fixed host reads in the methods that return one.
const MAXIMUM_RETURNED_ADDRESSES: usize = 16;

impl SecurityReader<'_, '_, '_> {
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

        // look for a web scheme before the mark, because a function that opens a file can also open an address
        // with a scheme such as `zip`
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
    fn find_scheme_mark(&mut self, text_parts: &[FactId]) -> Option<(usize, Arc<str>)> {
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

    /// Says whether an address is joined to another one, as `path` is in `URI.join(base, path)`. The result has the
    /// host of `path` only if `path` is a whole address.
    pub(super) fn is_joined_address(&self, address_value: FactId) -> bool {
        let address_expression = self.file_typing.file_facts.expression(address_value);
        matches!(address_expression, Expression::NamedArgument { .. })
    }

    /// Says whether the host of an address can change and comes from the request or from a row.
    pub(super) fn has_stored_host(&mut self, address_value: FactId, security_check: &SecurityCheck) -> bool {
        let host_part = self.find_changing_host(address_value, security_check);
        host_part.is_some_and(|host_part| self.holds_stored_value(host_part, security_check))
    }

    /// Finds the part of an address that holds its host, if it can change.
    pub(super) fn find_changing_host(
        &mut self,
        address_value: FactId,
        security_check: &SecurityCheck,
    ) -> Option<FactId> {
        match self.returns_fixed_host(address_value, security_check) {
            true => None,
            false => self.find_changing_host_part(address_value, security_check),
        }
    }

    /// Says whether an address comes from a method of the file that writes the host of each address that it returns, as
    /// `def endpoint = "https://api.example.com/#{name}"` does.
    fn returns_fixed_host(&mut self, address_value: FactId, security_check: &SecurityCheck) -> bool {
        let file_typing = self.file_typing;
        let list_returned_addresses = |given_value: FactId| {
            let own_function = file_typing.called_own_function(given_value)?;
            Some(own_function.returned_values.as_slice()).filter(|returned_values| !returned_values.is_empty())
        };

        // look into the method only in a language that calls methods on the object around the code
        let has_implicit_object = file_typing.link_index.language_data.has_implicit_object;
        let returned_addresses = list_returned_addresses(address_value).filter(|_| has_implicit_object);
        let Some(returned_addresses) = returned_addresses else {
            return false;
        };

        // ask for each address on its own, and go on with the ones that another method of the file returns
        let mut waiting_lists = vec![returned_addresses];
        let mut address_count = 0;
        while let Some(returned_addresses) = waiting_lists.pop() {
            address_count += returned_addresses.len();
            if address_count > MAXIMUM_RETURNED_ADDRESSES {
                return false;
            }

            // stop at the first host that can change
            for returned_address in returned_addresses {
                if let Some(next_addresses) = list_returned_addresses(*returned_address) {
                    waiting_lists.push(next_addresses);
                    continue;
                }

                // ask an address that this method builds itself
                let host_part = self.find_changing_host_part(*returned_address, security_check);
                if host_part.is_some() {
                    return false;
                }
            }
        }
        true
    }

    /// Finds the part of a written address that holds its host, if it can change.
    fn find_changing_host_part(&mut self, address_value: FactId, security_check: &SecurityCheck) -> Option<FactId> {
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

        // leave out a path that some other code gives, as in `"#{BASE_URL}#{path}"`. a path from a visitor or a row
        // counts, because it can add to the host, as `.example.org` does
        let address_start = text_parts.first().filter(|_| has_scheme);
        if address_start.is_some_and(|address_start| self.ends_with_host(*address_start)) {
            let next_part = *host_parts.first()?;
            if !self.holds_stored_value(next_part, security_check) {
                return None;
            }
        }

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

    /// Says whether the start of an address names a whole host and nothing after it, as `https://api.example.com` does.
    /// Returns false for a language that does not call methods on the object around the code.
    fn ends_with_host(&mut self, address_start: FactId) -> bool {
        let link_index = self.file_typing.link_index;
        link_index.language_data.has_implicit_object
            && match self.known_value_reader.read_known_value(address_start) {
                KnownValue::Text(known_text) => ends_with_host_name(&known_text),
                KnownValue::Address { ends_with_host, .. } => ends_with_host,
                _ => false,
            }
    }

    /// Says whether a value is a column of a row, as `$webhook->url` and `rtrim($webhook->url, '/')` are.
    fn is_stored_property(&self, checked_value: FactId) -> bool {
        let passed_value = self.to_passed_through_value(checked_value);
        let Expression::Property { object_value, .. } = self.file_typing.file_facts.expression(passed_value) else {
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
