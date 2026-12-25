//! Lists the Security candidates of one Java or Kotlin file. A candidate is a listed operation with an operand that
//! can change or a call of a Kotlin function that a check always counts.
//!
//! A literal and a compile-time constant cannot change. Neither can a path or an address that a listed operation
//! makes from constants alone. An operation on a value with no known type is no candidate.

use crate::typed_languages::check_candidates::{FoundCandidate, UsedOperation};
use crate::typed_languages::facts::{Expression, FactId, OperationKind, UNKNOWN_EXPRESSION, to_operation_index};
use crate::typed_languages::linked_rules::OperandCheck;
use crate::typed_languages::value_typing::FileTyping;

/// Limits the values that the search for a changing value visits from one operand.
const MAXIMUM_FIXED_VALUES: usize = 16;

/// Lists the Security candidates of one file in the order of its operations.
pub fn list_security_candidates<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    operand_checks: &'link [OperandCheck],
) -> Vec<FoundCandidate<'link>> {
    // read each operation of the file with the value that its chain of calls starts at
    let mut found_candidates = Vec::new();
    for operation_index in 0..file_typing.file_facts().operations.len() {
        let Some(used_operation) = UsedOperation::read(file_typing, operation_index) else {
            continue;
        };

        // read the operation with each check
        for operand_check in operand_checks {
            let is_unsafe = is_unsafe_function(file_typing, &used_operation, operand_check);

            // add a candidate if the check counts the operation
            if is_unsafe || has_changing_operand(file_typing, &used_operation, operand_check) {
                found_candidates.push(used_operation.to_candidate(file_typing, &operand_check.check_name));
            }
        }
    }
    found_candidates
}

/// Says whether an operation calls a Kotlin function that a check always counts.
fn is_unsafe_function(
    file_typing: &mut FileTyping<'_, '_>,
    used_operation: &UsedOperation,
    operand_check: &OperandCheck,
) -> bool {
    if operand_check.function_names.is_empty() || !used_operation.is_call {
        return false;
    }
    let operation_fact = &used_operation.operation_fact;
    let function_name = match operation_fact.kind {
        OperationKind::BareCall => used_operation.operation_resolution.outside_function,
        _ => {
            file_typing
                .file_scope
                .resolve_callable(operation_fact.name)
                .outside_name
        }
    };

    // compare the name that the package gives the function
    operand_check.function_names.contains(&function_name)
}

/// Says whether an operation stands in the list of a check and has an operand that can change. An operand that the
/// operation does not keep counts as an operand that can change.
fn has_changing_operand(
    file_typing: &mut FileTyping<'_, '_>,
    used_operation: &UsedOperation,
    operand_check: &OperandCheck,
) -> bool {
    if !used_operation.is_listed(&operand_check.operation_list)
        && !used_operation.constructs_listed(&operand_check.operation_list)
    {
        return false;
    }

    // read the first operand alone if the check counts no other operand
    let operand_ids = file_typing.file_facts().list_arguments(&used_operation.operation_fact);
    let read_operands = if operand_check.is_first_operand_only {
        operand_ids.get(..1).unwrap_or_default()
    } else {
        operand_ids
    };

    // an operand past the kept operands can change. check each kept operand for a value that is not fixed
    let has_unread_operand = used_operation.operation_fact.has_more_arguments && !operand_check.is_first_operand_only;
    has_unread_operand
        || read_operands
            .iter()
            .any(|operand_id| !is_fixed_value(file_typing, *operand_id, operand_check))
}

/// Says whether a value cannot change. A constant cannot, and neither can what an operation of the check makes from
/// fixed values alone, such as `Path.of("orders.csv")`.
fn is_fixed_value(file_typing: &mut FileTyping<'_, '_>, operand_id: FactId, operand_check: &OperandCheck) -> bool {
    let mut waiting_ids = vec![operand_id];
    let mut checked_count = 0;
    while let Some(waiting_id) = waiting_ids.pop() {
        // a value past the limit of checked values counts as one that can change
        checked_count += 1;
        if checked_count > MAXIMUM_FIXED_VALUES {
            return false;
        }
        if file_typing.is_constant_value(waiting_id) {
            continue;
        }

        // a declared name is as fixed as the value that it starts as
        if let Expression::Typed { origin_id, .. } = file_typing.file_facts().expression(waiting_id) {
            waiting_ids.push(origin_id);
            continue;
        }

        // any other fixed value comes from an operation of the check
        let made_value = to_operation_index(waiting_id)
            .and_then(|operation_index| UsedOperation::read(file_typing, operation_index));

        // an operation with more arguments than the file keeps stays open
        let Some(made_value) = made_value.filter(|made_value| {
            let is_operation = made_value.is_listed(&operand_check.operation_list)
                || made_value.constructs_listed(&operand_check.operation_list);
            is_operation && !made_value.operation_fact.has_more_arguments
        }) else {
            return false;
        };

        // check the operands of the operation
        waiting_ids.extend(file_typing.file_facts().list_arguments(&made_value.operation_fact));

        // check the value that the operation is on too. a type's name and a construction's missing receiver are none
        let receiver_id = made_value.operation_fact.receiver;
        let is_on_value = receiver_id != UNKNOWN_EXPRESSION
            && !matches!(
                file_typing.file_facts().expression(receiver_id),
                Expression::TypeName(_)
            );
        if is_on_value {
            waiting_ids.push(receiver_id);
        }
    }

    // no value behind the operand can change
    true
}
