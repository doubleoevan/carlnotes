//! Types the listed members of a library's objects and the rows that a relation leads to.

use super::FileTyping;
use crate::name_table::FactId;
use crate::type_ref::TypeRef;
use crate::untyped_languages::value_types::{ValueKind, ValueType};

impl FileTyping<'_, '_> {
    /// Finds the object that a listed member of a library's class gives. A class of the project inherits the member.
    pub fn find_member_type(&self, object_type: ValueType, member_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index;
        let member_types = link_index.linked_rules.member_types(link_index.name_key(member_name));
        let mut member_types = member_types.iter();
        let member_type =
            member_types.find(|member_type| link_index.is_type(object_type.class, member_type.owner_name))?;

        // return an object of the same class for a member with no class of its own
        let member_class = member_type.class_name.map_or(object_type.class, TypeRef::outside);
        Some(if member_type.is_list {
            ValueType::new(ValueKind::List, member_class)
        } else {
            link_index.type_object(member_class)
        })
    }

    /// Returns the rows of a relation. The one related row of a list's element counts as an element too.
    pub fn type_related_rows(
        &self,
        object_type: ValueType,
        relation_type: ValueType,
        relation_name: FactId,
    ) -> ValueType {
        let loaded_relations = &self.link_index.loaded_relations;
        let name_text = self.link_index.name_table.text(relation_name);
        let is_loaded_relation = loaded_relations.contains_relation(object_type.relation_set_id, name_text);
        let inner_relation_set_id = loaded_relations.find_relations_below(object_type.relation_set_id, name_text);

        // return one row or many of them
        let is_one_relation = relation_type.kind == ValueKind::OneRelation;
        ValueType {
            kind: if is_one_relation {
                ValueKind::Row
            } else {
                ValueKind::Rows
            },
            is_limited: false,
            is_item: is_one_relation && object_type.is_item,
            is_lazy: !is_loaded_relation,
            is_relation: false,
            has_received_rows: object_type.has_received_rows,
            class: relation_type.class,
            relation_set_id: loaded_relations.add_relation_set(inner_relation_set_id, relation_type.relation_set_id),
        }
    }
}
