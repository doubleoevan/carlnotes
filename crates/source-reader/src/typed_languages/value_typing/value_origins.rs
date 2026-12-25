//! Walks from a value back through the calls, the reads and the declared names that the value comes from.

use crate::typed_languages::facts::{
    Expression, FactId, NO_FACT, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};
use crate::typed_languages::project_types::{FoundMember, MEMBER_CONSTANT};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, MAXIMUM_CHAIN_CALLS};

/// Limits the values that a walk back from one value visits.
const MAXIMUM_ORIGINS: usize = 32;

impl FileTyping<'_, '_> {
    /// Finds the value with a known type that an operation's chain of calls starts at. Names the calls between that
    /// value and the operation in their order in the code. A call through a static import starts at the imported type.
    pub fn find_chain_root(&mut self, operation_index: usize) -> (ValueType, Vec<FactId>) {
        // an operation on a value with a known type starts at that value
        let receiver_type = self.resolve_operation(operation_index).receiver_type;
        if !receiver_type.base_type.is_none() {
            return (receiver_type, Vec::new());
        }

        // search back from the receiver of any other operation
        let file_facts = self.file_scope.file_facts;
        let receiver_id = file_facts
            .operations
            .get(operation_index)
            .map_or(UNKNOWN_EXPRESSION, |operation_fact| operation_fact.receiver);
        self.find_root(receiver_id)
    }

    /// Finds the first value with a known type on the way from an expression back through the calls and the reads
    /// that yield the expression. Names those calls in their order in the code.
    pub fn find_root(&mut self, expression_id: FactId) -> (ValueType, Vec<FactId>) {
        // start at the expression with an empty chain
        let file_facts = self.file_scope.file_facts;
        let mut call_chain = Vec::new();
        let mut current_id = expression_id;
        let mut root_type = self.type_of(current_id);
        for _ in 0..2 * MAXIMUM_CHAIN_CALLS {
            // stop at a value with a known type and at the limit of calls
            if !root_type.base_type.is_none() || call_chain.len() >= MAXIMUM_CHAIN_CALLS {
                break;
            }

            // find the call or the read that yields the value. a construction ends the search
            if let Some(operation_index) = to_operation_index(current_id) {
                let earlier_operation = file_facts
                    .operations
                    .get(operation_index)
                    .filter(|operation_fact| operation_fact.kind != OperationKind::Construct);
                let Some(earlier_operation) = earlier_operation else {
                    break;
                };

                // add the name of that operation to the chain and step to the receiver of the operation
                call_chain.push(earlier_operation.name);
                root_type = self.resolve_operation(operation_index).receiver_type;
                current_id = earlier_operation.receiver;
                continue;
            }

            // a call or a read that is no operation joins the chain too. a declared name leads to the value that it
            // starts as
            current_id = match file_facts.expression(current_id) {
                Expression::Result {
                    receiver_id,
                    member_name,
                }
                | Expression::Member {
                    receiver_id,
                    member_name,
                } => {
                    call_chain.push(member_name);
                    receiver_id
                }
                Expression::Typed { origin_id, .. } => origin_id,
                _ => break,
            };
            root_type = self.type_of(current_id);
        }
        call_chain.reverse();
        (root_type, call_chain)
    }

    /// Walks from an expression back through the values that it comes from and says whether `is_found` finds a value.
    /// A step leads to the receiver of a call or a read, to the value that a declared name starts as or to the
    /// collection of an element.
    pub fn has_origin(&mut self, expression_id: FactId, mut is_found: impl FnMut(&mut Self, FactId) -> bool) -> bool {
        let mut current_id = expression_id;
        for _ in 0..MAXIMUM_ORIGINS {
            // stop at an expression that is unknown or missing
            if current_id == UNKNOWN_EXPRESSION || current_id == NO_FACT {
                return false;
            }

            // check the value and step to the expression that the value builds on
            if is_found(self, current_id) {
                return true;
            }
            current_id = self.to_dependency(current_id);
        }
        false
    }

    /// Finds the member of a declared type of the read that a call or a read yields a value from.
    pub fn find_origin_member(&mut self, expression_id: FactId) -> Option<FoundMember> {
        if let Some(operation_index) = to_operation_index(expression_id) {
            return self.resolve_operation(operation_index).found_member;
        }
        let Expression::Member {
            receiver_id,
            member_name,
        } = self.file_scope.file_facts.expression(expression_id)
        else {
            return None;
        };
        self.resolve_expression(receiver_id);
        self.find_read_resolution(receiver_id, member_name).found_member
    }

    /// Says whether a value is a compile-time constant. A constant is a literal, a constant that the file shows, a
    /// constant member of a declared type of the read or a text that joins constants.
    pub fn is_constant_value(&mut self, expression_id: FactId) -> bool {
        let file_facts = self.file_scope.file_facts;
        let mut waiting_ids = vec![expression_id];
        let mut checked_count = 0;
        while let Some(waiting_id) = waiting_ids.pop() {
            // a value past the limit of checked values is no constant. skip a value that the file shows as a constant
            checked_count += 1;
            if checked_count > MAXIMUM_ORIGINS {
                return false;
            }
            if file_facts.is_constant(waiting_id) {
                continue;
            }

            // a read of a member is constant only if the member's declaration is
            let read_member = match (to_operation_index(waiting_id), file_facts.expression(waiting_id)) {
                (Some(_), _) | (None, Expression::Member { .. }) => self.find_origin_member(waiting_id),
                (None, Expression::TypeName(type_name)) if !file_facts.is_csharp() => self.find_named_member(type_name),
                (None, Expression::Constant) => continue,
                (
                    None,
                    Expression::Joined {
                        left_value: first_value,
                        right_value: second_value,
                    }
                    | Expression::Choice {
                        first_value,
                        second_value,
                    },
                ) => {
                    waiting_ids.extend([first_value, second_value]);
                    continue;
                }
                (None, Expression::Typed { origin_id, .. }) => {
                    waiting_ids.push(origin_id);
                    continue;
                }
                (None, _) => return false,
            };
            if !read_member.is_some_and(|found_member| found_member.type_member.flags & MEMBER_CONSTANT != 0) {
                return false;
            }
        }
        true
    }
}
