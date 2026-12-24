//! Writes and reads the imports, the types with their members, the constants and the attributes of a PHP file.

use super::FactPacker;
use super::packed_values::read_declared_type;
use crate::packed_numbers::FactReader;
use crate::php_syntax::facts::{
    AttributeTarget, DeclaredType, NO_FACT, PhpAttribute, PhpConstant, PhpFileFacts, PhpFunction, PhpImport,
    PhpProperty, PhpType, PhpTypeKind,
};

impl FactPacker<'_> {
    /// Writes what the file declares.
    pub(super) fn write_declarations(&mut self) {
        // write the imports
        let file_facts = self.file_facts;
        self.write_items(&file_facts.imports, |fact_packer, php_import| {
            fact_packer.write_name(php_import.full_name);
            fact_packer.write_name(php_import.local_name);
            fact_packer
                .fact_writer
                .write_flags(&[php_import.is_function_or_constant]);
        });

        // write the types
        self.write_items(&file_facts.types, |fact_packer, php_type| {
            fact_packer.write_name(php_type.name);
            fact_packer.fact_writer.write_number(match php_type.kind {
                PhpTypeKind::Class => 0,
                PhpTypeKind::Interface => 1,
                PhpTypeKind::Trait => 2,
                PhpTypeKind::Enum => 3,
            });
            fact_packer.fact_writer.write_number(php_type.line);
            fact_packer.write_names(&php_type.ancestor_names);
            fact_packer.fact_writer.write_flags(&[php_type.can_write_any_property]);
        });

        // write the functions and the methods
        self.write_items(&file_facts.functions, |fact_packer, php_function| {
            fact_packer.write_name(php_function.name);
            fact_packer.fact_writer.write_id(php_function.owner);
            fact_packer.write_declared_type(php_function.return_type);
            fact_packer.write_items(&php_function.returned_values, |fact_packer, returned_value| {
                fact_packer.write_value_index(*returned_value)
            });
        });

        // write the methods without a body
        self.write_items(&file_facts.abstract_functions, |fact_packer, function_index| {
            fact_packer.fact_writer.write_id(*function_index)
        });

        // write the properties
        self.write_items(&file_facts.properties, |fact_packer, php_property| {
            fact_packer.write_name(php_property.name);
            fact_packer.fact_writer.write_id(php_property.owner);
            fact_packer.write_declared_type(php_property.declared_type);

            // write the values and how the code changes them
            fact_packer.write_value_index(php_property.default_value);
            fact_packer.write_value_index(php_property.assigned_value);
            fact_packer.fact_writer.write_flags(&[
                php_property.is_reassigned,
                php_property.has_added_items,
                php_property.is_set_on_other_object,
                php_property.is_writable_outside,
            ]);
        });

        // write the constants
        self.write_items(&file_facts.constants, |fact_packer, php_constant| {
            fact_packer.write_name(php_constant.name);
            fact_packer.fact_writer.write_id(php_constant.owner);
            fact_packer.write_value_index(php_constant.value);
        });

        // write the attributes, the line of the first request data, the class aliases and the declaring calls
        self.write_items(&file_facts.attributes, |fact_packer, php_attribute| {
            fact_packer.write_attribute(php_attribute)
        });
        self.fact_writer.write_id(file_facts.request_line.unwrap_or(NO_FACT));
        self.write_value_index(file_facts.configured_aliases);
        self.write_items(&file_facts.declaring_calls, |fact_packer, call_value| {
            fact_packer.write_value_index(*call_value)
        });

        // write the relations that the file loads and the properties that it sets on other objects
        self.write_names(&file_facts.loaded_relation_names);
        self.write_names(&file_facts.assigned_relation_names);
        self.write_names(&file_facts.changed_property_names);
    }

    /// Writes an attribute.
    fn write_attribute(&mut self, php_attribute: &PhpAttribute) {
        let (target_number, target_index) = match php_attribute.target {
            AttributeTarget::Type(type_index) => (0, type_index),
            AttributeTarget::Function(function_index) => (1, function_index),
            AttributeTarget::Property(property_index) => (2, property_index),
        };
        self.write_name(php_attribute.class_name);
        self.fact_writer.write_number(target_number);
        self.fact_writer.write_id(target_index);
        self.fact_writer.write_number(php_attribute.line);

        // write the arguments of the attribute
        let argument_values = self.file_facts.list_values(php_attribute.argument_list);
        self.write_items(argument_values, |fact_packer, argument_value| {
            fact_packer.write_value_index(*argument_value)
        });
    }

    /// Writes a declared type.
    pub(super) fn write_declared_type(&mut self, declared_type: DeclaredType) {
        self.fact_writer.write_flags(&[
            declared_type.class_name != NO_FACT,
            declared_type.element_class_name != NO_FACT,
            declared_type.is_number,
            declared_type.is_own_class,
            declared_type.has_no_relations_loaded,
        ]);
        for class_name in [declared_type.class_name, declared_type.element_class_name] {
            if class_name != NO_FACT {
                self.write_name(class_name);
            }
        }
    }
}

/// Reads what a file declares into its facts.
pub(super) fn read_declarations(fact_reader: &mut FactReader<'_>, file_facts: &mut PhpFileFacts) {
    file_facts.imports = fact_reader.read_list(|fact_reader| {
        let (full_name, local_name) = (fact_reader.read_id(), fact_reader.read_id());
        let [is_function_or_constant] = fact_reader.read_flags();
        PhpImport {
            full_name,
            local_name,
            is_function_or_constant,
        }
    });
    file_facts.types = fact_reader.read_list(|fact_reader| PhpType {
        name: fact_reader.read_id(),
        kind: match fact_reader.read_number() {
            0 => PhpTypeKind::Class,
            1 => PhpTypeKind::Interface,
            2 => PhpTypeKind::Trait,
            _ => PhpTypeKind::Enum,
        },
        line: fact_reader.read_number(),
        ancestor_names: fact_reader.read_ids(),
        can_write_any_property: {
            let [can_write_any_property] = fact_reader.read_flags();
            can_write_any_property
        },
    });

    // read the members of the types and the functions
    file_facts.functions = fact_reader.read_list(|fact_reader| PhpFunction {
        name: fact_reader.read_id(),
        owner: fact_reader.read_id(),
        return_type: read_declared_type(fact_reader),
        returned_values: fact_reader.read_ids(),
    });
    file_facts.abstract_functions = fact_reader.read_ids();
    file_facts.properties = fact_reader.read_list(|fact_reader| {
        let (member_name, owner_type) = (fact_reader.read_id(), fact_reader.read_id());
        let declared_type = read_declared_type(fact_reader);
        let (default_value, assigned_value) = (fact_reader.read_id(), fact_reader.read_id());
        let [
            is_reassigned,
            has_added_items,
            is_set_on_other_object,
            is_writable_outside,
        ] = fact_reader.read_flags();
        PhpProperty {
            name: member_name,
            owner: owner_type,
            declared_type,
            default_value,
            assigned_value,
            is_reassigned,
            has_added_items,
            is_set_on_other_object,
            is_writable_outside,
        }
    });
    file_facts.constants = fact_reader.read_list(|fact_reader| PhpConstant {
        name: fact_reader.read_id(),
        owner: fact_reader.read_id(),
        value: fact_reader.read_id(),
    });

    // read the attributes
    let attribute_count = fact_reader.read_count();
    for _ in 0..attribute_count {
        let php_attribute = read_attribute(fact_reader, file_facts);
        file_facts.attributes.push(php_attribute);
    }

    // read the line of the first request data, the class aliases, the declaring calls, the loaded relations and the
    // properties of other objects
    file_facts.request_line = Some(fact_reader.read_id()).filter(|request_line| *request_line != NO_FACT);
    file_facts.configured_aliases = fact_reader.read_id();
    file_facts.declaring_calls = fact_reader.read_ids();
    file_facts.loaded_relation_names = fact_reader.read_ids();
    file_facts.assigned_relation_names = fact_reader.read_ids();
    file_facts.changed_property_names = fact_reader.read_ids();
}

/// Reads an attribute.
fn read_attribute(fact_reader: &mut FactReader<'_>, file_facts: &mut PhpFileFacts) -> PhpAttribute {
    let class_name = fact_reader.read_id();
    let (target_number, target_index) = (fact_reader.read_number(), fact_reader.read_id());
    PhpAttribute {
        class_name,
        target: match target_number {
            0 => AttributeTarget::Type(target_index),
            1 => AttributeTarget::Function(target_index),
            _ => AttributeTarget::Property(target_index),
        },
        line: fact_reader.read_number(),
        argument_list: file_facts.add_list(&fact_reader.read_ids()),
    }
}
