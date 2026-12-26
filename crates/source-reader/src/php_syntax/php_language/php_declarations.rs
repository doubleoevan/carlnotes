//! Holds what the PHP files of a read declare beside their types and members.

use std::collections::{HashMap, HashSet};

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::php_language::PhpLanguage;
use crate::type_ref::TypeRef;
use crate::untyped_languages::declared_names::DeclaredNames;
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::loaded_relations::{LOADED_RELATIONS_PROPERTY, NO_RELATIONS_LOADED, RelationSetId};

/// Names the method in which a facade names the class behind it.
const ACCESSOR_METHOD: &str = "getfacadeaccessor";

/// Names the method in which a repository of a package names its model.
const MODEL_METHOD: &str = "model";

/// Starts the name of a model's local scope.
const SCOPE_START: &str = "scope";

/// Says what the accessor of a facade returns.
#[derive(Clone, Copy, Debug)]
pub(super) enum FacadeAccessor {
    /// Names the class behind the facade.
    ClassName(FactId),
    /// Holds the name that a container binds to the class.
    BindingName(FactId),
}

/// Holds a relation that a property of an entity declares.
#[derive(Clone, Copy, Debug)]
pub(super) struct EntityRelation {
    /// Names the property.
    pub property_name: FactId,
    /// Names the class of the related rows.
    pub class_name: FactId,
    /// Says whether the relation leads to many rows.
    pub has_many_rows: bool,
    /// Says whether the rows come with their owner.
    pub has_eager_loading: bool,
}

/// Holds what the files declare beside their types and members.
#[derive(Clone, Debug, Default)]
pub(super) struct PhpDeclarations {
    /// Finds the full name of a class by the key of its alias.
    pub declared_aliases: DeclaredNames,
    /// Finds the full name of a class by the name that a container binds to it.
    pub declared_bindings: DeclaredNames,
    /// Finds the method of a local scope by the name that a query calls it by. Both are keys.
    pub scope_names: HashMap<FactId, FactId>,
    /// Holds the methods that an attribute marks as a local scope.
    pub marked_scopes: HashSet<u32>,
    /// Finds a relation of an entity by the entity's type and the name of a property or of its getter.
    pub entity_relations: HashMap<(u32, FactId), EntityRelation>,
    /// Finds the repository that an entity names by the entity's type.
    pub entity_repositories: HashMap<u32, TypeRef>,
    /// Finds the entity whose rows a repository reads by the repository's type.
    pub repository_entities: HashMap<u32, TypeRef>,
    /// Finds the class behind a facade by the facade's type.
    pub facade_classes: HashMap<u32, TypeRef>,
    /// Finds the class of a table by the table's name, or none if several classes have the name.
    pub table_classes: HashMap<FactId, TypeRef>,
    /// Holds the names whose classes can only be found once every file is added.
    pub waiting_names: WaitingNames,
}

/// Holds the class names of the declarations until every file is added.
#[derive(Clone, Debug, Default)]
pub(super) struct WaitingNames {
    /// Lists what the accessors of the facades return, each with the facade's type.
    pub facade_accessors: Vec<(u32, FacadeAccessor)>,
    /// Lists the repository that each entity names, with the entity's type.
    pub entity_repositories: Vec<(u32, FactId)>,
    /// Lists the entity or the model that each repository names, with the repository's type.
    pub repository_entities: Vec<(u32, FactId)>,
}

impl WaitingNames {
    /// Adds what the accessor of a facade returns.
    pub fn add_facade_accessor(&mut self, facade_id: u32, returned_values: &[FactId], file_facts: &FileFacts) {
        let facade_accessor = match returned_values {
            [returned_value] => match file_facts.expression(*returned_value) {
                Expression::ClassName(class_name) => FacadeAccessor::ClassName(class_name),
                Expression::Text(binding_name) => FacadeAccessor::BindingName(binding_name),
                _ => return,
            },
            _ => return,
        };
        self.facade_accessors.push((facade_id, facade_accessor));
    }
}

impl PhpLanguage<'_> {
    /// Keeps what the methods of a file's types say: the class behind a facade, the model of a repository and the local
    /// scopes.
    pub(super) fn add_methods(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        let PhpDeclarations {
            waiting_names,
            scope_names,
            ..
        } = &mut *self.php_declarations.borrow_mut();
        for function_fact in &file_facts.functions {
            if function_fact.owner == NO_FACT {
                continue;
            }

            // read the class that the accessor of a facade returns
            let owner_id = linked_file.first_type_id + function_fact.owner;
            let method_key = link_index.name_key(function_fact.name);
            if link_index.name_table.text(method_key) == ACCESSOR_METHOD {
                waiting_names.add_facade_accessor(owner_id, &function_fact.returned_values, file_facts);
            }

            // read the class that `model()` returns, as `Order::class` or as a text
            if link_index.name_table.text(method_key) == MODEL_METHOD
                && let [model_value] = function_fact.returned_values[..]
                && let Expression::ClassName(model_name) | Expression::Text(model_name) =
                    file_facts.expression(model_value)
            {
                waiting_names.repository_entities.push((owner_id, model_name));
            }

            // keep the rest of a local scope's name, such as `open` for `scopeOpen`, because a query calls the scope by
            // it
            let called_name = link_index.name_table.text(method_key).strip_prefix(SCOPE_START);
            if let Some(called_name) = called_name.filter(|called_name| !called_name.is_empty()) {
                let called_name = called_name.to_owned();
                let called_name = link_index.name_table.intern(&called_name);
                scope_names.insert(called_name, method_key);
            }
        }
    }

    /// Reads the relations of `protected $with = ['customer'];`, which loads them with every row.
    pub(super) fn add_loaded_relations(
        &self,
        link_index: &mut LinkIndex<'_>,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) {
        for property_fact in &file_facts.properties {
            let property_text = link_index.name_table.text(property_fact.name);
            if property_fact.owner == NO_FACT || property_text != LOADED_RELATIONS_PROPERTY {
                continue;
            }

            // keep the relations with the model
            let relation_set_id = self.read_loaded_relation_names(link_index, property_fact.default_value, file_facts);
            link_index.set_type_relations(linked_file.first_type_id + property_fact.owner, relation_set_id);
        }
    }

    /// Reads the relations that an array of texts names.
    fn read_loaded_relation_names(
        &self,
        link_index: &LinkIndex<'_>,
        array_value: FactId,
        file_facts: &FileFacts,
    ) -> RelationSetId {
        let Expression::Array(value_list) = file_facts.expression(array_value) else {
            return NO_RELATIONS_LOADED;
        };

        // read each text among the array's keys and values
        let relation_names = file_facts.list_values(value_list).iter().filter_map(|name_value| {
            let Expression::Text(relation_name) = file_facts.expression(*name_value) else {
                return None;
            };
            Some(link_index.name_table.text(relation_name))
        });

        // keep the set of the names
        link_index
            .loaded_relations
            .add_relation_names(NO_RELATIONS_LOADED, relation_names)
    }
}
