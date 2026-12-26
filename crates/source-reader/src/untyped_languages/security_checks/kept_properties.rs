//! Says what the properties of a file keep of what a visitor sent, so that a check of another method knows it. A
//! controller keeps `@kind = params[:kind]` for its actions in this way.

use super::SecurityReader;
use super::returned_values::UnfinishedResults;
use crate::name_table::{FactId, NO_FACT};
use crate::untyped_languages::facts::to_fact_id;
use crate::untyped_languages::link_index::{FileValues, LinkedItems};
use crate::untyped_languages::linked_rules::SecurityLists;
use crate::untyped_languages::result_safety::RequestDataKind;
use crate::untyped_languages::value_typing::FileTyping;

/// Adds the properties of a file that keep what a visitor sent to its values. Says whether one of them needs a file that
/// the link has not read yet.
pub(super) fn read_request_data_properties(
    file_typing: &FileTyping<'_, '_>,
    security_lists: &SecurityLists,
    file_values: &mut FileValues,
) -> bool {
    let file_facts = file_typing.file_facts;
    let mut security_reader = SecurityReader {
        file_results: file_values.safe_results.clone(),
        file_properties: file_values.request_data_properties.clone(),
        unfinished_results: UnfinishedResults::new(file_typing, &[]),
        ..SecurityReader::new(file_typing, security_lists)
    };

    // leave out a property that the code compares with known values
    let first_property_id = file_typing.linked_file.first_property_id;
    for (property_id, property_index) in (first_property_id..).zip(LinkedItems::order_properties(file_facts)) {
        let property_fact = &file_facts.properties[property_index as usize];
        if property_fact.has_checked_value || property_fact.assigned_value == NO_FACT {
            continue;
        }

        // keep what the value of the property holds
        let request_data_kind = security_reader.read_request_data_kind(property_fact.assigned_value);
        file_values
            .request_data_properties
            .extend(request_data_kind.map(|request_data_kind| (property_id, request_data_kind)));
    }
    security_reader.unfinished_results.needs_other_file.get()
}

impl SecurityReader<'_, '_, '_> {
    /// Says whether the value of a property comes from the request or from a column of a row. Returns none if no
    /// visitor sent it.
    fn read_request_data_kind(&mut self, kept_value: FactId) -> Option<RequestDataKind> {
        if !self.is_visitor_text(kept_value) {
            return None;
        }
        match self.holds_request_value(kept_value) {
            true => Some(RequestDataKind::Request),
            false => Some(RequestDataKind::Stored),
        }
    }

    /// Says whether a value is a text that a visitor sent, now or earlier, and that no call has made safe. A row is an
    /// object, whose columns a check finds where the code reads them.
    pub(super) fn is_visitor_text(&mut self, checked_value: FactId) -> bool {
        let value_type = self.file_typing.value_type(checked_value);
        let widest_check = &self.security_lists.widest_check;
        !value_type.holds_rows()
            && !value_type.is_query()
            && self.holds_stored_value(checked_value, widest_check)
            && self.can_change_value(checked_value, widest_check)
    }

    /// Returns what a property of the read keeps of what a visitor sent. The file has to be read again if the property
    /// stands in a later one, because nothing is known about that yet.
    pub(super) fn find_data_kind_of_property(&self, property_id: u32) -> Option<RequestDataKind> {
        let file_data_kind = self.file_properties.get(&property_id);
        let known_data_kind =
            file_data_kind.or_else(|| self.file_typing.link_index.request_data_properties.get(&property_id));

        // remember that the result waits for another file
        if property_id >= self.unfinished_results.later_property_id {
            self.unfinished_results.needs_other_file.set(true);
        }
        known_data_kind.copied()
    }
}

/// Returns the index of the first property after those of a file.
pub(super) fn find_later_property_id(file_typing: &FileTyping<'_, '_>) -> u32 {
    file_typing.linked_file.first_property_id + to_fact_id(file_typing.file_facts.properties.len())
}
