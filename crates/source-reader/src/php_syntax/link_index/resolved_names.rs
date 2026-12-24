//! Finds the classes that the declarations name once every file is added: what a type extends, what stands behind a
//! facade, and which entity a repository reads.

use std::collections::HashMap;

use super::members::MAXIMUM_VISITED_TYPES;
use super::{LinkIndex, LinkedType};
use crate::name_table::FactId;
use crate::php_syntax::facts::{PhpExpression, PhpFileFacts, PhpTypeKind};
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::written_names::{NAME_SEPARATOR, TABLE_CLASS_END};
use crate::type_ref::TypeRef;

/// Limits the passes over the types that give each one the roles of what it extends. Each pass reaches at least one
/// more level of parents, and a longer chain of parents is rare.
const MAXIMUM_ROLE_PASSES: usize = 32;

/// Says what the accessor of a facade returns.
#[derive(Clone, Copy, Debug)]
enum FacadeAccessor {
    /// Names the class behind the facade.
    ClassName(FactId),
    /// Holds the name that a container binds to the class.
    BindingName(FactId),
}

/// Holds the class names of the declarations until every file is added.
#[derive(Debug, Default)]
pub(super) struct WaitingNames {
    /// Lists what the types extend, type by type.
    pub ancestor_names: Vec<FactId>,
    /// Lists what the accessors of the facades return, each with the facade's type.
    facade_accessors: Vec<(u32, FacadeAccessor)>,
    /// Lists the repository that each entity names, with the entity's type.
    pub entity_repositories: Vec<(u32, FactId)>,
    /// Lists the entity or the model that each repository names, with the repository's type.
    pub repository_entities: Vec<(u32, FactId)>,
}

impl WaitingNames {
    /// Adds what the accessor of a facade returns.
    pub fn add_facade_accessor(&mut self, facade_id: u32, returned_values: &[FactId], file_facts: &PhpFileFacts) {
        let facade_accessor = match returned_values {
            [returned_value] => match file_facts.expression(*returned_value) {
                PhpExpression::ClassName(class_name) => FacadeAccessor::ClassName(class_name),
                PhpExpression::Text(binding_name) => FacadeAccessor::BindingName(binding_name),
                _ => return,
            },
            _ => return,
        };
        self.facade_accessors.push((facade_id, facade_accessor));
    }
}

impl LinkIndex<'_> {
    /// Finds the classes of every waiting name.
    pub(super) fn resolve_waiting_names(&mut self) {
        let waiting_names = std::mem::take(&mut self.waiting_names);
        self.resolve_ancestors(&waiting_names.ancestor_names);
        self.set_type_roles();
        self.table_classes = self.list_table_classes();

        // find the class behind each facade
        for (facade_id, facade_accessor) in waiting_names.facade_accessors {
            let class_name = match facade_accessor {
                FacadeAccessor::ClassName(class_name) => Some(class_name),
                FacadeAccessor::BindingName(binding_name) => self.find_bound_class_name(facade_id, binding_name),
            };
            let class_type = class_name.map_or(TypeRef::NONE, |class_name| {
                self.find_class_in_type_file(facade_id, class_name)
            });
            self.facade_classes.insert(facade_id, class_type);
        }

        // find the repository of each entity and the entity of each repository. a repository that several entities name
        // reads the rows of none
        for (entity_id, repository_name) in waiting_names.entity_repositories {
            let repository_class = self.find_class_in_type_file(entity_id, repository_name);
            self.entity_repositories.insert(entity_id, repository_class);
            if let Some(repository_id) = repository_class.to_project() {
                add_single_class(&mut self.repository_entities, repository_id, entity_id);
            }
        }

        // take the entity that each repository names. an interface stands for the only model that implements it
        let single_classes = self.find_single_implementations();
        for (repository_id, entity_name) in waiting_names.repository_entities {
            let entity_class = self.find_class_in_type_file(repository_id, entity_name);
            let model_class = entity_class
                .to_project()
                .and_then(|type_id| single_classes.get(&type_id));

            // store the model, or the entity itself if it is no such interface
            self.repository_entities
                .insert(repository_id, model_class.copied().unwrap_or(entity_class));
        }

        // keep the entity for the interface too, because the code asks for the repository by its interface
        for (interface_id, single_class) in single_classes {
            let repository_id = single_class.to_project();
            if let Some(entity_class) = repository_id.and_then(|type_id| self.repository_entities.get(&type_id)) {
                self.repository_entities.insert(interface_id, *entity_class);
            }
        }
    }

    /// Finds the class of each table by the table's name, such as `Orders` for `OrdersTable`. A name that several
    /// classes have stands for none of them.
    fn list_table_classes(&self) -> HashMap<FactId, TypeRef> {
        let mut table_classes = HashMap::new();
        for (type_id, linked_type) in (0..).zip(&self.linked_types) {
            if !linked_type.roles.has(ClassRoles::TABLE_CLASS) {
                continue;
            }

            // skip a table whose name no file writes
            let class_text = self.own_name(linked_type.name);
            let table_text = class_text.strip_suffix(TABLE_CLASS_END).unwrap_or(class_text);
            let Some(table_name) = self.name_table.find(table_text) else {
                continue;
            };

            add_single_class(&mut table_classes, table_name, type_id);
        }
        table_classes
    }

    /// Finds the only model or the only repository of a package that implements each interface. An interface that
    /// several of them implement stands for none.
    fn find_single_implementations(&self) -> HashMap<u32, TypeRef> {
        let mut single_classes = HashMap::new();
        for (type_id, linked_type) in (0..).zip(&self.linked_types) {
            let is_class = linked_type.kind == PhpTypeKind::Class;
            if !is_class || !linked_type.roles.has(ClassRoles::MODEL.join(ClassRoles::QUERY)) {
                continue;
            }

            // count the class for each interface that it implements and for what the interfaces extend
            let mut interface_ids: Vec<u32> = self.list_interfaces(linked_type).collect();
            for interface_index in 0..MAXIMUM_VISITED_TYPES {
                let Some(interface_id) = interface_ids.get(interface_index).copied() else {
                    break;
                };
                add_single_class(&mut single_classes, interface_id, type_id);

                // add what the interface extends
                if let Some(interface_type) = self.linked_type(interface_id) {
                    let remaining_interface_count = MAXIMUM_VISITED_TYPES.saturating_sub(interface_ids.len());
                    interface_ids.extend(self.list_interfaces(interface_type).take(remaining_interface_count));
                }
            }
        }
        single_classes
    }

    /// Lists the interfaces among the names that a type extends.
    fn list_interfaces(&self, linked_type: &LinkedType) -> impl Iterator<Item = u32> {
        let type_ancestors = self.list_ancestors(linked_type).iter();
        let ancestor_ids = type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project());
        ancestor_ids.filter(|ancestor_id| {
            let ancestor_type = self.linked_type(*ancestor_id);
            ancestor_type.is_some_and(|ancestor_type| ancestor_type.kind == PhpTypeKind::Interface)
        })
    }

    /// Finds the classes that the types extend.
    fn resolve_ancestors(&mut self, ancestor_names: &[FactId]) {
        let mut type_ancestors = Vec::with_capacity(ancestor_names.len());
        for linked_type in &self.linked_types {
            let project_id = self
                .linked_file(linked_type.file_id)
                .map_or(u32::MAX, |linked_file| linked_file.project_id);

            // find the class of each name from the type's own project
            let has_namespace = self.name_table.text(linked_type.name).contains(NAME_SEPARATOR);
            let type_ancestor_names = &ancestor_names[linked_type.ancestors.item_indexes()];
            type_ancestors.extend(type_ancestor_names.iter().map(|ancestor_name| {
                let ancestor_class = self.find_class(project_id, *ancestor_name).class;
                let registered_parent = self.linked_rules.registered_parent(self.lower_name(*ancestor_name));

                // take the parent that the framework registers for `use Model;` in a plugin of October
                match registered_parent {
                    Some(parent_name) if has_namespace && ancestor_class == TypeRef::outside(*ancestor_name) => {
                        TypeRef::outside(parent_name)
                    }
                    _ => ancestor_class,
                }
            }));
        }
        self.linked_ancestors = type_ancestors;
    }

    /// Gives each type the roles of its own name and of everything that it extends.
    fn set_type_roles(&mut self) {
        // give the listed roles to the types that a framework in the repository declares itself
        for type_index in 0..self.linked_types.len() {
            let type_name = self.lower_name(self.linked_types[type_index].name);
            let listed_roles = self.linked_rules.class_roles(type_name);
            let linked_type = &mut self.linked_types[type_index];
            linked_type.roles = linked_type.roles.join(listed_roles);
        }

        // go over the types again until no type gets a new role
        for _ in 0..MAXIMUM_ROLE_PASSES {
            let mut has_role_change = false;
            for type_index in 0..self.linked_types.len() {
                let linked_type = &self.linked_types[type_index];
                let own_roles = linked_type.roles;

                // add the roles of what the type extends
                let ancestor_roles = self
                    .list_ancestors(linked_type)
                    .iter()
                    .map(|type_ancestor| self.class_roles(*type_ancestor));
                let joined_roles = ancestor_roles.fold(own_roles, ClassRoles::join);

                // stop if no role changed. an ancestor that comes later in the file order needs another pass
                has_role_change |= joined_roles != own_roles;
                self.linked_types[type_index].roles = joined_roles;
            }
            if !has_role_change {
                break;
            }
        }
    }

    /// Finds what a class name stands for in the file of a type.
    fn find_class_in_type_file(&self, type_id: u32, class_name: FactId) -> TypeRef {
        let type_file = self
            .linked_type(type_id)
            .and_then(|linked_type| self.linked_file(linked_type.file_id));
        type_file.map_or(TypeRef::NONE, |type_file| {
            self.find_class(type_file.project_id, class_name).class
        })
    }

    /// Finds the full name of the class that a container binds to a name. Bindings of several classes leave the name
    /// with none.
    fn find_bound_class_name(&self, facade_id: u32, binding_name: FactId) -> Option<FactId> {
        let facade_file = self
            .linked_type(facade_id)
            .and_then(|linked_type| self.linked_file(linked_type.file_id))?;
        let bound_classes =
            self.declared_bindings
                .find_declarations(self.composer_projects, facade_file.project_id, binding_name);

        // take the first class
        let (first_name, other_names) = bound_classes.split_first()?;
        let class_text = self.name_table.text(*first_name);

        // check that several bindings of one name agree
        let is_one_class = other_names
            .iter()
            .all(|other_name| self.name_table.text(*other_name).eq_ignore_ascii_case(class_text));
        is_one_class.then_some(*first_name)
    }
}

/// Adds the class that a table's name, an interface or a repository leads to. A second class leaves it with none.
fn add_single_class(single_classes: &mut HashMap<u32, TypeRef>, lookup_id: u32, type_id: u32) {
    let added_class = TypeRef::project(type_id);
    let single_class = single_classes.entry(lookup_id).or_insert(added_class);
    if *single_class != added_class {
        *single_class = TypeRef::NONE;
    }
}
