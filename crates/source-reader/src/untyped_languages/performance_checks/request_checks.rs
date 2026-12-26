//! Finds the calls that wait for another server or for a time to pass, and tells the code that a request runs from the
//! code of jobs and commands.

use super::PerformanceReader;
use crate::untyped_languages::facts::AttributeTarget;
use crate::untyped_languages::known_values::KnownValue;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};

impl PerformanceReader<'_, '_, '_> {
    /// Says whether an operation waits for the response of another server or for a time to pass.
    pub(super) fn is_blocking_call(&mut self, used_operation: &UsedOperation) -> bool {
        let (file_typing, performance_lists) = (self.file_typing, self.performance_lists);
        if used_operation.operation_kind != OperationKind::Function {
            // leave out a request after `async()`, which waits for nothing
            return used_operation.is_listed(file_typing, &performance_lists.blocking_operations)
                && !used_operation.follows_call(file_typing, &performance_lists.async_methods);
        }

        // count `file_get_contents` only if it reads a web page, because only then it waits for a server
        let first_argument = file_typing.file_facts.list_values(used_operation.argument_list).first();
        used_operation.is_listed_function(file_typing, &performance_lists.blocking_functions)
            || used_operation.is_listed_function(file_typing, &performance_lists.address_functions)
                && first_argument.is_some_and(|argument_value| {
                    matches!(
                        self.known_value_reader.read_known_value(*argument_value),
                        KnownValue::Address { .. }
                    )
                })
    }

    /// Says whether a request can run the code around an operation. A job, a command and a schedule run outside one.
    pub(super) fn is_request_code(&self, used_operation: &UsedOperation, outer_roles: ClassRoles) -> bool {
        let operation_fact = used_operation.operation_fact;
        let outer_targets = [
            AttributeTarget::Function(operation_fact.function),
            AttributeTarget::Type(self.file_typing.find_outer_type(operation_fact.function)),
        ];
        let has_background_attribute = outer_targets
            .iter()
            .any(|outer_target| self.background_targets.contains(outer_target));

        // leave out the closure of a queue or of a schedule, which runs later
        let background_roles = ClassRoles::BACKGROUND.join(ClassRoles::WORKER);
        !has_background_attribute && !outer_roles.has(background_roles) && !self.runs_later(operation_fact.context)
    }
}
