//! Holds what the checks of a language with a link step share: the names of a check, the operations of a rule list and
//! a found candidate.
//!
//! The link compares the places of names, never their texts. A rule list gives each of its names a place first.

use std::collections::HashSet;
use std::hash::BuildHasherDefault;
use std::sync::Arc;

use serde::Deserialize;

use crate::name_table::{FactId, FactIdHasher, NameTable};

/// Stands for any number of calls between a value and an operation.
const ANY_CHAIN: &str = "*";

/// Limits an observation's length. The reader of a result rejects a longer one.
const MAXIMUM_OBSERVATION_BYTES: usize = 256;

/// Holds the places of the names of one list.
pub type NameSet = HashSet<FactId, BuildHasherDefault<FactIdHasher>>;

/// Gives the names of a language's rule lists their places.
pub trait RuleNames {
    /// Adds the full name of a type and returns its place.
    fn add_type(&mut self, name_table: &mut NameTable, full_name: &str) -> FactId;

    /// Adds the name of an operation and returns its place.
    fn add_operation(&mut self, name_table: &mut NameTable, operation_name: &str) -> FactId {
        name_table.intern(operation_name)
    }
}

/// Names a check and the subject that its candidates belong to.
#[derive(Clone, Debug)]
pub struct CheckName {
    /// Names the check.
    pub check_name: String,
    /// Names the subject.
    pub subject: String,
}

impl CheckName {
    /// Copies the names of a rule.
    pub fn new(check_name: &str, check_subject: &str) -> Self {
        Self {
            check_name: check_name.to_owned(),
            subject: check_subject.to_owned(),
        }
    }
}

/// Holds one line that a check found, with the operation that the check saw there.
#[derive(Debug)]
pub struct FoundCandidate<'rules> {
    /// Holds the line.
    pub line: u32,
    /// Names the check and its subject.
    pub check_name: &'rules CheckName,
    /// Names the operation by a type and its member, by a function or by an annotation. Never holds an argument's text.
    pub operation_text: String,
    /// Holds the path and the line of the query in the method that a call in a loop reaches.
    pub query_location: Option<(&'rules str, u32)>,
    /// Says whether the value that the check found holds request data.
    pub has_request_data: bool,
    /// Names the function that passes the rows of the operation if the file gets them from other code.
    pub sender_name: Option<Arc<str>>,
}

impl<'rules> FoundCandidate<'rules> {
    /// Returns the candidate of an operation. Many candidates can repeat one long name, so its text is cut here.
    pub fn new(candidate_line: u32, check_name: &'rules CheckName, mut operation_text: String) -> Self {
        cut_observation(&mut operation_text);
        operation_text.shrink_to_fit();
        Self {
            line: candidate_line,
            check_name,
            operation_text,
            query_location: None,
            has_request_data: false,
            sender_name: None,
        }
    }
}

/// Cuts a text to the length that the reader of a result accepts.
pub fn cut_observation(observation_text: &mut String) {
    observation_text.truncate(observation_text.floor_char_boundary(MAXIMUM_OBSERVATION_BYTES));
}

/// Names a type, its operations and the chains of calls between a value of the type and an operation.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TypeOperations {
    /// Holds the type's full name.
    #[serde(rename = "type")]
    pub type_name: String,
    /// Lists the operations.
    #[serde(default)]
    pub operations: Vec<String>,
    /// Lists the chains as dotted call names. No chain stands for a call on the value itself, `*` for any number
    /// of calls.
    #[serde(default)]
    pub chains: Vec<String>,
    /// Counts a construction of the type as an operation.
    #[serde(default)]
    pub is_constructed: bool,
}

/// Holds the calls that can stand between a value and an operation.
#[derive(Clone, Debug)]
enum CallChain {
    /// Allows any number of calls.
    Any,
    /// Names the calls in their order in the code. No call stands for the value itself.
    Calls(Vec<FactId>),
}

/// Holds the operations of one listed type.
#[derive(Clone, Debug)]
struct TypeOperation {
    /// Names the type by its full name.
    type_name: FactId,
    /// Lists the operations.
    operation_names: NameSet,
    /// Lists the chains that can lead from a value of the type to an operation.
    call_chains: Vec<CallChain>,
}

/// Holds the operations of one rule list.
#[derive(Clone, Debug, Default)]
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
    pub fn new(
        rule_names: &mut impl RuleNames,
        name_table: &mut NameTable,
        type_operations: &[TypeOperations],
    ) -> Self {
        let mut operation_list = Self::default();
        for listed_type in type_operations {
            // give the type its place and keep a type whose construction counts.
            // a type with no operation has no chains to keep
            let type_name = rule_names.add_type(name_table, &listed_type.type_name);
            if listed_type.is_constructed {
                operation_list.constructed_types.insert(type_name);
            }
            if listed_type.operations.is_empty() {
                continue;
            }

            // keep the operations of the type
            let listed_operations = listed_type.operations.iter();
            let operation_names: NameSet = listed_operations
                .map(|operation_name| rule_names.add_operation(name_table, operation_name))
                .collect();
            operation_list.operation_names.extend(&operation_names);

            // keep the chains that lead to the operations. no chain means a call on the value itself
            let written_chains = listed_type.chains.iter();
            let mut call_chains: Vec<CallChain> = written_chains
                .map(|written_chain| to_chain(rule_names, name_table, written_chain))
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
fn to_chain(rule_names: &mut impl RuleNames, name_table: &mut NameTable, written_chain: &str) -> CallChain {
    if written_chain == ANY_CHAIN {
        return CallChain::Any;
    }

    // give each call of the chain its place among the read's names
    let call_names = written_chain
        .split('.')
        .filter(|written_call| !written_call.is_empty())
        .map(|written_call| rule_names.add_operation(name_table, written_call))
        .collect();
    CallChain::Calls(call_names)
}
