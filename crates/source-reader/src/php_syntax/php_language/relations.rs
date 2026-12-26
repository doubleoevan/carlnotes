//! Types the properties of PHP objects and the relations of their rows.

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::written_names::is_method_name;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::{FileTyping, to_result_type};

/// Names the property in which a repository of a package holds its model.
const MODEL_PROPERTY: &str = "model";

/// Starts the name of the method behind a relation of Yii. The code reads the relation by the rest of the name.
const GETTER_START: &str = "get";

/// Names the method that reads a relation of the row only if the row came with it.
const LOADED_RELATION_METHOD: &str = "whenLoaded";

impl PhpLanguage<'_> {
    /// Types a property.
    pub(super) fn type_object_property(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        property_name: FactId,
    ) -> ValueType {
        if let Some(row_type) = file_typing.find_wrapped_row(object_value, property_name) {
            return row_type;
        }
        let object_type = file_typing.find_member_owner(object_value, property_name);
        let Some(type_id) = object_type.class.to_project() else {
            // look for a property that a framework fills. `Yii::$app->db` holds an object of a known class, and
            // `get_instance()->orders` a model of the project
            if let Some(filled_type) = self.find_filled_property(file_typing, object_type, property_name) {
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
        if let Some(related_rows) = self.type_relation(file_typing, object_type, type_id, property_name) {
            return related_rows;
        }

        // start a query for the property that holds the model of a package's repository, because the package fills it
        let link_index = file_typing.link_index;
        let linked_property = link_index.find_property(type_id, property_name);
        let is_repository = link_index.class_roles(object_type.class).has(ClassRoles::QUERY);
        let is_model_property = link_index.name_table.text(property_name) == MODEL_PROPERTY;
        if linked_property.is_none() && is_repository && is_model_property {
            return file_typing.to_started_query(object_type, property_name);
        }

        // keep the type that the code gives the property
        let own_type = linked_property.map_or(ValueType::UNKNOWN, |linked_property| {
            to_result_type(linked_property.value_type, object_type, file_typing.link_index)
        });
        if !matches!(own_type.kind, ValueKind::Unknown | ValueKind::CallResult) {
            return own_type;
        }

        // look for a property that a library's class fills, because a class of the project inherits `$this->db` from
        // it. it can also set the property again from a value that no declaration types
        self.find_filled_property(file_typing, object_type, property_name)
            .unwrap_or(own_type)
    }

    /// Types a relation of a row that the code reads as a property, through a getter or with `whenLoaded`.
    pub(super) fn type_relation(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_type: ValueType,
        type_id: u32,
        relation_name: FactId,
    ) -> Option<ValueType> {
        if let Some(entity_relation) = self.find_entity_relation(file_typing.link_index, type_id, relation_name) {
            let relation_class = file_typing
                .link_index
                .find_class(file_typing.linked_file.project_id, entity_relation.class_name)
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
                file_typing.link_index.default_relation_set_id(relation_class),
            );

            // read the related rows. a query names the relation by its property
            let property_name = entity_relation.property_name;
            let related_rows = file_typing.type_related_rows(object_type, relation_type, property_name);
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
        let link_index = file_typing.link_index;
        let named_method = link_index.find_method(type_id, link_index.name_key(relation_name));
        let relation_method = named_method.or_else(|| {
            let relation_text = link_index.name_table.text(relation_name);
            let getter_name = link_index.find_name_key(&format!("{GETTER_START}{relation_text}"));
            link_index.find_method(type_id, getter_name)
        })?;

        // read how many rows the method's relation leads to
        let relation_type = link_index.linked_function(relation_method)?.result_type;
        match relation_type.kind {
            ValueKind::OneRelation | ValueKind::ManyRelation => {
                Some(file_typing.type_related_rows(object_type, relation_type, relation_name))
            }
            ValueKind::Pending => Some(ValueType::PENDING),
            _ => None,
        }
    }

    /// Types `$this->whenLoaded('customer')`: the rows of the relation if the row came with them, or no rows.
    pub(super) fn type_loaded_relation(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_value: FactId,
        written_name: FactId,
        argument_list: FactId,
    ) -> Option<ValueType> {
        let row_type = file_typing.find_resource_row(object_value)?;
        if !is_method_name(
            file_typing.link_index.name_table.text(written_name),
            &[LOADED_RELATION_METHOD],
        ) {
            return None;
        }

        // take the rows of the relation only for a single argument, because a second one replaces them by another value
        let related_rows = match file_typing.file_facts.list_values(argument_list) {
            [relation_value] => match file_typing.file_facts.expression(*relation_value) {
                Expression::Text(relation_name) => {
                    self.type_relation(file_typing, row_type, row_type.class.to_project()?, relation_name)
                }
                _ => None,
            },
            _ => None,
        };
        let loaded_rows = related_rows.filter(|related_rows| !related_rows.is_lazy);
        Some(loaded_rows.unwrap_or_default())
    }

    /// Finds the object that a framework puts into a property: a listed member, a loaded model, or an object that the
    /// property holds in every class.
    fn find_filled_property(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_type: ValueType,
        property_name: FactId,
    ) -> Option<ValueType> {
        file_typing
            .find_member_type(object_type, property_name)
            .or_else(|| self.find_loaded_model(file_typing, object_type, property_name))
            .or_else(|| find_property_type(file_typing, property_name))
    }

    /// Finds the model that a class loads into a property with the model's name. The property has the name of the
    /// model's class in CodeIgniter 3, and `$this->Orders` holds an object of `OrdersTable` in CakePHP.
    fn find_loaded_model(
        &self,
        file_typing: &FileTyping<'_, '_>,
        object_type: ValueType,
        property_name: FactId,
    ) -> Option<ValueType> {
        let link_index = file_typing.link_index;
        if !link_index.class_roles(object_type.class).has(ClassRoles::LOADS_MODELS) {
            return None;
        }
        let class_link = link_index.find_class(file_typing.linked_file.project_id, property_name);
        let model_class = match class_link.class.to_project() {
            Some(_) => Some(class_link.class),
            None => self.find_table_class(link_index, link_index.name_table.text(property_name)),
        };
        model_class.map(|model_class| link_index.type_object(model_class))
    }
}

/// Finds the object that a property holds by its name alone, as `$this->entityTypeManager` does in every class of
/// Drupal.
fn find_property_type(file_typing: &FileTyping<'_, '_>, property_name: FactId) -> Option<ValueType> {
    let link_index = file_typing.link_index;
    let property_type = link_index
        .linked_rules
        .property_type(link_index.name_key(property_name))?;
    Some(ValueType::new(ValueKind::Object, TypeRef::outside(property_type)))
}
