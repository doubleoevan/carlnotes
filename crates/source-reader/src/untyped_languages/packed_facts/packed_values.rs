//! Writes and reads the values of a file.

use super::FactPacker;
use crate::packed_numbers::FactReader;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, DeclaredType, Expression, FactId, FileFacts, NO_FACT, ParameterKey, UNKNOWN_EXPRESSION,
};

/// Counts the bits of a value's first number that say what the value is. The bits above them hold a number that
/// belongs to the kind, such as the count of its items.
const KIND_BITS: u32 = 5;

/// Marks a value that other code passes. Its detail is zero for the variable of a template.
const PASSED_VALUE_KIND: u32 = 31;

/// Marks a parameter that the callers pass by its index.
const INDEXED_PARAMETER: u32 = 1;

/// Marks a parameter that the callers pass by its label.
const LABELED_PARAMETER: u32 = 2;

impl FactPacker<'_> {
    /// Writes a value as its kind, its names and the distances back to the values that it is made of.
    pub(super) fn write_value(&mut self, old_index: FactId) {
        let new_index = self.kept_values.values.new_index(old_index);
        match self.file_facts.expression(old_index) {
            // write the values that are made of no other value
            Expression::Unknown => self.write_value_kind(0, 0),
            Expression::Constant => self.write_value_kind(1, 0),
            Expression::RequestValue { has_server_keys } => self.write_value_kind(2, u32::from(has_server_keys)),
            Expression::OwnFolder => self.write_value_kind(3, 0),
            Expression::OwnPath => self.write_value_kind(4, 0),
            Expression::Text(text_id) => self.write_name_value(5, text_id),
            Expression::ClassName(class_name) => self.write_name_value(6, class_name),
            Expression::OwnObject(type_id) => self.write_id_value(7, type_id),
            Expression::OwnClass(type_id) => self.write_id_value(8, type_id),
            Expression::ParentClass(type_id) => self.write_id_value(9, type_id),
            Expression::Closure(context_id) => {
                self.write_id_value(10, self.kept_values.contexts.new_index(context_id));
            }

            // write the values that take a second number
            Expression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                self.write_value_kind(11, parameter_index);
                self.fact_writer
                    .write_id(self.kept_values.contexts.new_index(context_id));
            }

            // write a declared type and a constant's name after the kind
            Expression::Typed(declared_type) => {
                self.write_value_kind(12, 0);
                self.write_declared_type(declared_type);
            }
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                self.write_name_value(13, constant_name);
                self.write_namespace(namespace_name);
            }

            // write the values that are made of one other value
            Expression::Query {
                query_text,
                is_unlimited_query,
                has_condition,
            } => {
                let query_marks = u32::from(is_unlimited_query) | u32::from(has_condition) << 1;
                self.write_value_kind(14, query_marks);
                self.write_distance(new_index, query_text);
            }
            Expression::Address {
                address_text,
                has_fixed_host,
            } => self.write_inner_value(15, has_fixed_host, new_index, address_text),
            Expression::Element(value_list) => self.write_inner_value(16, false, new_index, value_list),
            Expression::ItemOf(value_list) => self.write_inner_value(17, false, new_index, value_list),
            Expression::KeyOf(list_value) => self.write_inner_value(18, false, new_index, list_value),
            Expression::Spread(list_value) => self.write_inner_value(19, false, new_index, list_value),
            Expression::ClassConstant {
                class_value,
                constant_name,
            } => self.write_named_inner_value(20, new_index, class_value, constant_name),
            Expression::Property {
                object_value,
                property_name,
            } => self.write_named_inner_value(21, new_index, object_value, property_name),
            Expression::NamedArgument {
                argument_name,
                argument_value,
            } => self.write_named_inner_value(22, new_index, argument_value, argument_name),

            // write the values that are made of two other values
            Expression::AppendedList {
                earlier_list,
                added_item,
            } => {
                self.write_inner_value(23, false, new_index, earlier_list);
                self.write_distance(new_index, added_item);
            }
            Expression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                self.write_inner_value(24, false, new_index, earlier_value);
                self.write_distance(new_index, changing_call);
            }

            // write the values that are made of a list
            Expression::Joined(list_value) => self.write_list_value(25, new_index, list_value),
            Expression::Choice(item_list) => self.write_list_value(26, new_index, item_list),
            Expression::Array(list_value) => self.write_list_value(27, new_index, list_value),
            Expression::FunctionCall {
                function_name,
                namespace_name,
                argument_list,
            } => {
                self.write_list_value(28, new_index, argument_list);
                self.write_name(function_name);
                self.write_namespace(namespace_name);
            }

            // write the arguments of a call first, then its object and its name
            Expression::Call {
                object_value,
                method_name,
                argument_list,
            } => {
                self.write_list_value(29, new_index, argument_list);
                self.write_distance(new_index, object_value);
                self.write_name(method_name);
            }

            // write the arguments of a new object first, then its class
            Expression::New {
                class_value,
                argument_list,
            } => {
                self.write_list_value(30, new_index, argument_list);
                self.write_distance(new_index, class_value);
            }

            // write the variable of a template or the parameter of a method. other code passes their values
            Expression::PassedVariable(variable_name) => self.write_name_value(PASSED_VALUE_KIND, variable_name),
            Expression::Parameter {
                function_index,
                parameter_key,
            } => match parameter_key {
                ParameterKey::Index(parameter_index) => {
                    self.write_value_kind(PASSED_VALUE_KIND, INDEXED_PARAMETER);
                    self.fact_writer.write_number(function_index);
                    self.fact_writer.write_number(parameter_index);
                }

                // write the label in place of the index
                ParameterKey::Label(argument_label) => {
                    self.write_value_kind(PASSED_VALUE_KIND, LABELED_PARAMETER);
                    self.fact_writer.write_number(function_index);
                    self.write_name(argument_label);
                }
            },
        }
    }

    /// Writes what a value is, with a number that belongs to its kind.
    fn write_value_kind(&mut self, kind_number: u32, detail_number: u32) {
        self.fact_writer
            .write_number(kind_number | (detail_number << KIND_BITS));
    }

    /// Writes a value that is a name.
    fn write_name_value(&mut self, kind_number: u32, name_id: FactId) {
        self.write_value_kind(kind_number, 0);
        self.write_name(name_id);
    }

    /// Writes a value that is an index in another list.
    fn write_id_value(&mut self, kind_number: u32, fact_id: FactId) {
        self.write_value_kind(kind_number, 0);
        self.fact_writer.write_id(fact_id);
    }

    /// Writes a value that is made of one other value.
    fn write_inner_value(&mut self, kind_number: u32, has_mark: bool, new_index: FactId, inner_value: FactId) {
        self.write_value_kind(kind_number, u32::from(has_mark));
        self.write_distance(new_index, inner_value);
    }

    /// Writes a value that is made of a name and one other value.
    fn write_named_inner_value(&mut self, kind_number: u32, new_index: FactId, inner_value: FactId, name_id: FactId) {
        self.write_inner_value(kind_number, false, new_index, inner_value);
        self.write_name(name_id);
    }

    /// Writes a value that is made of a list of values.
    fn write_list_value(&mut self, kind_number: u32, new_index: FactId, value_list: FactId) {
        let list_values = self.file_facts.list_values(value_list);
        self.write_value_kind(kind_number, u32::try_from(list_values.len()).unwrap_or(0));
        for list_value in list_values {
            self.write_distance(new_index, *list_value);
        }
    }

    /// Writes an inner value as its distance back from the value that holds it. The unknown value and the constant one
    /// keep their indexes.
    fn write_distance(&mut self, new_index: FactId, inner_value: FactId) {
        self.fact_writer.write_number(match inner_value {
            UNKNOWN_EXPRESSION | CONSTANT_EXPRESSION => inner_value,
            _ => new_index - self.kept_values.values.new_index(inner_value) + CONSTANT_EXPRESSION,
        });
    }

    /// Writes the namespace that the program looks in first. Most files have one.
    fn write_namespace(&mut self, namespace_name: FactId) {
        if namespace_name == NO_FACT || namespace_name == self.previous_namespace {
            self.fact_writer.write_number(u32::from(namespace_name != NO_FACT));
            return;
        }

        // name a namespace that differs from the last one
        self.fact_writer.write_number(2);
        self.write_name(namespace_name);
        self.previous_namespace = namespace_name;
    }
}

/// Reads values and adds them to the file's facts.
pub(super) fn read_values(fact_reader: &mut FactReader<'_>, file_facts: &mut FileFacts, namespace_name: &mut FactId) {
    let value_count = fact_reader.read_count();
    for _ in 0..value_count {
        let value_expression = read_value(fact_reader, file_facts, namespace_name);
        file_facts.expressions.push(value_expression);
    }
}

/// Reads one value.
fn read_value(fact_reader: &mut FactReader<'_>, file_facts: &mut FileFacts, namespace_name: &mut FactId) -> Expression {
    let head_number = fact_reader.read_number();
    let detail_number = head_number >> KIND_BITS;
    let has_mark = detail_number != 0;

    // turn a distance back into the index of the inner value
    let new_index = u32::try_from(file_facts.expressions.len()).unwrap_or(0);
    let read_inner_value = |fact_reader: &mut FactReader<'_>| match fact_reader.read_number() {
        value_id @ (UNKNOWN_EXPRESSION | CONSTANT_EXPRESSION) => value_id,
        id_distance => new_index.wrapping_sub(id_distance - CONSTANT_EXPRESSION),
    };
    let mut read_value_list = |fact_reader: &mut FactReader<'_>| {
        let list_values: Vec<FactId> = (0..detail_number).map(|_| read_inner_value(fact_reader)).collect();
        file_facts.add_list(&list_values)
    };
    match head_number & ((1 << KIND_BITS) - 1) {
        1 => Expression::Constant,
        2 => Expression::RequestValue {
            has_server_keys: has_mark,
        },
        3 => Expression::OwnFolder,
        4 => Expression::OwnPath,
        5 => Expression::Text(fact_reader.read_name()),
        6 => Expression::ClassName(fact_reader.read_name()),
        7 => Expression::OwnObject(fact_reader.read_id()),
        8 => Expression::OwnClass(fact_reader.read_id()),
        9 => Expression::ParentClass(fact_reader.read_id()),
        10 => Expression::Closure(fact_reader.read_id()),
        11 => Expression::ClosureParameter {
            context_id: fact_reader.read_id(),
            parameter_index: detail_number,
        },
        12 => Expression::Typed(read_declared_type(fact_reader)),
        13 => Expression::ConstantName {
            constant_name: fact_reader.read_name(),
            namespace_name: read_namespace(fact_reader, namespace_name),
        },
        14 => Expression::Query {
            query_text: read_inner_value(fact_reader),
            is_unlimited_query: detail_number & 1 != 0,
            has_condition: detail_number & 2 != 0,
        },
        15 => Expression::Address {
            address_text: read_inner_value(fact_reader),
            has_fixed_host: has_mark,
        },
        16 => Expression::Element(read_inner_value(fact_reader)),
        17 => Expression::ItemOf(read_inner_value(fact_reader)),
        18 => Expression::KeyOf(read_inner_value(fact_reader)),
        19 => Expression::Spread(read_inner_value(fact_reader)),
        20 => Expression::ClassConstant {
            class_value: read_inner_value(fact_reader),
            constant_name: fact_reader.read_name(),
        },
        21 => Expression::Property {
            object_value: read_inner_value(fact_reader),
            property_name: fact_reader.read_name(),
        },
        22 => Expression::NamedArgument {
            argument_value: read_inner_value(fact_reader),
            argument_name: fact_reader.read_name(),
        },
        23 => Expression::AppendedList {
            earlier_list: read_inner_value(fact_reader),
            added_item: read_inner_value(fact_reader),
        },
        24 => Expression::ChangedVariable {
            earlier_value: read_inner_value(fact_reader),
            changing_call: read_inner_value(fact_reader),
        },
        25 => Expression::Joined(read_value_list(fact_reader)),
        26 => Expression::Choice(read_value_list(fact_reader)),
        27 => Expression::Array(read_value_list(fact_reader)),
        28 => Expression::FunctionCall {
            argument_list: read_value_list(fact_reader),
            function_name: fact_reader.read_name(),
            namespace_name: read_namespace(fact_reader, namespace_name),
        },
        29 => Expression::Call {
            argument_list: read_value_list(fact_reader),
            object_value: read_inner_value(fact_reader),
            method_name: fact_reader.read_name(),
        },
        30 => Expression::New {
            argument_list: read_value_list(fact_reader),
            class_value: read_inner_value(fact_reader),
        },
        PASSED_VALUE_KIND => read_passed_value(fact_reader, detail_number),
        _ => Expression::Unknown,
    }
}

/// Reads a value that other code passes.
fn read_passed_value(fact_reader: &mut FactReader<'_>, detail_number: u32) -> Expression {
    match detail_number {
        INDEXED_PARAMETER => Expression::Parameter {
            function_index: fact_reader.read_number(),
            parameter_key: ParameterKey::Index(fact_reader.read_number()),
        },
        LABELED_PARAMETER => Expression::Parameter {
            function_index: fact_reader.read_number(),
            parameter_key: ParameterKey::Label(fact_reader.read_name()),
        },
        _ => Expression::PassedVariable(fact_reader.read_name()),
    }
}

/// Reads the namespace that the program looks in first.
fn read_namespace(fact_reader: &mut FactReader<'_>, previous_namespace: &mut FactId) -> FactId {
    match fact_reader.read_number() {
        0 => return NO_FACT,
        1 => {}
        _ => *previous_namespace = fact_reader.read_name(),
    }
    *previous_namespace
}

/// Reads a declared type.
pub(super) fn read_declared_type(fact_reader: &mut FactReader<'_>) -> DeclaredType {
    let [has_class, has_element, is_number, is_own_class, has_no_relations_loaded] = fact_reader.read_flags();
    DeclaredType {
        class_name: if has_class {
            fact_reader.read_name()
        } else {
            NO_FACT
        },
        element_class_name: if has_element {
            fact_reader.read_name()
        } else {
            NO_FACT
        },
        is_number,
        is_own_class,
        has_no_relations_loaded,
    }
}
