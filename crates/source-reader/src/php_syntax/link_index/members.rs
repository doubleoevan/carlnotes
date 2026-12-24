//! Finds the members of a class, and the functions and the constants with no class. PHP looks for a member in the class
//! itself, then in its traits, its parents and its interfaces.

use super::{EntityRelation, LinkIndex, LinkedConstant, LinkedProperty, LinkedType};
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::PhpTypeKind;
use crate::php_syntax::known_values::KnownValue;
use crate::php_syntax::loaded_relations::RelationSetId;
use crate::php_syntax::name_roles::{ClassRoles, FunctionRoles, MethodRoles};
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::type_ref::TypeRef;

/// Limits the types that one lookup visits.
pub(super) const MAXIMUM_VISITED_TYPES: usize = 64;

impl LinkIndex<'_> {
    /// Finds a method of a type by its name in lower case.
    pub fn find_method(&self, type_id: u32, method_name: FactId) -> Option<u32> {
        if method_name == NO_FACT {
            return None;
        }
        self.visit_type_and_ancestors(type_id, |_, linked_type| self.find_own_method(linked_type, method_name))
    }

    /// Finds a method that a type declares itself.
    fn find_own_method(&self, linked_type: &LinkedType, method_name: FactId) -> Option<u32> {
        // search the methods by half, because those of one type are in the order of their names in lower case
        let own_functions = self.linked_functions.get(linked_type.functions.item_indexes())?;
        let own_index = own_functions.partition_point(|own_function| self.lower_name(own_function.name) < method_name);

        // take the function at that index if it has the name
        let own_function = own_functions.get(own_index)?;
        let is_searched_method = self.lower_name(own_function.name) == method_name;
        is_searched_method.then_some(linked_type.functions.first_index + own_index as u32)
    }

    /// Finds a method in what a type extends, as `parent::save()` does. The type's own traits don't count.
    pub fn find_inherited_method(&self, type_id: u32, method_name: FactId) -> Option<u32> {
        let type_ancestors = self.list_ancestors(self.linked_type(type_id)?).iter();
        let mut project_ancestors = type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project());

        // leave out the traits, because the ancestors of a type list them too
        project_ancestors.find_map(|ancestor_id| {
            let is_trait = self.linked_type(ancestor_id)?.kind == PhpTypeKind::Trait;
            self.find_method(ancestor_id, method_name).filter(|_| !is_trait)
        })
    }

    /// Says whether a class of the project declares a method itself. A repository can hold a listed library, as an
    /// older site holds its CodeIgniter, and then the library declares the method. The name is in lower case.
    pub fn is_project_method(&self, type_id: u32, method_name: FactId) -> bool {
        let is_project_method = self.visit_type_and_ancestors(type_id, |_, linked_type| {
            let type_name = self.lower_name(linked_type.name);
            if linked_type.name != NO_FACT && self.linked_rules.database_types.contains(&type_name) {
                return Some(false);
            }

            // go on with what the type extends if it does not declare the method
            self.find_own_method(linked_type, method_name).map(|_| true)
        });
        is_project_method.unwrap_or(true)
    }

    /// Finds the method of a local scope by the name that a query calls it by, in lower case.
    pub fn find_scope(&self, type_id: u32, called_name: FactId) -> Option<u32> {
        let named_scope = self
            .scope_names
            .get(&called_name)
            .and_then(|scope_name| self.find_method(type_id, *scope_name));

        // look for a method that has the called name itself and an attribute that marks it as a scope
        named_scope.or_else(|| {
            let marked_scope = self
                .find_method(type_id, called_name)
                .filter(|_| !self.marked_scopes.is_empty());
            marked_scope.filter(|function_id| self.marked_scopes.contains(function_id))
        })
    }

    /// Finds a property of a type.
    pub fn find_property(&self, type_id: u32, property_name: FactId) -> Option<LinkedProperty> {
        self.visit_type_and_ancestors(type_id, |_, linked_type| {
            let own_properties = self.linked_properties.get(linked_type.properties.item_indexes())?;
            let own_index = own_properties.binary_search_by_key(&property_name, |own_property| own_property.name);
            own_properties.get(own_index.ok()?).copied()
        })
    }

    /// Finds a constant of a type.
    pub fn find_class_constant(&self, type_id: u32, constant_name: FactId) -> Option<&LinkedConstant> {
        self.visit_type_and_ancestors(type_id, |_, linked_type| {
            let own_constants = self.linked_constants.get(linked_type.constants.item_indexes())?;
            let own_index = own_constants.binary_search_by_key(&constant_name, |own_constant| own_constant.name);
            own_constants.get(own_index.ok()?)
        })
    }

    /// Finds the relation that a property or a getter of an entity leads to. A getter's name is in lower case.
    pub fn find_entity_relation(&self, type_id: u32, member_name: FactId) -> Option<EntityRelation> {
        if self.entity_relations.is_empty() {
            return None;
        }
        self.visit_type_and_ancestors(type_id, |visited_type_id, _| {
            self.entity_relations.get(&(visited_type_id, member_name)).copied()
        })
    }

    /// Finds the class behind a facade.
    pub fn find_facade_class(&self, type_id: u32) -> TypeRef {
        let facade_class = self.visit_type_and_ancestors(type_id, |visited_type_id, _| {
            self.facade_classes.get(&visited_type_id).copied()
        });
        facade_class.unwrap_or(TypeRef::NONE)
    }

    /// Finds the class of a table by the table's name. A plugin's name can stand before a dot, as in `Shop.Orders`.
    pub fn find_table_class(&self, table_text: &str) -> Option<TypeRef> {
        let own_text = table_text.rsplit_once('.').map_or(table_text, |(_, own_text)| own_text);
        let table_class = self.table_classes.get(&self.name_table.find(own_text)?);
        table_class.copied().filter(|table_class| !table_class.is_none())
    }

    /// Finds the entity whose rows a repository reads.
    pub fn find_repository_entity(&self, type_id: u32) -> TypeRef {
        let repository_entity = self.visit_type_and_ancestors(type_id, |visited_type_id, _| {
            self.repository_entities.get(&visited_type_id).copied()
        });
        repository_entity.unwrap_or(TypeRef::NONE)
    }

    /// Finds the repository that an entity names.
    pub fn find_entity_repository(&self, type_id: u32) -> TypeRef {
        let entity_repository = self.entity_repositories.get(&type_id);
        entity_repository.copied().unwrap_or(TypeRef::NONE)
    }

    /// Returns the roles of a method by the name that the code writes.
    pub fn find_method_roles(&self, written_name: FactId) -> MethodRoles {
        self.linked_rules.method_roles(self.lower_name(written_name))
    }

    /// Returns the roles of a function by the name that the code writes, if some list names the function.
    pub fn find_function_roles(&self, function_name: FactId) -> Option<&FunctionRoles> {
        self.linked_rules.function_roles(self.lower_name(function_name))
    }

    /// Says whether some file sets a property of the name on an object or a class other than its own.
    pub fn is_changed_property(&self, property_name: FactId) -> bool {
        self.changed_property_names.contains(&property_name)
    }

    /// Returns the roles of a class.
    pub fn class_roles(&self, class_type: TypeRef) -> ClassRoles {
        match class_type.to_project() {
            Some(type_id) => self
                .linked_type(type_id)
                .map(|linked_type| linked_type.roles)
                .unwrap_or_default(),
            None => class_type.to_outside().map_or_else(ClassRoles::default, |class_name| {
                self.linked_rules.class_roles(self.lower_name(class_name))
            }),
        }
    }

    /// Says whether a class is a listed type or reaches it through what it extends. The name is in lower case.
    pub fn is_type(&self, class_type: TypeRef, type_name: FactId) -> bool {
        if let Some(class_name) = class_type.to_outside() {
            return self.lower_name(class_name) == type_name;
        }
        let Some(type_id) = class_type.to_project() else {
            return false;
        };

        // compare the names of the type, of its ancestors and of the classes outside the selection that they extend
        let find_type_name = |_, linked_type: &LinkedType| {
            let is_own_name = linked_type.name != NO_FACT && self.lower_name(linked_type.name) == type_name;

            // look for the name among the classes outside the selection
            let mut type_ancestors = self.list_ancestors(linked_type).iter();
            let has_named_ancestor = type_ancestors.any(|type_ancestor| {
                let outside_name = type_ancestor.to_outside();
                outside_name.is_some_and(|outside_name| self.lower_name(outside_name) == type_name)
            });

            // stop at the first type that has the name
            (is_own_name || has_named_ancestor).then_some(())
        };
        self.visit_type_and_ancestors(type_id, find_type_name).is_some()
    }

    /// Lists the functions with no class that a full name stands for, at most one for each file.
    pub fn list_functions(&self, project_id: u32, function_name: FactId) -> Vec<u32> {
        self.declared_functions
            .find_declarations(self.composer_projects, project_id, self.lower_name(function_name))
    }

    /// Lists the functions with no class that a call can reach. PHP looks in the namespace around the code before the
    /// global one.
    pub fn list_called_functions(&self, project_id: u32, function_name: FactId, namespace_name: FactId) -> Vec<u32> {
        if namespace_name != NO_FACT && self.function_names.contains(&self.lower_name(function_name)) {
            let namespace_text = self.name_table.text(namespace_name);
            let function_text = self.name_table.text(function_name);
            let full_name = self.find_lower_name(&format!("{namespace_text}{NAME_SEPARATOR}{function_text}"));

            // prefer the function of the namespace to a global one
            let own_functions =
                self.declared_functions
                    .find_declarations(self.composer_projects, project_id, full_name);

            // return the function of the namespace if the read has one
            if !own_functions.is_empty() {
                return own_functions;
            }
        }
        self.list_functions(project_id, function_name)
    }

    /// Finds the value of a constant with no class. The values of several declarations are joined.
    pub fn find_constant(&self, project_id: u32, constant_name: FactId, namespace_name: FactId) -> KnownValue {
        let find_indexes = |full_name| {
            self.declared_constants
                .find_declarations(self.composer_projects, project_id, full_name)
        };

        // look in the namespace around the code before the global one
        let mut constant_indexes = Vec::new();
        if namespace_name != NO_FACT {
            let namespace_text = self.name_table.text(namespace_name);
            let constant_text = self.name_table.text(constant_name);

            // look for the constant of the namespace first
            let full_name = self
                .name_table
                .find(&format!("{namespace_text}{NAME_SEPARATOR}{constant_text}"));
            constant_indexes = full_name.map(find_indexes).unwrap_or_default();
        }

        // look for a global constant if the namespace has none
        if constant_indexes.is_empty() {
            constant_indexes = find_indexes(constant_name);
        }
        let mut constant_values = constant_indexes
            .iter()
            .filter_map(|constant_index| self.linked_constants.get(*constant_index as usize))
            .map(|linked_constant| linked_constant.value.clone());

        // join the values of every declaration
        let first_value = constant_values.next().unwrap_or_default();
        constant_values.fold(first_value, KnownValue::join_choices)
    }

    /// Lists what a type extends, implements and uses.
    pub(super) fn list_ancestors(&self, linked_type: &LinkedType) -> &[TypeRef] {
        self.linked_ancestors
            .get(linked_type.ancestors.item_indexes())
            .unwrap_or_default()
    }

    /// Adds the relations that the parents of an API resource load for its rows.
    pub fn add_inherited_relations(&self, resource_id: u32, relation_set_id: RelationSetId) -> RelationSetId {
        let mut joined_relation_set_id = relation_set_id;
        self.visit_type_and_ancestors(resource_id, |type_id, linked_type| {
            // add what the file of each parent sets. the resource itself brings the set that the caller passed
            let parent_file = self.linked_file(linked_type.file_id).filter(|_| type_id != resource_id);
            if let Some(parent_file) = parent_file {
                joined_relation_set_id = self
                    .loaded_relations
                    .add_relation_set(joined_relation_set_id, parent_file.assigned_relation_set_id);
            }

            // go on to the next parent
            None::<()>
        });
        joined_relation_set_id
    }

    /// Visits a type and then what it extends, in the order in which PHP looks for a method. The first result ends the
    /// visit.
    pub(super) fn visit_type_and_ancestors<'index, Found>(
        &'index self,
        type_id: u32,
        mut visit_type: impl FnMut(u32, &'index LinkedType) -> Option<Found>,
    ) -> Option<Found> {
        let mut waiting_types = vec![type_id];
        for _ in 0..MAXIMUM_VISITED_TYPES {
            let next_type = waiting_types.pop()?;
            let linked_type = self.linked_type(next_type)?;
            if let Some(found_value) = visit_type(next_type, linked_type) {
                return Some(found_value);
            }

            // add the ancestors in reverse, because the loop takes the last type first
            let type_ancestors = self.list_ancestors(linked_type).iter().rev();
            waiting_types.extend(type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project()));
        }
        None
    }
}
