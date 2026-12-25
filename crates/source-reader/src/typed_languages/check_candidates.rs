//! Holds an operation with the value that its chain of calls starts at, and the candidate that a check finds. The
//! checks of Java, Kotlin and C# share both.

pub use crate::linked_checks::FoundCandidate;
use crate::linked_checks::{CheckName, OperationList};
use crate::typed_languages::facts::{FactId, NO_FACT, OperationFact, OperationKind};
use crate::typed_languages::link_index::{LinkIndex, to_name_without_type_count};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

/// Holds one operation with what the link knows about it.
#[derive(Debug)]
pub struct UsedOperation {
    /// Holds the operation.
    pub operation_fact: OperationFact,
    /// Holds what the operation calls, reads or constructs.
    pub operation_resolution: OperationResolution,
    /// Marks a call. Any other operation reads a member or constructs a type.
    pub is_call: bool,
    /// Holds the type of the value that the operation's chain of calls starts at.
    pub root_type: ValueType,
    /// Lists the classes outside the selection that the chain's first value is or extends.
    pub root_names: Vec<FactId>,
    /// Names the calls between that value and the operation.
    pub call_chain: Vec<FactId>,
}

impl UsedOperation {
    /// Reads an operation and the value that its chain of calls starts at. Returns nothing for an operation on a member
    /// that only another part of a split read declares.
    pub fn read(file_typing: &mut FileTyping<'_, '_>, operation_index: usize) -> Option<Self> {
        // resolve what the operation calls, reads or constructs
        let operation_fact = file_typing.file_facts().operations.get(operation_index).copied()?;
        let operation_resolution = file_typing.resolve_operation(operation_index);
        if operation_resolution.value_type.is_unread() {
            return None;
        }

        // find the value that a call's chain starts at. any other operation starts at its receiver
        let is_call = matches!(operation_fact.kind, OperationKind::Call | OperationKind::BareCall);
        let (root_type, call_chain) = if is_call {
            file_typing.find_chain_root(operation_index)
        } else {
            (operation_resolution.receiver_type, Vec::new())
        };
        Some(Self {
            operation_fact,
            operation_resolution,
            is_call,
            root_names: file_typing.list_outside_names(root_type),
            root_type,
            call_chain,
        })
    }

    /// Says whether the operation is a call that a list names for the type and the chain of the operation.
    pub fn is_listed(&self, operation_list: &OperationList) -> bool {
        let is_root = |type_name: FactId| self.root_names.contains(&type_name);
        self.is_call && operation_list.has_operation(is_root, &self.call_chain, self.operation_fact.name)
    }

    /// Says whether the operation constructs a type whose construction a list counts as an operation.
    pub fn constructs_listed(&self, operation_list: &OperationList) -> bool {
        let constructed_name = self.operation_resolution.value_type.base_type.to_outside();
        self.operation_resolution.is_construction
            && constructed_name.is_some_and(|type_name| operation_list.is_constructed(type_name))
    }

    /// Returns the candidate of a check at the operation's line. A construction is named by its type alone.
    pub fn to_candidate<'rules>(
        &self,
        file_typing: &FileTyping<'_, '_>,
        check_name: &'rules CheckName,
    ) -> FoundCandidate<'rules> {
        let link_index = file_typing.link_index();
        let operation_text = if self.operation_resolution.is_construction {
            describe_operation(link_index, self.operation_resolution.value_type, &[], NO_FACT)
        } else {
            describe_operation(link_index, self.root_type, &self.call_chain, self.operation_fact.name)
        };

        // the candidate cuts a text that is too long
        FoundCandidate::new(self.operation_fact.line, check_name, operation_text)
    }
}

/// Names an operation by the own name of its type, the calls of its chain and its own name, such as
/// `OrderRepository.findAll`.
pub fn describe_operation(
    link_index: &LinkIndex<'_>,
    value_type: ValueType,
    call_chain: &[FactId],
    operation_name: FactId,
) -> String {
    // name a type of the read and a class outside the selection by its own name
    let type_text = match (value_type.base_type.to_project(), value_type.base_type.to_outside()) {
        (Some(type_id), _) => {
            let project_type = link_index.project_types.get(type_id);
            link_index
                .name_table
                .text(project_type.map_or(NO_FACT, |project_type| project_type.name))
        }
        (None, Some(outside_name)) => to_own_name(link_index.name_table.text(outside_name)),
        (None, None) => "",
    };
    let type_text = to_name_without_type_count(type_text).unwrap_or(type_text);

    // join the names that the code writes, one after another
    let chain_texts = call_chain
        .iter()
        .map(|call_name| link_index.name_table.text(*call_name));
    let own_text = to_own_name(link_index.name_table.text(operation_name));
    let name_texts = [type_text].into_iter().chain(chain_texts).chain([own_text]);
    let written_texts: Vec<&str> = name_texts.filter(|name_text| !name_text.is_empty()).collect();
    written_texts.join(".")
}

/// Returns the last name of a dotted name.
pub fn to_own_name(dotted_name: &str) -> &str {
    dotted_name.rsplit('.').next().unwrap_or(dotted_name)
}
