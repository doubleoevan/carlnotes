//! Types the members of a serializer, which Laravel calls an API resource, with the row that another file passes to it.

use super::FileTyping;
use crate::name_table::FactId;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::passed_rows::RowDestination;
use crate::untyped_languages::value_types::ValueType;

impl FileTyping<'_, '_> {
    /// Returns the type that a member of a value belongs to. A resource passes each member that it does not declare on
    /// to its row.
    pub fn find_member_owner(&self, object_value: FactId, member_name: FactId) -> ValueType {
        let object_type = self.value_type(object_value);
        let Some(row_type) = self.find_resource_row(object_value) else {
            return object_type;
        };

        // look for a property and a method of the resource
        let is_own_member = object_type.class.to_project().is_some_and(|resource_id| {
            let method_name = self.link_index.name_key(member_name);
            self.link_index.find_property(resource_id, member_name).is_some()
                || self.link_index.find_method(resource_id, method_name).is_some()
        });

        // return the row for any member that the resource does not declare
        if is_own_member {
            object_type
        } else {
            row_type
        }
    }

    /// Returns the row of a resource if a value is the resource's own object. The row also brings what the resource
    /// loads itself.
    pub fn find_resource_row(&self, object_value: FactId) -> Option<ValueType> {
        let Expression::OwnObject(type_index) = self.file_facts.expression(object_value) else {
            return None;
        };
        let row_type = self.find_received_row(type_index)?;
        let loaded_relations = &self.link_index.loaded_relations;
        Some(ValueType {
            relation_set_id: loaded_relations
                .add_relation_set(row_type.relation_set_id, self.linked_file.assigned_relation_set_id),
            ..row_type
        })
    }

    /// Returns the row of a resource as the other code passes it, before the resource loads anything. The resource
    /// reaches the row through itself and through `$this->resource`.
    pub fn find_passed_row(&self, row_value: FactId) -> Option<ValueType> {
        let own_object = match self.file_facts.expression(row_value) {
            Expression::Property {
                object_value,
                property_name,
            } if self.link_index.name_table.text(property_name) == self.link_index.language_data.row_property => {
                object_value
            }
            _ => row_value,
        };
        match self.file_facts.expression(own_object) {
            Expression::OwnObject(type_index) => self.find_received_row(type_index),
            _ => None,
        }
    }

    /// Returns the row that a resource of the file gets. Takes the index of the resource among the file's types. A
    /// parent of the resource can load relations for a whole page of rows.
    pub fn find_received_row(&self, type_index: FactId) -> Option<ValueType> {
        let resource_id = self.linked_file.first_type_id.checked_add(type_index)?;
        let row_destinations = [
            RowDestination::Resource(resource_id),
            RowDestination::InnerResource(resource_id),
        ];
        let row_types = &self.received_rows.row_types;
        let row_destination = row_destinations
            .into_iter()
            .find(|row_destination| row_types.contains_key(row_destination))?;

        // add what the parents of the resource load
        let row_type = self.type_received_rows(row_destination);
        Some(ValueType {
            relation_set_id: self
                .link_index
                .add_inherited_relations(resource_id, row_type.relation_set_id),
            ..row_type
        })
    }

    /// Returns the row that `$this->resource` holds.
    pub fn find_wrapped_row(&self, object_value: FactId, property_name: FactId) -> Option<ValueType> {
        let row_type = self.find_resource_row(object_value)?;
        (self.link_index.name_table.text(property_name) == self.link_index.language_data.row_property)
            .then_some(row_type)
    }
}
