//! Finds the uses that block their thread in code that must not block.

use crate::jvm_syntax::check_candidates::UsedOperation;
use crate::jvm_syntax::facts::{CoroutineDispatcher, JvmContextKind, JvmUse};
use crate::jvm_syntax::performance_checks::{MAXIMUM_CONTEXT_DEPTH, PerformanceReader};
use crate::jvm_syntax::project_types::MEMBER_SUSPEND;

impl PerformanceReader<'_, '_, '_> {
    /// Says whether a use blocks its thread. A blocking use is a listed operation or construction, a listed Kotlin
    /// function or a call on a repository that waits for its rows.
    pub(super) fn is_blocking_operation(&self, used_operation: &UsedOperation) -> bool {
        // a listed operation, a listed construction and a call of a listed Kotlin function block the thread
        let performance_lists = self.performance_lists;
        let outside_function = used_operation.use_resolution.outside_function;
        if used_operation.is_listed(&performance_lists.blocking_operations)
            || used_operation.constructs_listed(&performance_lists.blocking_operations)
            || performance_lists.blocking_functions.contains(&outside_function)
        {
            return true;
        }

        // a method that suspends or returns a reactive type or a stream does not block the thread
        let has_free_method = used_operation.use_resolution.found_member.is_some_and(|found_member| {
            found_member.type_member.flags & MEMBER_SUSPEND != 0
                || self.has_listed_type(found_member.type_member.value_type, |type_name| {
                    performance_lists.reactive_types.contains(type_name)
                        || performance_lists.stream_types.contains(type_name)
                })
        });

        // any other call on a repository that waits for its rows blocks the thread
        let linked_rules = &self.file_typing.link_index().linked_rules;
        let receiver_type = used_operation.use_resolution.receiver_type;
        used_operation.is_call
            && !has_free_method
            && self.has_listed_type(receiver_type, |type_name| {
                linked_rules.repository_types.contains(type_name)
            })
    }

    /// Says whether the code around a use must not block its thread. A coroutine and a function that returns a
    /// reactive type must not. The innermost lambda that runs as a coroutine, names a dispatcher or moves its work
    /// decides.
    pub(super) fn must_not_block(&mut self, jvm_use: &JvmUse) -> bool {
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let mut context_id = jvm_use.context;
        for _ in 0..MAXIMUM_CONTEXT_DEPTH {
            // step out through the loops and lambdas around the use. only a lambda can decide
            let Some(jvm_context) = file_facts.contexts.get(context_id as usize).copied() else {
                break;
            };
            context_id = jvm_context.parent;
            if jvm_context.kind != JvmContextKind::Lambda {
                continue;
            }

            // a lambda whose work moves to another thread can block. a lambda of an interruptible function can too
            let function_name = self.find_outside_function(jvm_context.name);
            if jvm_context.is_moved_by_chain || performance_lists.interruptible_functions.contains(&function_name) {
                return false;
            }

            // a lambda that runs on a dispatcher or as a coroutine must not block unless its dispatcher allows blocking
            if performance_lists.dispatched_functions.contains(&function_name) {
                return !matches!(
                    jvm_context.dispatcher,
                    CoroutineDispatcher::Io | CoroutineDispatcher::Injected
                );
            }
            if performance_lists.coroutine_builders.contains(&function_name) {
                return jvm_context.dispatcher != CoroutineDispatcher::Io;
            }
        }

        // the function around the use decides if no lambda does
        let Some(jvm_function) = file_facts.functions.get(jvm_use.function as usize) else {
            return false;
        };

        // a coroutine and a function that returns a reactive type must not block their thread
        let return_type = self.file_typing.file_scope.type_of_written(jvm_function.return_type);
        jvm_function.is_suspend
            || self.has_listed_type(return_type, |type_name| {
                performance_lists.reactive_types.contains(type_name)
            })
    }
}
