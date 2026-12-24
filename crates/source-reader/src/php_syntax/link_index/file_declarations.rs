//! Adds what one PHP file declares to the index: its types with their members, its functions and its constants.

use super::{ItemRange, LinkIndex, LinkedConstant, LinkedFile, LinkedFunction, LinkedProperty, LinkedType};
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{PhpExpression, PhpFileFacts, to_fact_id};
use crate::php_syntax::known_values::KnownValue;
use crate::php_syntax::loaded_relations::{LOADED_RELATIONS_PROPERTY, NO_RELATIONS_LOADED, RelationSetId};
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::value_types::ValueType;
use crate::php_syntax::written_names::to_last_part;

/// Names the method in which a facade names the class behind it.
const ACCESSOR_METHOD: &str = "getfacadeaccessor";

/// Names the method in which a repository of a package names its model.
const MODEL_METHOD: &str = "model";

/// Starts the name of a model's local scope.
const SCOPE_START: &str = "scope";

impl LinkIndex<'_> {
    /// Adds everything that a file declares.
    pub(super) fn add_declarations(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        // add the types first, because each member goes to its type
        self.add_types(linked_file, file_facts);
        self.add_functions(linked_file, file_facts);
        self.add_properties(linked_file, file_facts);
        self.add_constants(linked_file, file_facts);

        // read what the file says about its types and about other classes
        self.add_attributes(linked_file, file_facts);
        self.add_relation_getters(linked_file, file_facts);
        self.add_named_classes(linked_file, file_facts);
    }

    /// Adds the types of a file with the names that they extend.
    fn add_types(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        for (type_id, php_type) in (linked_file.first_type_id..).zip(&file_facts.types) {
            let lower_name = self.intern_lower_name(php_type.name);
            self.declared_types
                .add_declaration(lower_name, linked_file.project_id, linked_file.file_id, type_id);

            // keep the names of what the type extends until every file is added
            let ancestor_range = ItemRange {
                first_index: to_fact_id(self.waiting_names.ancestor_names.len()),
                item_count: u16::try_from(php_type.ancestor_names.len()).unwrap_or(u16::MAX),
            };
            self.waiting_names.ancestor_names.extend(&php_type.ancestor_names);
            self.linked_types.push(LinkedType {
                name: php_type.name,
                file_id: linked_file.file_id,
                kind: php_type.kind,
                roles: ClassRoles::default(),
                relation_set_id: NO_RELATIONS_LOADED,
                functions: ItemRange::default(),
                properties: ItemRange::default(),
                constants: ItemRange::default(),
                ancestors: ancestor_range,
            });
        }
    }

    /// Lists the functions of a file in the order of the index: by their type and then by their name in lower case.
    pub fn order_functions(&self, file_facts: &PhpFileFacts) -> Vec<u32> {
        order_members(&file_facts.functions, |php_function| {
            (php_function.owner, self.lower_name(php_function.name))
        })
    }

    /// Adds the functions and the methods of a file.
    fn add_functions(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        for php_function in &file_facts.functions {
            self.intern_lower_name(php_function.name);
        }
        for (function_id, function_index) in (linked_file.first_function_id..).zip(self.order_functions(file_facts)) {
            let php_function = &file_facts.functions[function_index as usize];
            let lower_name = self.lower_name(php_function.name);
            self.linked_functions.push(LinkedFunction {
                name: php_function.name,
                result_type: ValueType::PENDING,
                has_fixed_result: false,
            });
            if file_facts.abstract_functions.binary_search(&function_index).is_ok() {
                self.abstract_functions.insert(function_id);
            }

            // keep a function with no class by its full name, and the last part of the name too
            if php_function.owner == NO_FACT {
                self.declared_functions.add_declaration(
                    lower_name,
                    linked_file.project_id,
                    linked_file.file_id,
                    function_id,
                );
                let own_name = to_last_part(self.name_table.text(lower_name)).to_owned();
                let own_name = self.name_table.intern(&own_name);
                self.function_names.insert(own_name);
                continue;
            }

            // add a method to its type
            let owner_id = linked_file.first_type_id + php_function.owner;
            self.linked_types[owner_id as usize].functions.add(function_id);
            if self.name_table.text(lower_name) == ACCESSOR_METHOD {
                self.waiting_names
                    .add_facade_accessor(owner_id, &php_function.returned_values, file_facts);
            }

            // read the class that `model()` returns, as `Order::class` or as a text
            if self.name_table.text(lower_name) == MODEL_METHOD
                && let [model_value] = php_function.returned_values[..]
                && let PhpExpression::ClassName(model_name) | PhpExpression::Text(model_name) =
                    file_facts.expression(model_value)
            {
                self.waiting_names.repository_entities.push((owner_id, model_name));
            }

            // keep the rest of a local scope's name, such as `open` for `scopeOpen`, because a query calls the scope by
            // it
            let called_name = self.name_table.text(lower_name).strip_prefix(SCOPE_START);
            if let Some(called_name) = called_name.filter(|called_name| !called_name.is_empty()) {
                let called_name = called_name.to_owned();
                let called_name = self.name_table.intern(&called_name);
                self.scope_names.insert(called_name, lower_name);
            }
        }
    }

    /// Lists the properties of a file in the order of the index: by their type and then by their name.
    pub fn order_properties(file_facts: &PhpFileFacts) -> Vec<u32> {
        order_members(&file_facts.properties, |php_property| {
            (php_property.owner, php_property.name)
        })
    }

    /// Adds the properties of a file.
    fn add_properties(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        for (property_id, property_index) in (linked_file.first_property_id..).zip(Self::order_properties(file_facts)) {
            let php_property = file_facts.properties[property_index as usize];
            self.linked_properties.push(LinkedProperty {
                name: php_property.name,
                value_type: ValueType::PENDING,
                has_fixed_value: None,
            });

            // skip a property that stands outside every type
            if php_property.owner == NO_FACT {
                continue;
            }
            let owner_id = (linked_file.first_type_id + php_property.owner) as usize;
            self.linked_types[owner_id].properties.add(property_id);

            // read the relations of `protected $with = ['customer'];`, which loads them with every row
            if self.name_table.text(php_property.name) == LOADED_RELATIONS_PROPERTY {
                let relation_set_id = self.read_loaded_relation_names(php_property.default_value, file_facts);
                self.linked_types[owner_id].relation_set_id = relation_set_id;
            }
        }
    }

    /// Reads the relations that an array of texts names.
    fn read_loaded_relation_names(&self, array_value: FactId, file_facts: &PhpFileFacts) -> RelationSetId {
        let PhpExpression::Array(value_list) = file_facts.expression(array_value) else {
            return NO_RELATIONS_LOADED;
        };

        // read each text among the array's keys and values
        let relation_names = file_facts.list_values(value_list).iter().filter_map(|name_value| {
            let PhpExpression::Text(relation_name) = file_facts.expression(*name_value) else {
                return None;
            };
            Some(self.name_table.text(relation_name))
        });

        // keep the set of the names
        self.loaded_relations
            .add_relation_names(NO_RELATIONS_LOADED, relation_names)
    }

    /// Lists the constants of a file in the order of the index: by their type and then by their name.
    pub fn order_constants(file_facts: &PhpFileFacts) -> Vec<u32> {
        order_members(&file_facts.constants, |php_constant| {
            (php_constant.owner, php_constant.name)
        })
    }

    /// Adds the constants of a file.
    fn add_constants(&mut self, linked_file: LinkedFile<'_>, file_facts: &PhpFileFacts) {
        for (constant_id, constant_index) in (linked_file.first_constant_id..).zip(Self::order_constants(file_facts)) {
            let php_constant = file_facts.constants[constant_index as usize];
            self.linked_constants.push(LinkedConstant {
                name: php_constant.name,
                value: KnownValue::Pending,
            });
            if php_constant.owner == NO_FACT {
                self.declared_constants.add_declaration(
                    php_constant.name,
                    linked_file.project_id,
                    linked_file.file_id,
                    constant_id,
                );
                continue;
            }

            // add a constant of a class to its type
            let owner_id = linked_file.first_type_id + php_constant.owner;
            self.linked_types[owner_id as usize].constants.add(constant_id);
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
