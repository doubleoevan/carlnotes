//! Holds the operations of one rule list with the place of each name and says whether a call is a listed operation.

use crate::jvm_syntax::facts::FactId;
use crate::jvm_syntax::linked_rules::{ListedNames, NameSet, to_name_set};
use crate::jvm_syntax::names::NameTable;
use crate::jvm_syntax::rule_files::TypeOperations;

/// Stands for any number of calls between a value and an operation.
const ANY_CHAIN: &str = "*";

/// Holds the calls that can stand between a value and an operation.
#[derive(Debug)]
enum CallChain {
    /// Allows any number of calls.
    Any,
    /// Names the calls in their order in the code. No call stands for the value itself.
    Calls(Vec<FactId>),
}

/// Holds the operations of one listed type.
#[derive(Debug)]
struct TypeOperation {
    /// Names the type by its full name.
    type_name: FactId,
    /// Lists the operations.
    operation_names: NameSet,
    /// Lists the chains that can lead from a value of the type to an operation.
    call_chains: Vec<CallChain>,
}

/// Holds the operations of one rule list.
#[derive(Debug, Default)]
pub struct OperationList {
    /// Lists each type with its operations.
    type_operations: Vec<TypeOperation>,
    /// Lists every operation of the list to rule out most calls with one lookup.
    operation_names: NameSet,
    /// Lists the types whose construction counts as an operation.
    constructed_types: NameSet,
}

impl OperationList {
    /// Gives the names of a rule list their places.
    pub(super) fn new(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        type_operations: &[TypeOperations],
    ) -> Self {
        let mut operation_list = Self::default();
        for listed_type in type_operations {
            // give the type its place and keep a type whose construction counts.
            // a type with no operation has no chains to keep
            let type_name = listed_names.add_name(name_table, &listed_type.type_name);
            if listed_type.is_constructed {
                operation_list.constructed_types.insert(type_name);
            }
            if listed_type.operations.is_empty() {
                continue;
            }

            // keep the operations of the type
            let operation_names = to_name_set(name_table, &listed_type.operations);
            operation_list.operation_names.extend(&operation_names);

            // keep the chains that lead to the operations. no chain means a call on the value itself
            let written_chains = listed_type.chains.iter();
            let mut call_chains: Vec<CallChain> = written_chains
                .map(|written_chain| to_chain(name_table, written_chain))
                .collect();
            if call_chains.is_empty() {
                call_chains.push(CallChain::Calls(Vec::new()));
            }
            operation_list.type_operations.push(TypeOperation {
                type_name,
                operation_names,
                call_chains,
            });
        }
        operation_list
    }

    /// Says whether some type of the list has an operation of this name.
    pub fn has_name(&self, operation_name: FactId) -> bool {
        self.operation_names.contains(&operation_name)
    }

    /// Says whether a call is an operation of the list. `is_type` says whether the value at the start of the chain is
    /// of a listed type. `call_chain` names the calls between that value and the operation.
    pub fn has_operation(
        &self,
        is_type: impl Fn(FactId) -> bool,
        call_chain: &[FactId],
        operation_name: FactId,
    ) -> bool {
        let has_chain = |type_operation: &TypeOperation| {
            let mut listed_chains = type_operation.call_chains.iter();
            listed_chains.any(|listed_chain| match listed_chain {
                CallChain::Any => true,
                CallChain::Calls(listed_calls) => listed_calls == call_chain,
            })
        };

        // look for an entry with the operation, the type and the chain
        self.has_name(operation_name)
            && self.type_operations.iter().any(|type_operation| {
                type_operation.operation_names.contains(&operation_name)
                    && is_type(type_operation.type_name)
                    && has_chain(type_operation)
            })
    }

    /// Says whether a construction of a type counts as an operation.
    pub fn is_constructed(&self, type_name: FactId) -> bool {
        self.constructed_types.contains(&type_name)
    }

    /// Says whether the list names no operation and no construction.
    pub fn is_empty(&self) -> bool {
        self.type_operations.is_empty() && self.constructed_types.is_empty()
    }
}

/// Returns a chain of a rule file with the places of its calls.
fn to_chain(name_table: &mut NameTable, written_chain: &str) -> CallChain {
    if written_chain == ANY_CHAIN {
        return CallChain::Any;
    }

    // give each call of the chain its place among the read's names
    let call_names = written_chain
        .split('.')
        .filter(|written_call| !written_call.is_empty())
        .map(|written_call| name_table.intern(written_call))
        .collect();
    CallChain::Calls(call_names)
}
