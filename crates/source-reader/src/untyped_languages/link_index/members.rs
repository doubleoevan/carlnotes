//! Finds the members of a class, and the functions and the constants with no class. The program looks for a member in the
//! class itself, then in its traits, its parents and its interfaces.

use super::type_parts::MemberKind;
use super::{LinkIndex, LinkedConstant, LinkedItems, LinkedProperty, LinkedType};
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{TypeKind, to_fact_id};
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::loaded_relations::RelationSetId;
use crate::untyped_languages::name_roles::{ClassRoles, FunctionRoles, MethodRoles};
use crate::untyped_languages::result_safety::RequestDataKind;

/// Limits the types that one lookup visits.
pub const MAXIMUM_VISITED_TYPES: usize = 64;

/// Limits the properties that one list of a type holds.
const MAXIMUM_TYPE_PROPERTIES: usize = 256;

/// Holds the names of a type and of everything that it extends.
#[derive(Debug, Default)]
pub(super) struct TypeNames {
    /// Marks the type, or no type yet.
    pub(super) type_id: Option<u32>,
    /// Lists the keys of the names.
    name_keys: Vec<FactId>,
}

impl LinkIndex<'_> {
    /// Returns the roles of a class.
    pub fn class_roles(&self, class_type: TypeRef) -> ClassRoles {
        match class_type.to_project() {
            Some(type_id) => self
                .linked_type(type_id)
                .map(|linked_type| linked_type.roles)
                .unwrap_or_default(),
            None => class_type.to_outside().map_or_else(ClassRoles::default, |class_name| {
                self.linked_language.outside_class_roles(self, class_name)
            }),
        }
    }

    /// Says whether a class is a listed type or reaches it through what it extends. The name is a key.
    pub fn is_type(&self, class_type: TypeRef, type_name: FactId) -> bool {
        if let Some(class_name) = class_type.to_outside() {
            return self.name_key(class_name) == type_name;
        }
        let Some(type_id) = class_type.to_project() else {
            return false;
        };

        // list the names of the type once, because the checks compare one type with many listed names in a row
        let mut type_names = self.type_names.borrow_mut();
        if type_names.type_id != Some(type_id) {
            type_names.type_id = Some(type_id);
            type_names.name_keys.clear();
            self.add_type_names(type_id, &mut type_names.name_keys);
        }
        type_names.name_keys.contains(&type_name)
    }

    /// Adds the relations that the parents of a serializer load for its rows.
    pub fn add_inherited_relations(&self, resource_id: u32, relation_set_id: RelationSetId) -> RelationSetId {
        let mut joined_relation_set_id = relation_set_id;
        self.visit_type_and_ancestors(resource_id, |type_id, linked_type| {
            // add what the file of each parent sets. the serializer itself brings the set that the caller passed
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
}

impl LinkedItems<'_> {
    /// Finds a method of a type by the key of its name.
    pub fn find_method(&self, type_id: u32, method_name: FactId) -> Option<u32> {
        if method_name == NO_FACT {
            return None;
        }
        self.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            self.find_own_method(visited_type_id, linked_type, method_name)
        })
    }

    /// Finds a method that a type declares itself, in one of its parts.
    pub fn find_own_method(&self, type_id: u32, linked_type: &LinkedType, method_name: FactId) -> Option<u32> {
        let main_method = self.find_main_method(linked_type, method_name);
        main_method.or_else(|| self.find_part_member(type_id, linked_type, MemberKind::Function, method_name))
    }

    /// Finds a method that the main part of a type declares.
    fn find_main_method(&self, linked_type: &LinkedType, method_name: FactId) -> Option<u32> {
        // search the methods by half, because those of one type are in the order of their keys
        let own_names = self.list_own_methods(linked_type);
        let own_index = own_names.partition_point(|own_name| self.name_key(*own_name) < method_name);

        // take the function at that index if it has the name
        let is_searched_method = self.name_key(*own_names.get(own_index)?) == method_name;
        is_searched_method.then_some(linked_type.functions.first_index + own_index as u32)
    }

    /// Finds a method in what a type extends, as `parent::save()` does. The type's own traits don't count.
    pub fn find_inherited_method(&self, type_id: u32, method_name: FactId) -> Option<u32> {
        let type_ancestors = self.list_ancestors(self.linked_type(type_id)?).iter();
        let mut project_ancestors = type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project());

        // leave out the traits, because the ancestors of a type list them too
        project_ancestors.find_map(|ancestor_id| {
            let is_trait = self.linked_type(ancestor_id)?.kind == TypeKind::Trait;
            self.find_method(ancestor_id, method_name).filter(|_| !is_trait)
        })
    }

    /// Says whether a class of the project declares a method itself. A repository can hold a listed library, as an
    /// older site holds its framework, and then the library declares the method. The name is a key.
    pub fn is_project_method(&self, type_id: u32, method_name: FactId) -> bool {
        let is_project_method = self.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            let type_name = self.name_key(linked_type.name);
            if linked_type.name != NO_FACT && self.linked_rules.database_types.contains(&type_name) {
                return Some(false);
            }

            // go on with what the type extends if it does not declare the method
            self.find_own_method(visited_type_id, linked_type, method_name)
                .map(|_| true)
        });
        is_project_method.unwrap_or(true)
    }

    /// Finds a property of a type.
    pub fn find_property(&self, type_id: u32, property_name: FactId) -> Option<LinkedProperty> {
        let property_id = self.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            self.find_own_property(visited_type_id, linked_type, property_name)
        });
        self.linked_properties.get(property_id? as usize).copied()
    }

    /// Finds what the properties of a name keep of what a visitor sent, in a type and in what it extends. A method of
    /// each of them can set the property.
    pub fn find_property_data_kind(
        &self,
        type_id: u32,
        property_name: FactId,
        to_request_data_kind: impl Fn(u32) -> Option<RequestDataKind>,
    ) -> Option<RequestDataKind> {
        self.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            self.find_own_property(visited_type_id, linked_type, property_name)
                .and_then(&to_request_data_kind)
        })
    }

    /// Finds a property that a type declares itself, in one of its parts.
    fn find_own_property(&self, type_id: u32, linked_type: &LinkedType, property_name: FactId) -> Option<u32> {
        let own_properties = self.linked_properties.get(linked_type.properties.item_indexes())?;
        let own_index = own_properties.binary_search_by_key(&property_name, |own_property| own_property.name);
        match own_index {
            Ok(own_index) => Some(linked_type.properties.first_index + to_fact_id(own_index)),
            Err(_) => self.find_part_member(type_id, linked_type, MemberKind::Property, property_name),
        }
    }

    /// Lists the properties of a type and of what it extends, up to a limit. The type's own ones come first.
    pub fn list_properties(&self, type_id: u32) -> Vec<LinkedProperty> {
        let mut type_properties = Vec::new();

        // add all properties of a type or none, because their order changes with the threads that read the files
        self.visit_type_and_ancestors(type_id, |_, linked_type| {
            let own_properties = self.linked_properties.get(linked_type.properties.item_indexes());
            let own_properties = own_properties.unwrap_or_default();
            if type_properties.len() + own_properties.len() <= MAXIMUM_TYPE_PROPERTIES {
                type_properties.extend(own_properties);
            }

            // go on to the next type
            None::<()>
        });
        type_properties
    }

    /// Lists the names of the methods that one part of a type declares itself.
    pub fn list_own_methods(&self, linked_type: &LinkedType) -> &[FactId] {
        self.linked_functions.list_names(linked_type.functions.item_indexes())
    }

    /// Finds a constant of a type.
    pub fn find_class_constant(&self, type_id: u32, constant_name: FactId) -> Option<&LinkedConstant> {
        let constant_id = self.visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
            self.find_own_constant(visited_type_id, linked_type, constant_name)
        });
        self.linked_constant(constant_id?)
    }

    /// Finds a constant that a type declares itself, in one of its parts.
    pub fn find_own_constant(&self, type_id: u32, linked_type: &LinkedType, constant_name: FactId) -> Option<u32> {
        let own_constants = self.linked_constants.get(linked_type.constants.item_indexes())?;
        let own_index = own_constants.binary_search_by_key(&constant_name, |own_constant| own_constant.name);
        match own_index {
            Ok(own_index) => Some(linked_type.constants.first_index + to_fact_id(own_index)),
            Err(_) => self.find_part_member(type_id, linked_type, MemberKind::Constant, constant_name),
        }
    }

    /// Returns the roles of a method by the name that the code writes.
    pub fn find_method_roles(&self, written_name: FactId) -> MethodRoles {
        let name_text = self.name_table.text(written_name);
        self.linked_rules
            .find_method_roles(self.name_key(written_name), name_text)
    }

    /// Returns the roles of a function by the name that the code writes, if some list names the function.
    pub fn find_function_roles(&self, function_name: FactId) -> Option<&FunctionRoles> {
        self.linked_rules.function_roles(self.name_key(function_name))
    }

    /// Says whether some file sets a property of the name on an object or a class other than its own.
    pub fn is_changed_property(&self, property_name: FactId) -> bool {
        self.changed_property_names.contains(&property_name)
    }

    /// Lists the keys of the names of a type, of its ancestors and of the classes outside the selection that they
    /// extend.
    fn add_type_names(&self, type_id: u32, name_keys: &mut Vec<FactId>) {
        self.visit_type_and_ancestors(type_id, |_, linked_type| {
            let own_name = Some(linked_type.name).filter(|own_name| *own_name != NO_FACT);
            let type_ancestors = self.list_ancestors(linked_type).iter();
            let outside_names = type_ancestors.filter_map(|type_ancestor| type_ancestor.to_outside());

            // a type with no name of its own still has the names of its ancestors
            name_keys.extend(
                own_name
                    .into_iter()
                    .chain(outside_names)
                    .map(|type_name| self.name_key(type_name)),
            );

            // go on with the next ancestor
            None::<()>
        });
    }

    /// Lists the functions with no class that a full name stands for, at most one for each file.
    pub fn list_functions(&self, project_id: u32, function_name: FactId) -> Vec<u32> {
        self.declared_functions
            .find_declarations(self.linked_projects, project_id, self.name_key(function_name))
    }

    /// Says whether some function with no class has an own name. The name is a key.
    pub fn has_function_name(&self, function_name: FactId) -> bool {
        self.function_names.contains(&function_name)
    }

    /// Lists the constants with no class of a name in the project, or else in the projects that it requires.
    pub fn list_seen_constants(&self, project_id: u32, constant_name: FactId) -> Vec<u32> {
        self.declared_constants
            .find_seen_declarations(self.linked_projects, project_id, constant_name)
    }

    /// Finds the value of a constant with no class by its full name. The values of several declarations are joined.
    pub fn find_constant_value(&self, project_id: u32, constant_name: FactId) -> Option<KnownValue> {
        let constant_ids = self
            .declared_constants
            .find_declarations(self.linked_projects, project_id, constant_name);

        // join the values of every declaration
        let constant_values = constant_ids
            .iter()
            .filter_map(|constant_id| self.linked_constant(*constant_id))
            .map(|linked_constant| linked_constant.value.clone());
        constant_values.reduce(KnownValue::join_choices)
    }

    /// Lists what a type extends, implements and uses.
    pub fn list_ancestors(&self, linked_type: &LinkedType) -> &[TypeRef] {
        self.linked_ancestors
            .get(linked_type.ancestors.item_indexes())
            .unwrap_or_default()
    }

    /// Visits a type and then what it extends, each type once, in the order in which the program looks for a method. The
    /// first result ends the visit.
    pub fn visit_type_and_ancestors<'index, Found>(
        &'index self,
        type_id: u32,
        mut visit_type: impl FnMut(u32, &'index LinkedType) -> Option<Found>,
    ) -> Option<Found> {
        let mut waiting_types = Vec::new();
        let mut visited_types = Vec::new();
        let mut next_type = type_id;

        // look at each type before the ones that it extends
        for later_type_count in (0..MAXIMUM_VISITED_TYPES).rev() {
            let linked_type = self.linked_type(next_type)?;
            if let Some(found_value) = visit_type(next_type, linked_type) {
                return Some(found_value);
            }
            visited_types.push(next_type);

            // add the ancestors that the loop can still reach, in reverse, because it takes the last type first
            let type_ancestors = self.list_ancestors(linked_type).iter().take(later_type_count).rev();
            waiting_types.extend(type_ancestors.filter_map(|type_ancestor| type_ancestor.to_project()));

            // visit a module once that several others include
            let mut later_types = std::iter::from_fn(|| waiting_types.pop());
            next_type = later_types.find(|later_type| !visited_types.contains(later_type))?;
        }
        None
    }
}
