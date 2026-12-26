//! Finds the values of a file that a declaration or an operation reads. Every other value stays out of the packed facts.

use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId, FileFacts, NO_FACT, to_fact_id};

/// Says which part of the packed facts holds a value or a context.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum PackedPart {
    /// Marks one that nothing reads.
    None,
    /// Marks one that a declaration reads.
    Declarations,
    /// Marks one that only the code reads.
    Code,
}

/// Holds the kept items of one of the file's lists with their new indexes. The ones that a declaration reads come
/// first, so that a reader of the declarations stops before the others.
#[derive(Debug, Default)]
pub(super) struct KeptItems {
    /// Lists the old indexes in the order of the new ones.
    pub old_indexes: Vec<FactId>,
    /// Counts the items that a declaration reads.
    pub declared_count: usize,
    /// Finds the new index of an item by its old one.
    new_indexes: Vec<FactId>,
}

/// Holds the kept values and the kept contexts of a file.
#[derive(Debug, Default)]
pub(super) struct KeptValues {
    /// Holds the values after the unknown one and the constant one, which every file starts with.
    pub values: KeptItems,
    /// Holds the loops, the closures and the counting conditions.
    pub contexts: KeptItems,
}

/// Marks what the declarations and the code read.
struct ValueMarks<'facts> {
    /// Holds the file's facts.
    file_facts: &'facts FileFacts,
    /// Holds the part of each value.
    value_parts: Vec<PackedPart>,
    /// Holds the part of each context.
    context_parts: Vec<PackedPart>,
}

impl KeptValues {
    /// Finds the values and the contexts that something reads.
    pub fn find(file_facts: &FileFacts) -> Self {
        let mut value_marks = ValueMarks {
            file_facts,
            value_parts: vec![PackedPart::None; file_facts.expressions.len()],
            context_parts: vec![PackedPart::None; file_facts.contexts.len()],
        };

        // mark what the declarations read
        let mut declared_values = vec![file_facts.configured_aliases];
        declared_values.extend(&file_facts.declaring_calls);
        let function_facts = file_facts.functions.iter();
        declared_values.extend(function_facts.flat_map(|function_fact| &function_fact.returned_values));
        declared_values.extend(file_facts.constants.iter().map(|constant_fact| constant_fact.value));

        // keep every value of a property and of an attribute, because both can hold several
        for property_fact in &file_facts.properties {
            declared_values.extend([property_fact.default_value, property_fact.assigned_value]);
        }
        for attribute_fact in &file_facts.attributes {
            declared_values.extend(file_facts.list_values(attribute_fact.argument_list));
        }
        value_marks.mark_values(declared_values, PackedPart::Declarations);

        // mark what the code reads
        for operation_fact in &file_facts.operations {
            let mut read_values = value_marks.mark_contexts(operation_fact.context, PackedPart::Code);
            read_values.push(operation_fact.expression);
            value_marks.mark_values(read_values, PackedPart::Code);
        }

        // give the marked ones their new indexes
        Self {
            values: KeptItems::new(&value_marks.value_parts, CONSTANT_EXPRESSION + 1),
            contexts: KeptItems::new(&value_marks.context_parts, 0),
        }
    }
}

impl ValueMarks<'_> {
    /// Marks values and everything that they are made of.
    fn mark_values(&mut self, mut waiting_values: Vec<FactId>, packed_part: PackedPart) {
        while let Some(value_id) = waiting_values.pop() {
            let value_part = self.value_parts.get_mut(value_id as usize);
            let Some(value_part) = value_part.filter(|value_part| **value_part == PackedPart::None) else {
                continue;
            };
            *value_part = packed_part;

            // go on with what the value is made of
            let value_expression = self.file_facts.expression(value_id);
            self.file_facts
                .visit_inner_values(value_expression, &mut |inner_value| waiting_values.push(inner_value));

            // add the call that receives a closure and the value that the closure returns
            if let Expression::Closure(context_id) | Expression::ClosureParameter { context_id, .. } = value_expression
            {
                waiting_values.extend(self.mark_contexts(context_id, packed_part));
            }
        }
    }

    /// Marks a context and every one around it, and returns the values that they name. The ones around a marked context
    /// have their marks already.
    fn mark_contexts(&mut self, context_id: FactId, packed_part: PackedPart) -> Vec<FactId> {
        let mut context_values = Vec::new();
        let mut next_context = context_id;
        while let Some(context_fact) = self.file_facts.contexts.get(next_context as usize) {
            let context_part = &mut self.context_parts[next_context as usize];
            if *context_part != PackedPart::None {
                break;
            }

            // mark the context and step out of it
            *context_part = packed_part;
            context_values.extend([context_fact.list_or_call, context_fact.returned_value]);
            next_context = context_fact.parent;
        }
        context_values
    }
}

impl KeptItems {
    /// Gives the kept items new indexes. The first items of the list keep their indexes and are not listed.
    fn new(item_parts: &[PackedPart], unlisted_count: FactId) -> Self {
        let mut kept_items = Self {
            new_indexes: vec![NO_FACT; item_parts.len()],
            ..Self::default()
        };
        for (unlisted_index, new_index) in (0..unlisted_count).zip(&mut kept_items.new_indexes) {
            *new_index = unlisted_index;
        }

        // list the items that a declaration reads and then the ones of the code
        for packed_part in [PackedPart::Declarations, PackedPart::Code] {
            for (old_index, item_part) in item_parts.iter().enumerate().skip(unlisted_count as usize) {
                if *item_part == packed_part {
                    kept_items.new_indexes[old_index] = unlisted_count + to_fact_id(kept_items.old_indexes.len());
                    kept_items.old_indexes.push(to_fact_id(old_index));
                }
            }

            // count the items that a declaration reads
            if packed_part == PackedPart::Declarations {
                kept_items.declared_count = kept_items.old_indexes.len();
            }
        }
        kept_items
    }

    /// Returns the new index of an item, or no index if there is no such item.
    pub fn new_index(&self, old_index: FactId) -> FactId {
        self.new_indexes.get(old_index as usize).copied().unwrap_or(NO_FACT)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::untyped_languages::facts::{ConstantFact, ContextFact, ContextKind, OperationFact, UNKNOWN_EXPRESSION};

    #[test]
    fn keeps_what_something_reads() {
        // build `$unused = 'a'`, a constant with the value `'b'` and `$rows->each(fn () => 'c')` on a parameter of a
        // closure
        let mut file_facts = FileFacts::default();
        file_facts.expressions.extend([
            Expression::Text(0),
            Expression::Text(1),
            Expression::Text(2),
            Expression::Closure(0),
        ]);
        let argument_list = file_facts.add_list(&[5]);
        file_facts.expressions.push(Expression::FunctionCall {
            function_name: 3,
            namespace_name: NO_FACT,
            argument_list,
        });
        file_facts.contexts.push(ContextFact {
            kind: ContextKind::Closure,
            parent: NO_FACT,
            list_or_call: 6,
            argument_index: 0,
            returned_value: 4,
        });
        file_facts.constants.push(ConstantFact {
            name: 4,
            owner: NO_FACT,
            value: 3,
        });
        file_facts.operations.push(OperationFact {
            expression: 6,
            line: 1,
            context: NO_FACT,
            function: NO_FACT,
        });

        // expect the constant's text first and no place for the unused text
        let kept_values = KeptValues::find(&file_facts);
        assert_eq!(kept_values.values.old_indexes, [3, 4, 5, 6]);
        assert_eq!(kept_values.values.declared_count, 1);
        assert_eq!(kept_values.values.new_index(UNKNOWN_EXPRESSION), UNKNOWN_EXPRESSION);
        assert_eq!(kept_values.values.new_index(2), NO_FACT);
        assert_eq!(
            (kept_values.values.new_index(3), kept_values.values.new_index(6)),
            (2, 5)
        );
        assert_eq!(
            (
                kept_values.contexts.old_indexes.len(),
                kept_values.contexts.declared_count
            ),
            (1, 0)
        );
    }
}
