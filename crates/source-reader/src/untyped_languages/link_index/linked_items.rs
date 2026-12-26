//! Holds the files, the types, the functions, the properties and the constants of the link index.

use std::ops::Range;

use super::LinkedItems;
use crate::name_table::FactId;
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::facts::{TypeKind, to_fact_id};
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::loaded_relations::RelationSetId;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::result_safety::{RequestDataProperties, SafeFunctionResults};
use crate::untyped_languages::value_types::ValueType;

/// Holds one file of the read. A file's items follow each other in each list of the index.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFile<'read> {
    /// Holds the file's path.
    pub path: &'read str,
    /// Marks the file by its index in the path order.
    pub file_id: FileId,
    /// Marks the project that the file belongs to.
    pub project_id: u32,
    /// Marks the first type.
    pub first_type_id: u32,
    /// Marks the first function.
    pub first_function_id: u32,
    /// Marks the first property.
    pub first_property_id: u32,
    /// Marks the first constant.
    pub first_constant_id: u32,
    /// Marks the relations that the rows of the file's declared types bring: every one that the file loads anywhere.
    pub declared_relation_set_id: RelationSetId,
    /// Marks the relations that every row of the file brings, because the code sets them itself.
    pub assigned_relation_set_id: RelationSetId,
}

/// Holds a class, an interface, a trait or an enum of the read.
#[derive(Clone, Debug)]
pub struct LinkedType {
    /// Holds the full name, or none for an anonymous class.
    pub name: FactId,
    /// Marks the type's file.
    pub file_id: FileId,
    /// Says what the type is.
    pub kind: TypeKind,
    /// Says whether other files add members to the type.
    pub(super) has_other_parts: bool,
    /// Holds the roles of the type and of everything that it extends.
    pub roles: ClassRoles,
    /// Marks the relations that every row of a model brings with it.
    pub relation_set_id: RelationSetId,
    /// Marks the type's functions, in the order of the keys of their names.
    pub(super) functions: ItemRange,
    /// Marks the type's properties, in the order of their names.
    pub(super) properties: ItemRange,
    /// Marks the type's constants, in the order of their names.
    pub(super) constants: ItemRange,
    /// Marks the traits, the parents and the interfaces, in the order in which the program looks for a method.
    pub(super) ancestors: ItemRange,
}

/// Holds a function or a method of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFunction {
    /// Holds a function's full name or a method's own name.
    pub name: FactId,
    /// Holds the type of the result.
    pub result_type: ValueType,
    /// Says whether the function returns a number or fixed values alone.
    pub has_fixed_result: bool,
}

/// Holds a property of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedProperty {
    /// Names the property.
    pub name: FactId,
    /// Holds the type of the value.
    pub value_type: ValueType,
    /// Says whether the property is a number or the class gives it fixed values alone. A round of `resolve_values` that
    /// can't say it yet leaves it open.
    pub has_fixed_value: Option<bool>,
}

/// Holds a constant of the read.
#[derive(Clone, Debug)]
pub struct LinkedConstant {
    /// Holds a global constant's full name or a class constant's own name.
    pub name: FactId,
    /// Holds what the link knows about the value.
    pub value: KnownValue,
}

/// Holds what one round of `resolve_values` read from a file, by the indexes of the items in the link's lists.
#[derive(Debug, Default)]
pub struct FileValues {
    /// Lists the types of the functions' results and says whether the results are fixed.
    pub results: Vec<(u32, ValueType, bool)>,
    /// Finds the functions whose results are safe for a Security check.
    pub safe_results: SafeFunctionResults,
    /// Finds the properties that keep what a visitor sent.
    pub request_data_properties: RequestDataProperties,
    /// Lists the types of the properties and says whether their values are fixed.
    pub properties: Vec<(u32, ValueType, Option<bool>)>,
    /// Lists the values of the constants.
    pub constants: Vec<(u32, KnownValue)>,
}

/// Marks a run of members or ancestors in one of the index's lists. A full-size read holds four of them for each of
/// half a million types, so a run takes six bytes.
#[derive(Clone, Copy, Debug, Default)]
#[repr(Rust, packed(2))]
pub(super) struct ItemRange {
    /// Marks the first one.
    pub(super) first_index: u32,
    /// Counts them.
    pub(super) item_count: u16,
}

impl ItemRange {
    /// Returns the indexes of the run.
    pub(super) fn item_indexes(self) -> Range<usize> {
        let first_index = self.first_index as usize;
        first_index..first_index + usize::from(self.item_count)
    }

    /// Adds the item that the list takes next. The items of one run follow each other.
    pub(super) fn add_item(&mut self, next_index: u32) {
        if self.item_count == 0 {
            self.first_index = next_index;
        }
        self.item_count = self.item_count.saturating_add(1);
    }
}

impl<'read> LinkedItems<'read> {
    /// Puts the declared names in order once every file is added.
    pub(super) fn sort_declared_names(&mut self) {
        for declared_names in [
            &mut self.declared_types,
            &mut self.declared_functions,
            &mut self.declared_constants,
        ] {
            declared_names.sort_declarations();
        }

        // look again for each name that was missing, because a later file can have declared it
        self.name_keys.forget_missing_names();
    }

    /// Lists every type of the read with its index.
    pub fn list_types(&self) -> impl Iterator<Item = (u32, &LinkedType)> {
        (0..).zip(&self.linked_types)
    }

    /// Lists the types that a file declares, each with its index.
    pub fn list_file_types(&self, linked_file: LinkedFile<'_>) -> impl Iterator<Item = (u32, &LinkedType)> {
        let first_type_id = linked_file.first_type_id;
        let later_types = self.linked_types.get(first_type_id as usize..).unwrap_or_default();
        let file_types = later_types
            .iter()
            .take_while(move |linked_type| linked_type.file_id == linked_file.file_id);
        (first_type_id..).zip(file_types)
    }

    /// Adds roles to a type and to its other parts.
    pub fn add_type_roles(&mut self, type_id: u32, class_roles: ClassRoles) {
        let part_ids = self.type_parts.list_joined_types(type_id).iter().copied();
        for part_id in [type_id].into_iter().chain(part_ids) {
            if let Some(linked_type) = self.linked_types.get_mut(part_id as usize) {
                linked_type.roles = linked_type.roles.join(class_roles);
            }
        }
    }

    /// Sets the relations that every row of a type brings.
    pub fn set_type_relations(&mut self, type_id: u32, relation_set_id: RelationSetId) {
        if let Some(linked_type) = self.linked_types.get_mut(type_id as usize) {
            linked_type.relation_set_id = relation_set_id;
        }
    }

    /// Marks a project that loads every relation of its rows ahead of the first read.
    pub fn add_eager_project(&mut self, project_id: u32) {
        self.eager_projects.insert(project_id);
    }

    /// Returns a file of the read.
    pub fn linked_file(&self, file_id: FileId) -> Option<LinkedFile<'read>> {
        self.linked_files.get(file_id as usize).copied()
    }

    /// Returns a type of the read.
    pub fn linked_type(&self, type_id: u32) -> Option<&LinkedType> {
        self.linked_types.get(type_id as usize)
    }

    /// Returns a function of the read.
    pub fn linked_function(&self, function_id: u32) -> Option<LinkedFunction> {
        self.linked_functions.find_function(function_id)
    }

    /// Returns a constant of the read.
    pub fn linked_constant(&self, constant_id: u32) -> Option<&LinkedConstant> {
        self.linked_constants.get(constant_id as usize)
    }

    /// Returns the path of the file that declares a type. A type that no single file stands for has none.
    pub fn type_path(&self, type_id: u32) -> Option<&'read str> {
        let linked_type = self
            .linked_type(type_id)
            .filter(|_| !self.type_parts.is_shared_type(type_id))?;
        self.linked_file(linked_type.file_id)
            .map(|linked_file| linked_file.path)
    }

    /// Returns the file that declares a function.
    pub fn function_file(&self, function_id: u32) -> Option<LinkedFile<'read>> {
        self.find_declaring_file(function_id, |linked_file| linked_file.first_function_id)
    }

    /// Returns the path of the file that declares a function.
    pub fn function_path(&self, function_id: u32) -> Option<&'read str> {
        self.function_file(function_id)
            .map(|declaring_file| declaring_file.path)
    }

    /// Returns the file that declares a constant.
    pub fn constant_file(&self, constant_id: u32) -> Option<LinkedFile<'read>> {
        self.find_declaring_file(constant_id, |linked_file| linked_file.first_constant_id)
    }

    /// Finds the file of an item by where the items of each file start.
    fn find_declaring_file(
        &self,
        item_id: u32,
        to_first_id: impl Fn(&LinkedFile<'read>) -> u32,
    ) -> Option<LinkedFile<'read>> {
        let next_file_index = self
            .linked_files
            .partition_point(|linked_file| to_first_id(linked_file) <= item_id);
        self.linked_files.get(next_file_index.checked_sub(1)?).copied()
    }

    /// Lists every selected path in order, in and outside the read.
    pub fn list_selected_paths(&self) -> &'read [&'read str] {
        self.selected_paths
    }

    /// Returns the selected path that equals a path.
    pub fn find_path(&self, file_path: &str) -> Option<&'read str> {
        let path_index = self.selected_paths.binary_search(&file_path).ok()?;
        self.selected_paths.get(path_index).copied()
    }

    /// Finds a file of the read by its path.
    pub fn find_file(&self, file_path: &str) -> Option<FileId> {
        let file_index = self
            .linked_files
            .binary_search_by(|linked_file| linked_file.path.cmp(file_path));
        file_index.ok().map(to_fact_id)
    }

    /// Says whether a project loads every relation of its rows ahead of the first read.
    pub fn has_eager_loading(&self, project_id: u32) -> bool {
        self.eager_projects.contains(&project_id)
    }

    /// Sets the types and the values that a round read from a file.
    pub fn set_file_values(&mut self, file_values: FileValues) {
        for (function_id, result_type, has_fixed_result) in file_values.results {
            self.linked_functions
                .set_function_result(function_id, result_type, has_fixed_result);
        }

        // set what the Security checks know about the results and the properties
        self.safe_results.extend(file_values.safe_results);
        self.request_data_properties.extend(file_values.request_data_properties);

        // set the types and the values of the properties
        for (property_id, value_type, has_fixed_value) in file_values.properties {
            let linked_property = &mut self.linked_properties[property_id as usize];
            linked_property.value_type = value_type;
            linked_property.has_fixed_value = has_fixed_value;
        }

        // set the values of the constants
        for (constant_id, constant_value) in file_values.constants {
            self.linked_constants[constant_id as usize].value = constant_value;
        }
    }
}
