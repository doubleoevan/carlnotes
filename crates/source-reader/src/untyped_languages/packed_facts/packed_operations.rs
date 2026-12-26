//! Writes and reads the operations of a file and the loops, the closures and the counting conditions around them.

use super::FactPacker;
use crate::packed_numbers::FactReader;
use crate::untyped_languages::facts::{ContextFact, ContextKind, FactId, NO_FACT, OperationFact};

/// Holds what the first operation is written against.
const START_OPERATION: OperationFact = OperationFact {
    expression: 0,
    line: 0,
    context: NO_FACT,
    function: NO_FACT,
};

impl FactPacker<'_> {
    /// Writes a loop, a closure or a counting condition.
    pub(super) fn write_context(&mut self, old_index: FactId) {
        let context_fact = self.file_facts.contexts[old_index as usize];
        let kind_number = match context_fact.kind {
            ContextKind::ItemLoop => 0,
            ContextKind::ConditionLoop => 1,
            ContextKind::Closure => 2,
            ContextKind::Batch => 3,
        };

        // write the kind beside the index of the argument and then the context around this one
        self.fact_writer
            .write_number(kind_number | (context_fact.argument_index << 2));
        self.fact_writer
            .write_id(self.kept_values.contexts.new_index(context_fact.parent));

        // write the indexes of a context's values, because the context can stand before them in the code
        for context_value in [context_fact.list_or_call, context_fact.returned_value] {
            self.fact_writer
                .write_id(self.kept_values.values.new_index(context_value));
        }
    }

    /// Writes the operations in the order of their values' new indexes.
    pub(super) fn write_operations(&mut self) {
        let mut operations_with_indexes: Vec<(FactId, OperationFact)> =
            Vec::with_capacity(self.file_facts.operations.len());
        for operation_fact in &self.file_facts.operations {
            operations_with_indexes.push((
                self.kept_values.values.new_index(operation_fact.expression),
                *operation_fact,
            ));
        }
        operations_with_indexes.sort_by_key(|(new_index, _)| *new_index);

        // write each operation as what changed after the operation before it
        self.fact_writer.write_count(operations_with_indexes.len());
        self.fact_writer.previous_line = 0;
        let mut previous_operation = START_OPERATION;
        for (new_index, operation_fact) in operations_with_indexes {
            let is_same_context = operation_fact.context == previous_operation.context;
            let is_same_function = operation_fact.function == previous_operation.function;

            // write the distance from the last operation's value and the line
            let index_distance = new_index.wrapping_sub(previous_operation.expression);
            let mark_bits = u32::from(is_same_context) | (u32::from(is_same_function) << 1);
            self.fact_writer.write_number((index_distance << 2) | mark_bits);
            self.fact_writer.write_line(operation_fact.line);

            // write a context and a function that differ from the ones of the operation before
            if !is_same_context {
                self.fact_writer
                    .write_id(self.kept_values.contexts.new_index(operation_fact.context));
            }
            if !is_same_function {
                self.fact_writer.write_id(operation_fact.function);
            }
            previous_operation = OperationFact {
                expression: new_index,
                ..operation_fact
            };
        }
    }
}

/// Reads a loop, a closure or a counting condition.
pub(super) fn read_context(fact_reader: &mut FactReader<'_>) -> ContextFact {
    let head_number = fact_reader.read_number();
    ContextFact {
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
pub(super) fn read_operations(fact_reader: &mut FactReader<'_>) -> Vec<OperationFact> {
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
