//! Adds the types with their members, the functions and the constants of one file to the index.

use super::{ItemRange, LinkedConstant, LinkedFile, LinkedItems, LinkedProperty, LinkedType};
use crate::name_table::{FactId, NO_FACT};
use crate::untyped_languages::facts::{FileFacts, to_fact_id};
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::loaded_relations::NO_RELATIONS_LOADED;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::name_words::to_last_part;
use crate::untyped_languages::value_types::ValueType;

impl LinkedItems<'_> {
    /// Adds everything that a file declares.
    pub(super) fn add_declarations(&mut self, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        // add the types first, because each member goes to its type
        self.add_types(linked_file, file_facts);
        self.add_functions(linked_file, file_facts);
        self.add_properties(linked_file, file_facts);
        self.add_constants(linked_file, file_facts);
    }

    /// Adds the types of a file with the names that they extend.
    fn add_types(&mut self, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for (type_id, type_fact) in (linked_file.first_type_id..).zip(&file_facts.types) {
            let name_key = self.intern_name_key(type_fact.name);
            self.declared_types
                .add_declaration(name_key, linked_file.project_id, linked_file.file_id, type_id);

            // keep the names of what the type extends until every file is added
            let ancestor_range = ItemRange {
                first_index: to_fact_id(self.ancestor_names.len()),
                item_count: u16::try_from(type_fact.ancestor_names.len()).unwrap_or(u16::MAX),
            };
            self.ancestor_names.extend(&type_fact.ancestor_names);
            self.linked_types.push(LinkedType {
                name: type_fact.name,
                file_id: linked_file.file_id,
                kind: type_fact.kind,
                has_other_parts: false,
                roles: ClassRoles::default(),
                relation_set_id: NO_RELATIONS_LOADED,
                functions: ItemRange::default(),
                properties: ItemRange::default(),
                constants: ItemRange::default(),
                ancestors: ancestor_range,
            });
        }
    }

    /// Lists the functions of a file by their ids in the index, each with its index in the file.
    pub fn list_function_ids(
        &self,
        linked_file: LinkedFile<'_>,
        file_facts: &FileFacts,
    ) -> impl Iterator<Item = (u32, FactId)> + use<> {
        (linked_file.first_function_id..).zip(self.order_functions(file_facts))
    }

    /// Lists the functions of a file in the order of the index, by their type and then by the key of their name.
    pub fn order_functions(&self, file_facts: &FileFacts) -> Vec<u32> {
        order_members(&file_facts.functions, |function_fact| {
            (function_fact.owner, self.name_key(function_fact.name))
        })
    }

    /// Adds the functions and the methods of a file.
    fn add_functions(&mut self, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for function_fact in &file_facts.functions {
            self.intern_name_key(function_fact.name);
        }

        // add the functions of each type in the order of their keys
        for (function_id, function_index) in self.list_function_ids(linked_file, file_facts) {
            let function_fact = &file_facts.functions[function_index as usize];
            let name_key = self.name_key(function_fact.name);
            self.linked_functions.add_function(function_fact.name);
            if file_facts.abstract_functions.binary_search(&function_index).is_ok() {
                self.abstract_functions.insert(function_id);
            }

            // keep a function with no class by its full name, and the last part of the name too
            if function_fact.owner == NO_FACT {
                self.declared_functions.add_declaration(
                    name_key,
                    linked_file.project_id,
                    linked_file.file_id,
                    function_id,
                );
                let own_name = to_last_part(self.name_table.text(name_key)).to_owned();
                let own_name = self.name_table.intern(&own_name);
                self.function_names.insert(own_name);
                continue;
            }

            // add a method to its type
            let owner_id = linked_file.first_type_id + function_fact.owner;
            self.linked_types[owner_id as usize].functions.add_item(function_id);
        }
    }

    /// Lists the properties of a file in the order of the index: by their type and then by their name.
    pub fn order_properties(file_facts: &FileFacts) -> Vec<u32> {
        order_members(&file_facts.properties, |property_fact| {
            (property_fact.owner, property_fact.name)
        })
    }

    /// Adds the properties of a file.
    fn add_properties(&mut self, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for (property_id, property_index) in (linked_file.first_property_id..).zip(Self::order_properties(file_facts)) {
            let property_fact = file_facts.properties[property_index as usize];
            self.linked_properties.push(LinkedProperty {
                name: property_fact.name,
                value_type: ValueType::PENDING,
                has_fixed_value: None,
            });

            // skip a property that stands outside every type
            if property_fact.owner == NO_FACT {
                continue;
            }
            let owner_id = (linked_file.first_type_id + property_fact.owner) as usize;
            self.linked_types[owner_id].properties.add_item(property_id);
        }
    }

    /// Lists the constants of a file in the order of the index: by their type and then by their name.
    pub fn order_constants(file_facts: &FileFacts) -> Vec<u32> {
        order_members(&file_facts.constants, |constant_fact| {
            (constant_fact.owner, constant_fact.name)
        })
    }

    /// Adds the constants of a file.
    fn add_constants(&mut self, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for (constant_id, constant_index) in (linked_file.first_constant_id..).zip(Self::order_constants(file_facts)) {
            let constant_fact = file_facts.constants[constant_index as usize];
            self.linked_constants.push(LinkedConstant {
                name: constant_fact.name,
                value: KnownValue::Pending,
            });
            if constant_fact.owner == NO_FACT {
                self.declared_constants.add_declaration(
                    constant_fact.name,
                    linked_file.project_id,
                    linked_file.file_id,
                    constant_id,
                );
                continue;
            }

            // add a constant of a class to its type
            let owner_id = linked_file.first_type_id + constant_fact.owner;
            self.linked_types[owner_id as usize].constants.add_item(constant_id);
        }
    }
}

/// Lists the indexes of a file's members by their type, then by their name and then by their order in the file.
fn order_members<Member>(type_members: &[Member], to_owner_and_name: impl Fn(&Member) -> (u32, FactId)) -> Vec<u32> {
    let mut member_indexes: Vec<u32> = (0..to_fact_id(type_members.len())).collect();
    member_indexes.sort_unstable_by_key(|member_index| {
        let (owner_type, member_name) = to_owner_and_name(&type_members[*member_index as usize]);
        (owner_type, member_name, *member_index)
    });
    member_indexes
}
