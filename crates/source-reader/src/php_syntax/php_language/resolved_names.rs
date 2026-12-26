//! Finds the classes that the declarations of PHP name once every file is added: what stands behind a facade, and which
//! entity a repository reads.

use std::collections::HashMap;

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::php_language::php_declarations::FacadeAccessor;
use crate::php_syntax::written_names::TABLE_CLASS_END;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::TypeKind;
use crate::untyped_languages::link_index::{LinkIndex, LinkedType, MAXIMUM_VISITED_TYPES};
use crate::untyped_languages::name_roles::ClassRoles;

/// Holds the entities and their repositories, each by the type of the other one.
#[derive(Default)]
struct RepositoryClasses {
    /// Finds the repository that an entity names by the entity's type.
    entity_repositories: HashMap<u32, TypeRef>,
    /// Finds the entity whose rows a repository reads by the repository's type.
    repository_entities: HashMap<u32, TypeRef>,
}

impl PhpLanguage<'_> {
    /// Finds the classes of every waiting name.
    pub(super) fn resolve_waiting_names(&self, link_index: &mut LinkIndex<'_>) {
        // take the names out of the declarations, because the search for a class reads the declarations too
        let mut php_declarations = self.php_declarations.borrow_mut();
        php_declarations.declared_aliases.sort_declarations();
        php_declarations.declared_bindings.sort_declarations();
        let waiting_names = std::mem::take(&mut php_declarations.waiting_names);
        drop(php_declarations);

        // find what the types extend before the tables and the repositories, which go by the roles of their types
        link_index.resolve_types();
        let table_classes = list_table_classes(link_index);
        let facade_classes = self.find_facade_classes(link_index, waiting_names.facade_accessors);

        // find the entities of the repositories and the other way round
        let repository_classes = self.find_repository_classes(
            link_index,
            waiting_names.entity_repositories,
            waiting_names.repository_entities,
        );

        // keep the classes for the link of the files
        let mut php_declarations = self.php_declarations.borrow_mut();
        php_declarations.table_classes = table_classes;
        php_declarations.facade_classes = facade_classes;
        php_declarations.entity_repositories = repository_classes.entity_repositories;
        php_declarations.repository_entities = repository_classes.repository_entities;
    }

    /// Finds the class behind each facade by the facade's type.
    fn find_facade_classes(
        &self,
        link_index: &LinkIndex<'_>,
        facade_accessors: Vec<(u32, FacadeAccessor)>,
    ) -> HashMap<u32, TypeRef> {
        let to_facade_class = |(facade_id, facade_accessor)| {
            // read the name of the class, or the name that a container binds to it
            let class_name = match facade_accessor {
                FacadeAccessor::ClassName(class_name) => Some(class_name),
                FacadeAccessor::BindingName(binding_name) => {
                    self.find_bound_class_name(link_index, facade_id, binding_name)
                }
            };

            // find the class from the file of the facade
            let facade_class = class_name.map_or(TypeRef::NONE, |class_name| {
                self.find_class_in_type_file(link_index, facade_id, class_name)
            });
            (facade_id, facade_class)
        };
        facade_accessors.into_iter().map(to_facade_class).collect()
    }

    /// Finds the repository of each entity and the entity of each repository.
    fn find_repository_classes(
        &self,
        link_index: &LinkIndex<'_>,
        named_repositories: Vec<(u32, FactId)>,
        named_entities: Vec<(u32, FactId)>,
    ) -> RepositoryClasses {
        let mut repository_classes = RepositoryClasses::default();
        let repository_entities = &mut repository_classes.repository_entities;

        // find the repository that each entity names
        for (entity_id, repository_name) in named_repositories {
            let repository_class = self.find_class_in_type_file(link_index, entity_id, repository_name);
            repository_classes
                .entity_repositories
                .insert(entity_id, repository_class);

            // let a repository that several entities name read the rows of none
            if let Some(repository_id) = repository_class.to_project() {
                add_single_class(repository_entities, repository_id, entity_id);
            }
        }

        // take the entity that each repository names. an interface stands for the only model that implements it
        let single_classes = find_single_implementations(link_index);
        for (repository_id, entity_name) in named_entities {
            let entity_class = self.find_class_in_type_file(link_index, repository_id, entity_name);
            let model_class = entity_class
                .to_project()
                .and_then(|type_id| single_classes.get(&type_id));

            // store the model, or the entity itself if it is no such interface
            repository_entities.insert(repository_id, model_class.copied().unwrap_or(entity_class));
        }

        // keep the entity for the interface too, because the code asks for the repository by its interface
        for (interface_id, single_class) in single_classes {
            let repository_id = single_class.to_project();
            let entity_class = repository_id.and_then(|type_id| repository_entities.get(&type_id).copied());
            if let Some(entity_class) = entity_class {
                repository_entities.insert(interface_id, entity_class);
            }
        }

        repository_classes
    }

    /// Finds what a class name stands for in the file of a type.
    pub(super) fn find_class_in_type_file(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        class_name: FactId,
    ) -> TypeRef {
        let type_file = link_index
            .linked_type(type_id)
            .and_then(|linked_type| link_index.linked_file(linked_type.file_id));
        type_file.map_or(TypeRef::NONE, |type_file| {
            link_index.find_class(type_file.project_id, class_name).class
        })
    }

    /// Finds the full name of the class that a container binds to a name. Bindings of several classes leave the name
    /// with none.
    fn find_bound_class_name(
        &self,
        link_index: &LinkIndex<'_>,
        facade_id: u32,
        binding_name: FactId,
    ) -> Option<FactId> {
        let facade_file = link_index
            .linked_type(facade_id)
            .and_then(|linked_type| link_index.linked_file(linked_type.file_id))?;
        let bound_classes = self.php_declarations.borrow().declared_bindings.find_declarations(
            link_index.linked_projects,
            facade_file.project_id,
            binding_name,
        );

        // take the first class
        let (first_name, other_names) = bound_classes.split_first()?;
        let class_text = link_index.name_table.text(*first_name);

        // check that several bindings of one name agree
        let is_one_class = other_names
            .iter()
            .all(|other_name| link_index.name_table.text(*other_name).eq_ignore_ascii_case(class_text));
        is_one_class.then_some(*first_name)
    }
}

/// Finds the class of each table by the table's name, such as `Orders` for `OrdersTable`. A name that several classes
/// have stands for none of them.
fn list_table_classes(link_index: &LinkIndex<'_>) -> HashMap<FactId, TypeRef> {
    let mut table_classes = HashMap::new();
    for (type_id, linked_type) in link_index.list_types() {
        if !linked_type.roles.has(ClassRoles::TABLE_CLASS) {
            continue;
        }

        // skip a table whose name no file writes
        let class_text = link_index.own_name(linked_type.name);
        let table_text = class_text.strip_suffix(TABLE_CLASS_END).unwrap_or(class_text);
        let Some(table_name) = link_index.name_table.find(table_text) else {
            continue;
        };

        add_single_class(&mut table_classes, table_name, type_id);
    }
    table_classes
}

/// Finds the only model or the only repository of a package that implements each interface. An interface that
/// several of them implement stands for none.
fn find_single_implementations(link_index: &LinkIndex<'_>) -> HashMap<u32, TypeRef> {
    let mut single_classes = HashMap::new();
    for (type_id, linked_type) in link_index.list_types() {
        let is_class = linked_type.kind == TypeKind::Class;
        if !is_class || !linked_type.roles.has(ClassRoles::MODEL.join(ClassRoles::QUERY)) {
            continue;
        }

        // count the class for each interface that it implements and for what the interfaces extend
        let mut interface_ids: Vec<u32> = list_interfaces(link_index, linked_type).collect();
        for interface_index in 0..MAXIMUM_VISITED_TYPES {
            let Some(interface_id) = interface_ids.get(interface_index).copied() else {
                break;
            };
            add_single_class(&mut single_classes, interface_id, type_id);

            // add what the interface extends
            if let Some(interface_type) = link_index.linked_type(interface_id) {
                let remaining_interface_count = MAXIMUM_VISITED_TYPES.saturating_sub(interface_ids.len());
                interface_ids.extend(list_interfaces(link_index, interface_type).take(remaining_interface_count));
            }
        }
    }
    single_classes
}

/// Lists the interfaces among the names that a type extends.
fn list_interfaces(link_index: &LinkIndex<'_>, linked_type: &LinkedType) -> impl Iterator<Item = u32> {
    let type_ancestors = link_index.list_ancestors(linked_type).iter();
    let ancestor_ids = type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project());
    ancestor_ids.filter(|ancestor_id| {
        let ancestor_type = link_index.linked_type(*ancestor_id);
        ancestor_type.is_some_and(|ancestor_type| ancestor_type.kind == TypeKind::Interface)
    })
}

/// Adds the class that a table's name, an interface or a repository leads to. A second class leaves it with none.
fn add_single_class(single_classes: &mut HashMap<u32, TypeRef>, lookup_id: u32, type_id: u32) {
    let added_class = TypeRef::project(type_id);
    let single_class = single_classes.entry(lookup_id).or_insert(added_class);
    if *single_class != added_class {
        *single_class = TypeRef::NONE;
    }
}
