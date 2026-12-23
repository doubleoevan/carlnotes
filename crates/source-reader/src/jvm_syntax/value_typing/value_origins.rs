//! Walks from a value back through the calls, the reads and the declared names that the value comes from.

use crate::jvm_syntax::facts::{FactId, JvmExpression, JvmUseKind, NO_FACT, UNKNOWN_EXPRESSION, to_use_place};
use crate::jvm_syntax::project_types::{FoundMember, MEMBER_CONSTANT, WantedMember};
use crate::jvm_syntax::value_types::ValueType;
use crate::jvm_syntax::value_typing::{FileTyping, MAXIMUM_CHAIN_CALLS, MemberLookup};

/// Limits the values that a walk back from one value visits.
const MAXIMUM_ORIGINS: usize = 32;

impl FileTyping<'_, '_> {
    /// Finds the value with a known type that a use's chain of calls starts at. Names the calls between that value
    /// and the use in their order in the code. A call through a static import starts at the imported type.
    pub fn find_chain_root(&mut self, use_place: usize) -> (ValueType, Vec<FactId>) {
        // a use on a value with a known type starts at that value
        let receiver_type = self.resolve_use(use_place).receiver_type;
        if !receiver_type.base_type.is_none() {
            return (receiver_type, Vec::new());
        }

        // search back from the receiver of any other use
        let file_facts = self.file_scope.file_facts;
        let receiver_id = file_facts
            .uses
            .get(use_place)
            .map_or(UNKNOWN_EXPRESSION, |jvm_use| jvm_use.receiver);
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
            if let Some(use_place) = to_use_place(current_id) {
                let earlier_use = file_facts
                    .uses
                    .get(use_place)
                    .filter(|jvm_use| jvm_use.kind != JvmUseKind::Construct);
                let Some(earlier_use) = earlier_use else {
                    break;
                };

                // add the name of that use to the chain and step to the receiver of the use
                call_chain.push(earlier_use.name);
                root_type = self.resolve_use(use_place).receiver_type;
                current_id = earlier_use.receiver;
                continue;
            }

            // a call or a read that is no use joins the chain too. a declared name leads to the value that it starts as
            current_id = match file_facts.expression(current_id) {
                JvmExpression::Result {
                    receiver_id,
                    member_name,
                }
                | JvmExpression::Member {
                    receiver_id,
                    member_name,
                } => {
                    call_chain.push(member_name);
                    receiver_id
                }
                JvmExpression::Typed { origin_id, .. } => origin_id,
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
            let read_member = match (to_use_place(waiting_id), file_facts.expression(waiting_id)) {
                (Some(use_place), _) => self.resolve_use(use_place).found_member,
                (
                    None,
                    JvmExpression::Member {
                        receiver_id,
                        member_name,
                    },
                ) => {
                    self.resolve_expression(receiver_id);
                    self.find_read(self.to_member_lookup(receiver_id, member_name))
                        .found_member
                }
                (None, JvmExpression::TypeName(type_name)) => self.find_named_member(type_name),
                (None, JvmExpression::Constant) => continue,
                (
                    None,
                    JvmExpression::Joined {
                        left_value,
                        right_value,
                    },
                ) => {
                    waiting_ids.extend([left_value, right_value]);
                    continue;
                }
                (None, JvmExpression::Typed { origin_id, .. }) => {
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

    /// Finds the member that a capitalized name with no receiver reads. A Java file reads a field that the file
    /// imports with `static`. A Kotlin file reads a top-level property of another file.
    fn find_named_member(&mut self, member_name: FactId) -> Option<FoundMember> {
        if self.file_scope.file_facts.is_kotlin() {
            let member_lookup = MemberLookup {
                receiver_type: ValueType::NONE,
                member_name,
                is_own: true,
            };
            return self.find_read(member_lookup).found_member;
        }
        let owner_type = self.file_scope.resolve_static_owner(member_name);
        self.find_member(MemberLookup::on_value(owner_type, member_name), WantedMember::Field)
    }
}
