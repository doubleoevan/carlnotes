//! Finds the operations that block their thread in code that must not block.

use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{ContextKind, CoroutineDispatcher, Expression, OperationFact};
use crate::typed_languages::performance_checks::{MAXIMUM_CONTEXT_DEPTH, PerformanceReader};
use crate::typed_languages::project_types::MEMBER_SUSPEND;

impl PerformanceReader<'_, '_, '_> {
    /// Says whether an operation blocks its thread. A blocking operation is a listed operation or construction, a
    /// listed Kotlin function or a call on a repository that waits for its rows.
    pub(super) fn is_blocking_operation(&self, used_operation: &UsedOperation) -> bool {
        // a listed operation, a listed construction and a call of a listed Kotlin function block the thread
        let (performance_lists, operation_resolution) = (self.performance_lists, &used_operation.operation_resolution);
        let outside_function = operation_resolution.outside_function;
        if used_operation.is_listed(&performance_lists.blocking_operations)
            || used_operation.constructs_listed(&performance_lists.blocking_operations)
            || performance_lists.blocking_functions.contains(&outside_function)
        {
            return true;
        }

        // a method that suspends or returns a reactive type or a stream does not block the thread
        let has_free_method = operation_resolution.found_member.is_some_and(|found_member| {
            found_member.type_member.flags & MEMBER_SUSPEND != 0
                || self.has_listed_type(found_member.type_member.value_type, |type_name| {
                    performance_lists.reactive_types.contains(type_name)
                        || performance_lists.stream_types.contains(type_name)
                })
        });

        // any other call on a repository that waits for its rows blocks the thread
        let linked_rules = &self.file_typing.link_index().linked_rules;
        used_operation.is_call
            && !has_free_method
            && self.has_listed_type(operation_resolution.receiver_type, |type_name| {
                linked_rules.repository_types.contains(type_name)
            })
    }

    /// Says whether the code around an operation must not block its thread. A coroutine and a function that returns a
    /// reactive type must not. The innermost lambda that runs as a coroutine, names a dispatcher or moves its work
    /// decides.
    pub(super) fn must_not_block(&mut self, operation_fact: &OperationFact) -> bool {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let mut context_id = operation_fact.context;
        let mut is_in_coroutine = false;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            // step out through the loops and lambdas around the operation. only a lambda can decide
            let Some(context_fact) = file_facts.contexts.get(context_id as usize).copied() else {
                break;
            };
            context_id = context_fact.parent;
            if context_fact.kind != ContextKind::Lambda {
                continue;
            }

            // a lambda whose work moves to another thread can block. a lambda of an interruptible function can too
            let function_name = self.find_outside_function(context_fact.name);
            if context_fact.is_moved_by_chain || performance_lists.interruptible_functions.contains(&function_name) {
                return false;
            }

            // a lambda that runs on a dispatcher or as a coroutine must not block unless its dispatcher allows blocking
            if performance_lists.dispatched_functions.contains(&function_name) {
                return !matches!(
                    context_fact.dispatcher,
                    CoroutineDispatcher::Io | CoroutineDispatcher::Injected
                );
            }
            if performance_lists.coroutine_builders.contains(&function_name) {
                if context_fact.dispatcher != CoroutineDispatcher::Unset {
                    return context_fact.dispatcher != CoroutineDispatcher::Io;
                }

                // a coroutine that names no dispatcher runs on the one around it, unless it starts in another scope
                let scope_value = file_facts.expression(context_fact.receiver);
                if !matches!(scope_value, Expression::Own(_) | Expression::Unknown) {
                    return true;
                }
                is_in_coroutine = true;
            }
        }

        // a coroutine with no dispatcher around it must not block
        if is_in_coroutine {
            return true;
        }

        // the function around the operation decides if no lambda does
        let Some(function_fact) = file_facts.functions.get(operation_fact.function as usize) else {
            return false;
        };

        // a coroutine and a function that returns a reactive type must not block their thread
        let return_type = self.file_typing.file_scope.type_of_written(function_fact.return_type);
        function_fact.is_suspend
            || self.has_listed_type(return_type, |type_name| {
                performance_lists.reactive_types.contains(type_name)
            })
    }
}
