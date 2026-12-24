//! Types the properties of objects and the relations of rows.

use super::FileTyping;
use super::calls::to_result_type;
use crate::name_table::FactId;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::type_ref::TypeRef;

/// Names the property in which a repository of a package holds its model.
const MODEL_PROPERTY: &str = "model";

/// Starts the name of the method behind a relation of Yii. The code reads the relation by the rest of the name.
const GETTER_START: &str = "get";

impl FileTyping<'_, '_> {
    /// Types a property.
    pub(super) fn type_property(&self, object_value: FactId, property_name: FactId) -> ValueType {
        if let Some(row_type) = self.find_wrapped_row(object_value, property_name) {
            return row_type;
        }
        let object_type = self.find_member_owner(object_value, property_name);
        let Some(type_id) = object_type.class.to_project() else {
            // look for a property that a framework fills. `Yii::$app->db` holds an object of a known class, and
            // `get_instance()->orders` a model of the project
            if let Some(filled_type) = self.find_filled_property(object_type, property_name) {
                return filled_type;
            }

            // go on with the class that the chain starts at for any other property of a library's object
            return match object_type.kind {
                ValueKind::Object | ValueKind::ClassName | ValueKind::CallResult => {
                    ValueType::new(ValueKind::CallResult, object_type.class)
                }
                ValueKind::Pending => ValueType::PENDING,
                _ => ValueType::UNKNOWN,
            };
        };
        if !matches!(
            object_type.kind,
            ValueKind::Object | ValueKind::ClassName | ValueKind::Row
        ) {
            return ValueType::UNKNOWN;
        }

        // read a relation of a row like a property
        if let Some(related_rows) = self.type_relation(object_type, type_id, property_name) {
            return related_rows;
        }
        let linked_property = self.link_index.find_property(type_id, property_name);

        // start a query for the property that holds the model of a package's repository, because the package fills it
        let is_repository = self.link_index.class_roles(object_type.class).has(ClassRoles::QUERY);
        if linked_property.is_none()
            && is_repository
            && self.link_index.name_table.text(property_name) == MODEL_PROPERTY
        {
            return self.to_started_query(object_type, property_name);
        }

        // keep the type that the code gives the property
        let own_type = linked_property.map_or(ValueType::UNKNOWN, |linked_property| {
            to_result_type(linked_property.value_type, object_type, self.link_index)
        });
        if !matches!(own_type.kind, ValueKind::Unknown | ValueKind::CallResult) {
            return own_type;
        }

        // look for a property that a library's class fills, because a class of the project inherits `$this->db` from
        // it. it can also set the property again from a value that no declaration types
        self.find_filled_property(object_type, property_name)
            .unwrap_or(own_type)
    }

    /// Finds the object that a framework puts into a property: a listed member, a loaded model, or an object that the
    /// property holds in every class.
    fn find_filled_property(&self, object_type: ValueType, property_name: FactId) -> Option<ValueType> {
        self.find_member_type(object_type, property_name)
            .or_else(|| self.find_loaded_model(object_type, property_name))
            .or_else(|| self.find_property_type(property_name))
    }

    /// Finds the object that a property holds by its name alone, as `$this->entityTypeManager` does in every class of
    /// Drupal.
    fn find_property_type(&self, property_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index;
        let property_type = link_index
            .linked_rules
            .property_type(link_index.lower_name(property_name))?;
        Some(ValueType::new(ValueKind::Object, TypeRef::outside(property_type)))
    }

    /// Finds the object that a listed member of a library's class gives. A class of the project inherits the member.
    pub(super) fn find_member_type(&self, object_type: ValueType, member_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index;
        let member_types = link_index.linked_rules.member_types(link_index.lower_name(member_name));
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

    /// Finds the model that a class loads into a property with the model's name. The property has the name of the
    /// model's class in CodeIgniter 3, and `$this->Orders` holds an object of `OrdersTable` in CakePHP.
    fn find_loaded_model(&self, object_type: ValueType, property_name: FactId) -> Option<ValueType> {
        let link_index = self.link_index;
        if !link_index.class_roles(object_type.class).has(ClassRoles::LOADS_MODELS) {
            return None;
        }
        let class_link = link_index.find_class(self.linked_file.project_id, property_name);
        let model_class = match class_link.class.to_project() {
            Some(_) => Some(class_link.class),
            None => link_index.find_table_class(link_index.name_table.text(property_name)),
        };
        model_class.map(|model_class| link_index.type_object(model_class))
    }

    /// Types a relation of a row that the code reads as a property, through a getter or with `whenLoaded`.
    pub(super) fn type_relation(
        &self,
        object_type: ValueType,
        type_id: u32,
        relation_name: FactId,
    ) -> Option<ValueType> {
        if let Some(entity_relation) = self.link_index.find_entity_relation(type_id, relation_name) {
            let relation_class = self
                .link_index
                .find_class(self.linked_file.project_id, entity_relation.class_name)
                .class;

            // read how many rows the relation leads to
            let relation_kind = if entity_relation.has_many_rows {
                ValueKind::ManyRelation
            } else {
                ValueKind::OneRelation
            };
            let relation_type = ValueType::with_rows(
                relation_kind,
                relation_class,
                self.link_index.default_relation_set_id(relation_class),
            );

            // read the related rows. a query names the relation by its property
            let property_name = entity_relation.property_name;
            let related_rows = self.type_related_rows(object_type, relation_type, property_name);
            return Some(ValueType {
                is_lazy: related_rows.is_lazy && !entity_relation.has_eager_loading,
                ..related_rows
            });
        }

        // leave out every value but a row. a relation of a model is a method that returns the relation's query
        if object_type.kind != ValueKind::Row {
            return None;
        }

        // find the method that declares the relation. `$order->customer` of Yii leads to `getCustomer`
        let link_index = self.link_index;
        let named_method = link_index.find_method(type_id, link_index.lower_name(relation_name));
        let relation_method = named_method.or_else(|| {
            let relation_text = link_index.name_table.text(relation_name);
            let getter_name = link_index.find_lower_name(&format!("{GETTER_START}{relation_text}"));
            link_index.find_method(type_id, getter_name)
        })?;

        // read how many rows the method's relation leads to
        let relation_type = link_index.linked_function(relation_method)?.result_type;
        match relation_type.kind {
            ValueKind::OneRelation | ValueKind::ManyRelation => {
                Some(self.type_related_rows(object_type, relation_type, relation_name))
            }
            ValueKind::Pending => Some(ValueType::PENDING),
            _ => None,
        }
    }

    /// Returns the rows of a relation. The one related row of a list's element counts as an element too.
    fn type_related_rows(&self, object_type: ValueType, relation_type: ValueType, relation_name: FactId) -> ValueType {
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
            class: relation_type.class,
            relation_set_id: loaded_relations.add_relation_set(inner_relation_set_id, relation_type.relation_set_id),
        }
    }
}
