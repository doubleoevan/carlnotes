//! Reads what the attributes of a PHP file declare: entities with their relations and repositories, and local scopes.

use std::collections::HashSet;

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::php_language::php_declarations::EntityRelation;
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, Expression, FileFacts};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::name_roles::{AttributeRole, ClassRoles};

impl PhpLanguage<'_> {
    /// Adds what the attributes of a file declare: entities, relations and local scopes.
    pub(super) fn add_attributes(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        let mut scope_indexes = HashSet::new();
        for attribute_fact in &file_facts.attributes {
            let attribute_name = link_index.find_name_key(link_index.name_table.text(attribute_fact.class_name));
            let attribute_role = link_index.linked_rules.attribute_role(attribute_name);
            match (attribute_role, attribute_fact.target) {
                // mark an entity, because Doctrine reads its rows from the database
                (Some(AttributeRole::Entity), AttributeTarget::Type(type_index)) => {
                    let entity_id = linked_file.first_type_id + type_index;
                    link_index.add_type_roles(entity_id, ClassRoles::ENTITY);

                    // keep the name of the entity's own repository. its type is known once every file is added
                    let repository_class =
                        find_named_argument(link_index, attribute_fact, "repositoryClass", file_facts);

                    // leave out an entity that names no repository of its own
                    if let Expression::ClassName(repository_name) = repository_class {
                        self.php_declarations
                            .borrow_mut()
                            .waiting_names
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
                    self.add_entity_relation(
                        link_index,
                        linked_file,
                        attribute_fact,
                        property_index,
                        has_many_rows,
                        file_facts,
                    );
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
            let ordered_functions = link_index.list_function_ids(linked_file, file_facts);
            let marked_functions =
                ordered_functions.filter(|(_, function_index)| scope_indexes.contains(function_index));

            // keep each method by its index in the read
            self.php_declarations
                .borrow_mut()
                .marked_scopes
                .extend(marked_functions.map(|(function_id, _)| function_id));
        }
    }

    /// Adds the relation that a property of an entity declares.
    fn add_entity_relation(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        attribute_fact: &AttributeFact,
        property_index: FactId,
        has_many_rows: bool,
        file_facts: &FileFacts,
    ) {
        let Some(property_fact) = file_facts.properties.get(property_index as usize) else {
            return;
        };

        // take the related entity from the attribute or from the type of the property
        let class_name = match find_named_argument(link_index, attribute_fact, "targetEntity", file_facts) {
            Expression::ClassName(class_name) => class_name,
            _ if has_many_rows => property_fact.declared_type.element_class_name,
            _ => property_fact.declared_type.class_name,
        };

        // read whether `fetch: 'EAGER'` or `ClassMetadata::FETCH_EAGER` loads the rows with their owner
        let fetch_mode = find_named_argument(link_index, attribute_fact, "fetch", file_facts);
        let has_eager_loading = match fetch_mode {
            Expression::Text(mode_name)
            | Expression::ClassConstant {
                constant_name: mode_name,
                ..
            } => link_index
                .name_table
                .text(mode_name)
                .to_ascii_uppercase()
                .ends_with("EAGER"),
            _ => false,
        };
        let entity_relation = EntityRelation {
            property_name: property_fact.name,
            class_name,
            has_many_rows,
            has_eager_loading,
        };
        let owner_id = linked_file.first_type_id + property_fact.owner;
        self.php_declarations
            .borrow_mut()
            .entity_relations
            .insert((owner_id, property_fact.name), entity_relation);
    }

    /// Adds the getters of the entities' relations: the methods that return the property of a relation.
    pub(super) fn add_relation_getters(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        if self.php_declarations.borrow().entity_relations.is_empty() {
            return;
        }

        // read the property that each method returns
        for function_fact in file_facts
            .functions
            .iter()
            .filter(|function_fact| function_fact.owner != NO_FACT)
        {
            let owner_id = linked_file.first_type_id + function_fact.owner;
            let returned_relation = function_fact.returned_values.iter().find_map(|returned_value| {
                let Expression::Property {
                    object_value,
                    property_name,
                } = file_facts.expression(*returned_value)
                else {
                    return None;
                };

                // take a relation of the method's own object
                let is_own_property = matches!(file_facts.expression(object_value), Expression::OwnObject(_));
                let relation_key = (owner_id, property_name);
                let php_declarations = self.php_declarations.borrow();
                let entity_relation = php_declarations.entity_relations.get(&relation_key);
                entity_relation.filter(|_| is_own_property).copied()
            });

            // keep the relation by the getter's name too
            if let Some(entity_relation) = returned_relation {
                let getter_name = link_index.name_key(function_fact.name);
                let entity_relations = &mut self.php_declarations.borrow_mut().entity_relations;
                entity_relations.insert((owner_id, getter_name), entity_relation);
            }
        }
    }
}

/// Finds the value of an attribute's argument by its name.
fn find_named_argument(
    link_index: &LinkIndex<'_>,
    attribute_fact: &AttributeFact,
    argument_name: &str,
    file_facts: &FileFacts,
) -> Expression {
    let mut argument_values = file_facts.list_values(attribute_fact.argument_list).iter();
    let named_value = argument_values.find_map(|listed_argument| match file_facts.expression(*listed_argument) {
        Expression::NamedArgument {
            argument_name: listed_name,
            argument_value,
        } if link_index.name_table.text(listed_name) == argument_name => Some(argument_value),
        _ => None,
    });
    named_value.map_or(Expression::Unknown, |argument_value| {
        file_facts.expression(argument_value)
    })
}
