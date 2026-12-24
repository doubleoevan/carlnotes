//! Adds what the attributes of a PHP file declare: entities with their relations and repositories, and local scopes.

use std::collections::HashSet;

use super::{EntityRelation, LinkIndex, LinkedFile};
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{AttributeTarget, PhpAttribute, PhpExpression, PhpFileFacts};
use crate::php_syntax::name_roles::{AttributeRole, ClassRoles};

impl LinkIndex<'_> {
    /// Adds what the attributes of a file declare: entities, relations and local scopes.
    pub(super) fn add_attributes(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        let mut scope_indexes = HashSet::new();
        for php_attribute in &file_facts.attributes {
            let attribute_name = self.find_lower_name(self.name_table.text(php_attribute.class_name));
            let attribute_role = self.linked_rules.attribute_role(attribute_name);
            match (attribute_role, php_attribute.target) {
                // mark an entity, because Doctrine reads its rows from the database
                (Some(AttributeRole::Entity), AttributeTarget::Type(type_index)) => {
                    let entity_id = linked_file.first_type_id + type_index;
                    let entity_type = &mut self.linked_types[entity_id as usize];
                    entity_type.roles = entity_type.roles.join(ClassRoles::ENTITY);

                    // keep the name of the entity's own repository. its type is known once every file is added
                    let repository_class = self.find_named_argument(php_attribute, "repositoryClass", file_facts);
                    if let PhpExpression::ClassName(repository_name) = repository_class {
                        self.waiting_names
                            .entity_repositories
                            .push((entity_id, repository_name));
                    }
                }

                // add the relation of a property that holds the related rows
                (
                    Some(relation_role @ (AttributeRole::OneRelation | AttributeRole::ManyRelation)),
                    AttributeTarget::Property(property_index),
                ) => {
                    let has_many_rows = relation_role == AttributeRole::ManyRelation;
                    self.add_entity_relation(linked_file, php_attribute, property_index, has_many_rows, file_facts);
                }

                // mark a local scope, which `#[Scope]` stands above
                (Some(AttributeRole::Scope), AttributeTarget::Function(function_index)) => {
                    scope_indexes.insert(function_index);
                }
                _ => {}
            }
        }

        // find the marked methods in the index
        if !scope_indexes.is_empty() {
            let ordered_functions = (linked_file.first_function_id..).zip(self.order_functions(file_facts));
            let marked_functions =
                ordered_functions.filter(|(_, function_index)| scope_indexes.contains(function_index));
            self.marked_scopes
                .extend(marked_functions.map(|(function_id, _)| function_id));
        }
    }

    /// Finds the value of an attribute's argument by its name.
    fn find_named_argument(
        &self,
        php_attribute: &PhpAttribute,
        argument_name: &str,
        file_facts: &PhpFileFacts,
    ) -> PhpExpression {
        let mut argument_values = file_facts.list_values(php_attribute.argument_list).iter();
        let named_value = argument_values.find_map(|listed_argument| match file_facts.expression(*listed_argument) {
            PhpExpression::NamedArgument {
                argument_name: listed_name,
                argument_value,
            } if self.name_table.text(listed_name) == argument_name => Some(argument_value),
            _ => None,
        });
        named_value.map_or(PhpExpression::Unknown, |argument_value| {
            file_facts.expression(argument_value)
        })
    }

    /// Adds the relation that a property of an entity declares.
    fn add_entity_relation(
        &mut self,
        linked_file: LinkedFile<'_>,
        php_attribute: &PhpAttribute,
        property_index: FactId,
        has_many_rows: bool,
        file_facts: &PhpFileFacts,
    ) {
        let Some(php_property) = file_facts.properties.get(property_index as usize) else {
            return;
        };

        // take the related entity from the attribute or from the type of the property
        let class_name = match self.find_named_argument(php_attribute, "targetEntity", file_facts) {
            PhpExpression::ClassName(class_name) => class_name,
            _ if has_many_rows => php_property.declared_type.element_class_name,
            _ => php_property.declared_type.class_name,
        };

        // read whether `fetch: 'EAGER'` or `ClassMetadata::FETCH_EAGER` loads the rows with their owner
        let fetch_mode = self.find_named_argument(php_attribute, "fetch", file_facts);
        let has_eager_loading = match fetch_mode {
            PhpExpression::Text(mode_name)
            | PhpExpression::ClassConstant {
                constant_name: mode_name,
                ..
            } => self.name_table.text(mode_name).to_ascii_uppercase().ends_with("EAGER"),
            _ => false,
        };
        let entity_relation = EntityRelation {
            property_name: php_property.name,
            class_name,
            has_many_rows,
            has_eager_loading,
        };
        let owner_id = linked_file.first_type_id + php_property.owner;
        self.entity_relations
            .insert((owner_id, php_property.name), entity_relation);
    }

    /// Adds the getters of the entities' relations: the methods that return the property of a relation.
    pub(super) fn add_relation_getters(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        if self.entity_relations.is_empty() {
            return;
        }

        // read the property that each method returns
        for php_function in file_facts
            .functions
            .iter()
            .filter(|php_function| php_function.owner != NO_FACT)
        {
            let owner_id = linked_file.first_type_id + php_function.owner;
            let returned_relation = php_function.returned_values.iter().find_map(|returned_value| {
                let PhpExpression::Property {
                    object_value,
                    property_name,
                } = file_facts.expression(*returned_value)
                else {
                    return None;
                };

                // take a relation of the method's own object
                let is_own_property = matches!(file_facts.expression(object_value), PhpExpression::OwnObject(_));
                let relation_key = (owner_id, property_name);
                self.entity_relations
                    .get(&relation_key)
                    .filter(|_| is_own_property)
                    .copied()
            });

            // keep the relation by the getter's name too
            if let Some(entity_relation) = returned_relation {
                let getter_name = self.lower_name(php_function.name);
                self.entity_relations.insert((owner_id, getter_name), entity_relation);
            }
        }
    }
}
