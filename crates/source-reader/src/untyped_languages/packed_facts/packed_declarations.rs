//! Writes and reads the imports, the types with their members, the constants and the attributes of a file.

use super::FactPacker;
use super::packed_values::read_declared_type;
use crate::packed_numbers::FactReader;
use crate::untyped_languages::facts::{
    AttributeFact, AttributeTarget, ConstantFact, DeclaredType, FileFacts, FunctionFact, ImportFact, NO_FACT,
    PropertyFact, TypeFact, TypeKind,
};

impl FactPacker<'_> {
    /// Writes what the file declares.
    pub(super) fn write_declarations(&mut self) {
        // write the imports
        let file_facts = self.file_facts;
        self.write_items(&file_facts.imports, |fact_packer, import_fact| {
            fact_packer.write_name(import_fact.full_name);
            fact_packer.write_name(import_fact.local_name);
            fact_packer
                .fact_writer
                .write_flags(&[import_fact.is_function_or_constant]);
        });

        // write the types
        self.write_items(&file_facts.types, |fact_packer, type_fact| {
            fact_packer.write_name(type_fact.name);
            fact_packer.fact_writer.write_number(match type_fact.kind {
                TypeKind::Class => 0,
                TypeKind::Interface => 1,
                TypeKind::Trait => 2,
                TypeKind::Enum => 3,
            });
            fact_packer.fact_writer.write_number(type_fact.line);
            fact_packer.write_names(&type_fact.ancestor_names);
            fact_packer.fact_writer.write_flags(&[type_fact.can_write_any_property]);
        });

        // write the functions and the methods
        self.write_items(&file_facts.functions, |fact_packer, function_fact| {
            fact_packer.write_name(function_fact.name);
            fact_packer.fact_writer.write_id(function_fact.owner);
            fact_packer.write_declared_type(function_fact.return_type);
            fact_packer.write_items(&function_fact.returned_values, |fact_packer, returned_value| {
                fact_packer.write_value_index(*returned_value)
            });
        });

        // write the methods without a body and the ones that take any number of arguments
        for function_indexes in [&file_facts.abstract_functions, &file_facts.variadic_functions] {
            self.write_items(function_indexes, |fact_packer, function_index| {
                fact_packer.fact_writer.write_id(*function_index)
            });
        }

        // write the properties
        self.write_items(&file_facts.properties, |fact_packer, property_fact| {
            fact_packer.write_name(property_fact.name);
            fact_packer.fact_writer.write_id(property_fact.owner);
            fact_packer.write_declared_type(property_fact.declared_type);

            // write the values and how the code changes them
            fact_packer.write_value_index(property_fact.default_value);
            fact_packer.write_value_index(property_fact.assigned_value);
            fact_packer.fact_writer.write_flags(&[
                property_fact.is_reassigned,
                property_fact.has_added_items,
                property_fact.is_set_on_other_object,
                property_fact.is_writable_outside,
                property_fact.has_checked_value,
            ]);
        });

        // write the constants
        self.write_items(&file_facts.constants, |fact_packer, constant_fact| {
            fact_packer.write_name(constant_fact.name);
            fact_packer.fact_writer.write_id(constant_fact.owner);
            fact_packer.write_value_index(constant_fact.value);
        });

        // write the attributes, the line of the first request data, the class aliases and the declaring calls
        self.write_items(&file_facts.attributes, |fact_packer, attribute_fact| {
            fact_packer.write_attribute(attribute_fact)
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
    fn write_attribute(&mut self, attribute_fact: &AttributeFact) {
        let (target_number, target_index) = match attribute_fact.target {
            AttributeTarget::Type(type_index) => (0, type_index),
            AttributeTarget::Function(function_index) => (1, function_index),
            AttributeTarget::Property(property_index) => (2, property_index),
        };
        self.write_name(attribute_fact.class_name);
        self.fact_writer.write_number(target_number);
        self.fact_writer.write_id(target_index);
        self.fact_writer.write_number(attribute_fact.line);

        // write the arguments of the attribute
        let argument_values = self.file_facts.list_values(attribute_fact.argument_list);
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
pub(super) fn read_declarations(fact_reader: &mut FactReader<'_>, file_facts: &mut FileFacts) {
    file_facts.imports = fact_reader.read_list(|fact_reader| {
        let (full_name, local_name) = (fact_reader.read_name(), fact_reader.read_name());
        let [is_function_or_constant] = fact_reader.read_flags();
        ImportFact {
            full_name,
            local_name,
            is_function_or_constant,
        }
    });
    file_facts.types = fact_reader.read_list(|fact_reader| TypeFact {
        name: fact_reader.read_name(),
        kind: match fact_reader.read_number() {
            0 => TypeKind::Class,
            1 => TypeKind::Interface,
            2 => TypeKind::Trait,
            _ => TypeKind::Enum,
        },
        line: fact_reader.read_number(),
        ancestor_names: fact_reader.read_names(),
        can_write_any_property: {
            let [can_write_any_property] = fact_reader.read_flags();
            can_write_any_property
        },
    });

    // read the members of the types and the functions
    file_facts.functions = fact_reader.read_list(|fact_reader| FunctionFact {
        name: fact_reader.read_name(),
        owner: fact_reader.read_id(),
        return_type: read_declared_type(fact_reader),
        returned_values: fact_reader.read_ids(),
    });
    file_facts.abstract_functions = fact_reader.read_ids();
    file_facts.variadic_functions = fact_reader.read_ids();
    file_facts.properties = fact_reader.read_list(|fact_reader| {
        let (member_name, owner_type) = (fact_reader.read_name(), fact_reader.read_id());
        let declared_type = read_declared_type(fact_reader);
        let (default_value, assigned_value) = (fact_reader.read_id(), fact_reader.read_id());
        let [
            is_reassigned,
            has_added_items,
            is_set_on_other_object,
            is_writable_outside,
            has_checked_value,
        ] = fact_reader.read_flags();
        PropertyFact {
            name: member_name,
            owner: owner_type,
            declared_type,
            default_value,
            assigned_value,
            is_reassigned,
            has_added_items,
            is_set_on_other_object,
            is_writable_outside,
            has_checked_value,
        }
    });
    file_facts.constants = fact_reader.read_list(|fact_reader| ConstantFact {
        name: fact_reader.read_name(),
        owner: fact_reader.read_id(),
        value: fact_reader.read_id(),
    });

    // read the attributes
    let attribute_count = fact_reader.read_count();
    for _ in 0..attribute_count {
        let attribute_fact = read_attribute(fact_reader, file_facts);
        file_facts.attributes.push(attribute_fact);
    }

    // read the line of the first request data, the class aliases, the declaring calls, the loaded relations and the
    // properties of other objects
    file_facts.request_line = Some(fact_reader.read_id()).filter(|request_line| *request_line != NO_FACT);
    file_facts.configured_aliases = fact_reader.read_id();
    file_facts.declaring_calls = fact_reader.read_ids();
    file_facts.loaded_relation_names = fact_reader.read_names();
    file_facts.assigned_relation_names = fact_reader.read_names();
    file_facts.changed_property_names = fact_reader.read_names();
}

/// Reads an attribute.
fn read_attribute(fact_reader: &mut FactReader<'_>, file_facts: &mut FileFacts) -> AttributeFact {
    let class_name = fact_reader.read_name();
    let (target_number, target_index) = (fact_reader.read_number(), fact_reader.read_id());
    AttributeFact {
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
