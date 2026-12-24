//! Writes and reads the values of a PHP file, its loops, its closures, its counting conditions and its operations.

use super::FactPacker;
use crate::packed_numbers::FactReader;
use crate::php_syntax::facts::{
    CONSTANT_EXPRESSION, ContextKind, DeclaredType, FactId, NO_FACT, PhpContext, PhpExpression, PhpFileFacts,
    PhpOperation, UNKNOWN_EXPRESSION,
};

/// Counts the bits of a value's first number that say what the value is. The bits above them hold a number that
/// belongs to the kind, such as the count of its items.
const KIND_BITS: u32 = 5;

impl FactPacker<'_> {
    /// Writes a value as its kind, its names and the distances back to the values that it is made of.
    pub(super) fn write_value(&mut self, old_index: FactId) {
        let new_index = self.kept_values.values.new_index(old_index);
        match self.file_facts.expression(old_index) {
            // write the values that are made of no other value
            PhpExpression::Unknown => self.write_value_kind(0, 0),
            PhpExpression::Constant => self.write_value_kind(1, 0),
            PhpExpression::RequestValue { has_server_keys } => self.write_value_kind(2, u32::from(has_server_keys)),
            PhpExpression::OwnFolder => self.write_value_kind(3, 0),
            PhpExpression::OwnPath => self.write_value_kind(4, 0),
            PhpExpression::Text(text_id) => self.write_name_value(5, text_id),
            PhpExpression::ClassName(class_name) => self.write_name_value(6, class_name),
            PhpExpression::OwnObject(type_id) => self.write_id_value(7, type_id),
            PhpExpression::OwnClass(type_id) => self.write_id_value(8, type_id),
            PhpExpression::ParentClass(type_id) => self.write_id_value(9, type_id),
            PhpExpression::Closure(context_id) => {
                self.write_id_value(10, self.kept_values.contexts.new_index(context_id));
            }

            // write the values that take a second number
            PhpExpression::ClosureParameter {
                context_id,
                parameter_index,
            } => {
                self.write_value_kind(11, parameter_index);
                self.fact_writer
                    .write_id(self.kept_values.contexts.new_index(context_id));
            }

            // write a declared type and a constant's name after the kind
            PhpExpression::Typed(declared_type) => {
                self.write_value_kind(12, 0);
                self.write_declared_type(declared_type);
            }
            PhpExpression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                self.write_name_value(13, constant_name);
                self.write_namespace(namespace_name);
            }

            // write the values that are made of one other value
            PhpExpression::Query {
                query_text,
                is_unlimited_query,
                has_condition,
            } => {
                let query_marks = u32::from(is_unlimited_query) | u32::from(has_condition) << 1;
                self.write_value_kind(14, query_marks);
                self.write_distance(new_index, query_text);
            }
            PhpExpression::Address {
                address_text,
                has_fixed_host,
            } => self.write_inner_value(15, has_fixed_host, new_index, address_text),
            PhpExpression::Element(value_list) => self.write_inner_value(16, false, new_index, value_list),
            PhpExpression::ItemOf(value_list) => self.write_inner_value(17, false, new_index, value_list),
            PhpExpression::KeyOf(list_value) => self.write_inner_value(18, false, new_index, list_value),
            PhpExpression::Spread(list_value) => self.write_inner_value(19, false, new_index, list_value),
            PhpExpression::ClassConstant {
                class_value,
                constant_name,
            } => self.write_named_inner_value(20, new_index, class_value, constant_name),
            PhpExpression::Property {
                object_value,
                property_name,
            } => self.write_named_inner_value(21, new_index, object_value, property_name),
            PhpExpression::NamedArgument {
                argument_name,
                argument_value,
            } => self.write_named_inner_value(22, new_index, argument_value, argument_name),

            // write the values that are made of two other values
            PhpExpression::AppendedList {
                earlier_list,
                added_item,
            } => {
                self.write_inner_value(23, false, new_index, earlier_list);
                self.write_distance(new_index, added_item);
            }
            PhpExpression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                self.write_inner_value(24, false, new_index, earlier_value);
                self.write_distance(new_index, changing_call);
            }

            // write the values that are made of a list
            PhpExpression::Joined(list_value) => self.write_list_value(25, new_index, list_value),
            PhpExpression::Choice(item_list) => self.write_list_value(26, new_index, item_list),
            PhpExpression::Array(list_value) => self.write_list_value(27, new_index, list_value),
            PhpExpression::FunctionCall {
                function_name,
                namespace_name,
                argument_list,
            } => {
                self.write_list_value(28, new_index, argument_list);
                self.write_name(function_name);
                self.write_namespace(namespace_name);
            }

            // write the arguments of a call first, then its object and its name
            PhpExpression::Call {
                object_value,
                method_name,
                argument_list,
            } => {
                self.write_list_value(29, new_index, argument_list);
                self.write_distance(new_index, object_value);
                self.write_name(method_name);
            }

            // write the arguments of a new object first, then its class
            PhpExpression::New {
                class_value,
                argument_list,
            } => {
                self.write_list_value(30, new_index, argument_list);
                self.write_distance(new_index, class_value);
            }

            // only a template holds one
            PhpExpression::PassedVariable(variable_name) => self.write_name_value(31, variable_name),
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

    /// Writes the namespace that PHP looks in first. Most files have one.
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

    /// Writes a loop, a closure or a counting condition.
    pub(super) fn write_context(&mut self, old_index: FactId) {
        let php_context = self.file_facts.contexts[old_index as usize];
        let kind_number = match php_context.kind {
            ContextKind::ItemLoop => 0,
            ContextKind::ConditionLoop => 1,
            ContextKind::Closure => 2,
            ContextKind::Batch => 3,
        };

        // write the kind beside the index of the argument and then the context around this one
        self.fact_writer
            .write_number(kind_number | (php_context.argument_index << 2));
        self.fact_writer
            .write_id(self.kept_values.contexts.new_index(php_context.parent));

        // write the indexes of a context's values, because the context can stand before them in the code
        for context_value in [php_context.list_or_call, php_context.returned_value] {
            self.fact_writer
                .write_id(self.kept_values.values.new_index(context_value));
        }
    }

    /// Writes the operations in the order of their values' new indexes.
    pub(super) fn write_operations(&mut self) {
        let mut operations_with_indexes: Vec<(FactId, PhpOperation)> =
            Vec::with_capacity(self.file_facts.operations.len());
        for php_operation in &self.file_facts.operations {
            operations_with_indexes.push((
                self.kept_values.values.new_index(php_operation.expression),
                *php_operation,
            ));
        }
        operations_with_indexes.sort_by_key(|(new_index, _)| *new_index);

        // write each operation as what changed after the operation before it
        self.fact_writer.write_count(operations_with_indexes.len());
        self.fact_writer.previous_line = 0;
        let mut previous_operation = START_OPERATION;
        for (new_index, php_operation) in operations_with_indexes {
            let is_same_context = php_operation.context == previous_operation.context;
            let is_same_function = php_operation.function == previous_operation.function;

            // write the distance from the last operation's value and the line
            let index_distance = new_index.wrapping_sub(previous_operation.expression);
            let mark_bits = u32::from(is_same_context) | (u32::from(is_same_function) << 1);
            self.fact_writer.write_number((index_distance << 2) | mark_bits);
            self.fact_writer.write_line(php_operation.line);

            // write a context and a function that differ from the ones of the operation before
            if !is_same_context {
                self.fact_writer
                    .write_id(self.kept_values.contexts.new_index(php_operation.context));
            }
            if !is_same_function {
                self.fact_writer.write_id(php_operation.function);
            }
            previous_operation = PhpOperation {
                expression: new_index,
                ..php_operation
            };
        }
    }
}

/// Holds what the first operation is written against.
const START_OPERATION: PhpOperation = PhpOperation {
    expression: 0,
    line: 0,
    context: NO_FACT,
    function: NO_FACT,
};

/// Reads values and adds them to the file's facts.
pub(super) fn read_values(
    fact_reader: &mut FactReader<'_>,
    file_facts: &mut PhpFileFacts,
    namespace_name: &mut FactId,
) {
    let value_count = fact_reader.read_count();
    for _ in 0..value_count {
        let php_expression = read_value(fact_reader, file_facts, namespace_name);
        file_facts.expressions.push(php_expression);
    }
}

/// Reads one value.
fn read_value(
    fact_reader: &mut FactReader<'_>,
    file_facts: &mut PhpFileFacts,
    namespace_name: &mut FactId,
) -> PhpExpression {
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
        1 => PhpExpression::Constant,
        2 => PhpExpression::RequestValue {
            has_server_keys: has_mark,
        },
        3 => PhpExpression::OwnFolder,
        4 => PhpExpression::OwnPath,
        5 => PhpExpression::Text(fact_reader.read_id()),
        6 => PhpExpression::ClassName(fact_reader.read_id()),
        7 => PhpExpression::OwnObject(fact_reader.read_id()),
        8 => PhpExpression::OwnClass(fact_reader.read_id()),
        9 => PhpExpression::ParentClass(fact_reader.read_id()),
        10 => PhpExpression::Closure(fact_reader.read_id()),
        11 => PhpExpression::ClosureParameter {
            context_id: fact_reader.read_id(),
            parameter_index: detail_number,
        },
        12 => PhpExpression::Typed(read_declared_type(fact_reader)),
        13 => PhpExpression::ConstantName {
            constant_name: fact_reader.read_id(),
            namespace_name: read_namespace(fact_reader, namespace_name),
        },
        14 => PhpExpression::Query {
            query_text: read_inner_value(fact_reader),
            is_unlimited_query: detail_number & 1 != 0,
            has_condition: detail_number & 2 != 0,
        },
        15 => PhpExpression::Address {
            address_text: read_inner_value(fact_reader),
            has_fixed_host: has_mark,
        },
        16 => PhpExpression::Element(read_inner_value(fact_reader)),
        17 => PhpExpression::ItemOf(read_inner_value(fact_reader)),
        18 => PhpExpression::KeyOf(read_inner_value(fact_reader)),
        19 => PhpExpression::Spread(read_inner_value(fact_reader)),
        20 => PhpExpression::ClassConstant {
            class_value: read_inner_value(fact_reader),
            constant_name: fact_reader.read_id(),
        },
        21 => PhpExpression::Property {
            object_value: read_inner_value(fact_reader),
            property_name: fact_reader.read_id(),
        },
        22 => PhpExpression::NamedArgument {
            argument_value: read_inner_value(fact_reader),
            argument_name: fact_reader.read_id(),
        },
        23 => PhpExpression::AppendedList {
            earlier_list: read_inner_value(fact_reader),
            added_item: read_inner_value(fact_reader),
        },
        24 => PhpExpression::ChangedVariable {
            earlier_value: read_inner_value(fact_reader),
            changing_call: read_inner_value(fact_reader),
        },
        25 => PhpExpression::Joined(read_value_list(fact_reader)),
        26 => PhpExpression::Choice(read_value_list(fact_reader)),
        27 => PhpExpression::Array(read_value_list(fact_reader)),
        28 => PhpExpression::FunctionCall {
            argument_list: read_value_list(fact_reader),
            function_name: fact_reader.read_id(),
            namespace_name: read_namespace(fact_reader, namespace_name),
        },
        29 => PhpExpression::Call {
            argument_list: read_value_list(fact_reader),
            object_value: read_inner_value(fact_reader),
            method_name: fact_reader.read_id(),
        },
        30 => PhpExpression::New {
            argument_list: read_value_list(fact_reader),
            class_value: read_inner_value(fact_reader),
        },
        31 => PhpExpression::PassedVariable(fact_reader.read_id()),
        _ => PhpExpression::Unknown,
    }
}

/// Reads the namespace that PHP looks in first.
fn read_namespace(fact_reader: &mut FactReader<'_>, previous_namespace: &mut FactId) -> FactId {
    match fact_reader.read_number() {
        0 => return NO_FACT,
        1 => {}
        _ => *previous_namespace = fact_reader.read_id(),
    }
    *previous_namespace
}

/// Reads a declared type.
pub(super) fn read_declared_type(fact_reader: &mut FactReader<'_>) -> DeclaredType {
    let [has_class, has_element, is_number, is_own_class, has_no_relations_loaded] = fact_reader.read_flags();
    DeclaredType {
        class_name: if has_class {
            fact_reader.read_id()
        } else {
            NO_FACT
        },
        element_class_name: if has_element {
            fact_reader.read_id()
        } else {
            NO_FACT
        },
        is_number,
        is_own_class,
        has_no_relations_loaded,
    }
}

/// Reads a loop, a closure or a counting condition.
pub(super) fn read_context(fact_reader: &mut FactReader<'_>) -> PhpContext {
    let head_number = fact_reader.read_number();
    PhpContext {
        kind: match head_number & 3 {
            0 => ContextKind::ItemLoop,
            1 => ContextKind::ConditionLoop,
            2 => ContextKind::Closure,
            _ => ContextKind::Batch,
        },
        parent: fact_reader.read_id(),
        list_or_call: fact_reader.read_id(),
        argument_index: head_number >> 2,
        returned_value: fact_reader.read_id(),
    }
}

/// Reads the operations.
pub(super) fn read_operations(fact_reader: &mut FactReader<'_>) -> Vec<PhpOperation> {
    let mut previous_operation = START_OPERATION;
    let operation_count = fact_reader.read_count();
    fact_reader.previous_line = 0;

    // read each operation as what changed after the operation before it
    let read_operation = |_| {
        let head_number = fact_reader.read_number();
        previous_operation.expression = previous_operation.expression.wrapping_add(head_number >> 2);
        previous_operation.line = fact_reader.read_line();

        // read a context and a function that differ from the ones of the operation before
        if head_number & 1 == 0 {
            previous_operation.context = fact_reader.read_id();
        }
        if head_number & 2 == 0 {
            previous_operation.function = fact_reader.read_id();
        }
        previous_operation
    };

    // collect the operations in the order of their values
    (0..operation_count).map(read_operation).collect()
}
