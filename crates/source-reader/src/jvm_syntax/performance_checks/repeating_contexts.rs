//! Finds the loop or the lambda around a use that runs once for each element.

use crate::jvm_syntax::facts::{FactId, JvmContextKind, JvmExpression};
use crate::jvm_syntax::performance_checks::{MAXIMUM_CONTEXT_DEPTH, PerformanceReader};
use crate::jvm_syntax::value_typing::MAXIMUM_CHAIN_CALLS;

impl PerformanceReader<'_, '_, '_> {
    /// Finds the innermost loop or lambda around a use that runs once for each element.
    pub(super) fn find_repeating_context(&mut self, first_context: FactId) -> Option<FactId> {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let mut context_id = first_context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            // a loop repeats. a lambda repeats if its call runs the lambda once for each element
            let jvm_context = file_facts.contexts.get(context_id as usize).copied()?;
            let is_repeating = match jvm_context.kind {
                JvmContextKind::Loop => true,
                JvmContextKind::Lambda => {
                    performance_lists.per_element_operations.contains(&jvm_context.name)
                        || (performance_lists.many_value_operations.contains(&jvm_context.name)
                            && self.holds_many_values(jvm_context.receiver))
                }
            };

            // return a loop or a lambda that repeats. step out to the parent of a lambda that does not
            if is_repeating {
                return Some(context_id);
            }
            context_id = jvm_context.parent;
        }
        None
    }

    /// Says whether a value holds many elements. A value with a known type does unless the type holds one result.
    /// A value with no known type does only if calls that keep the elements lead back to a value that does.
    fn holds_many_values(&mut self, expression_id: FactId) -> bool {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let linked_rules = &self.file_typing.link_index().linked_rules;
        let mut current_id = expression_id;
        for _ in 0..MAXIMUM_CHAIN_CALLS {
            // a value with a known type holds many elements unless the type holds one result
            let value_type = self.file_typing.type_of(current_id);
            if !value_type.base_type.is_none() {
                return !self.has_listed_type(value_type, |type_name| {
                    performance_lists.single_value_types.contains(type_name)
                });
            }

            // a value with no known type whose elements have a type holds many elements too
            if value_type.argument_count > 0 {
                return true;
            }

            // a call that splits a collection returns many chunks and each chunk holds many elements
            current_id = match file_facts.expression(current_id) {
                JvmExpression::Result { member_name, .. }
                    if performance_lists.chunk_operations.contains(&member_name) =>
                {
                    return true;
                }
                JvmExpression::Element(collection_id) => return self.comes_from_chunks(collection_id),
                JvmExpression::Result {
                    receiver_id,
                    member_name,
                } => {
                    // step back through a call that returns as many elements as it was given
                    let keeps_elements = performance_lists.many_value_operations.contains(&member_name)
                        || performance_lists.per_element_operations.contains(&member_name)
                        || linked_rules.kept_element_operations.contains(&member_name);
                    if !keeps_elements {
                        return false;
                    }
                    receiver_id
                }
                JvmExpression::Typed { origin_id, .. } => origin_id,
                _ => return false,
            };
        }
        false
    }

    /// Says whether a value comes from a call that splits a collection into chunks.
    pub(super) fn comes_from_chunks(&mut self, expression_id: FactId) -> bool {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        self.file_typing.has_origin(expression_id, |_, origin_id| {
            matches!(
                file_facts.expression(origin_id),
                JvmExpression::Result { member_name: name, .. } if performance_lists.chunk_operations.contains(&name),
            )
        })
    }
}
