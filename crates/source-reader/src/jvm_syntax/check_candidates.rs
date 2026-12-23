//! Holds a use with the value that its chain of calls starts at, and the candidate that a check finds. The Java and
//! Kotlin checks share both.

use crate::jvm_syntax::facts::{FactId, JvmUse, JvmUseKind, NO_FACT};
use crate::jvm_syntax::linked_rules::{CheckName, OperationList};
use crate::jvm_syntax::value_types::ValueType;
use crate::jvm_syntax::value_typing::{FileTyping, UseResolution};

/// Holds one line that a check found, with the operation that the check saw there.
#[derive(Debug)]
pub struct FoundCandidate<'rules> {
    /// Holds the line.
    pub line: u32,
    /// Names the check and its subject.
    pub check_name: &'rules CheckName,
    /// Names the operation by a type and its member, by a function or by an annotation. Never holds an argument's text.
    pub operation_text: String,
}

/// Holds one use with what the link knows about it.
#[derive(Debug)]
pub struct UsedOperation {
    /// Holds the use.
    pub jvm_use: JvmUse,
    /// Holds what the use calls, reads or constructs.
    pub use_resolution: UseResolution,
    /// Marks a call. Any other use reads a member or constructs a type.
    pub is_call: bool,
    /// Holds the type of the value that the use's chain of calls starts at.
    pub root_type: ValueType,
    /// Lists the classes outside the selection that the chain's first value is or extends.
    pub root_names: Vec<FactId>,
    /// Names the calls between that value and the use.
    pub call_chain: Vec<FactId>,
}

impl UsedOperation {
    /// Reads a use and the value that its chain of calls starts at.
    pub fn read(file_typing: &mut FileTyping<'_, '_>, use_place: usize) -> Option<Self> {
        // resolve what the use calls, reads or constructs
        let jvm_use = file_typing.file_facts().uses.get(use_place).copied()?;
        let use_resolution = file_typing.resolve_use(use_place);

        // find the value that a call's chain starts at. any other use starts at its receiver
        let is_call = matches!(jvm_use.kind, JvmUseKind::Call | JvmUseKind::BareCall);
        let (root_type, call_chain) = if is_call {
            file_typing.find_chain_root(use_place)
        } else {
            (use_resolution.receiver_type, Vec::new())
        };
        Some(Self {
            jvm_use,
            use_resolution,
            is_call,
            root_names: file_typing.list_outside_names(root_type),
            root_type,
            call_chain,
        })
    }

    /// Says whether the use is a call that a list names for the type and the chain of the use.
    pub fn is_listed(&self, operation_list: &OperationList) -> bool {
        let is_root = |type_name: FactId| self.root_names.contains(&type_name);
        self.is_call && operation_list.has_operation(is_root, &self.call_chain, self.jvm_use.name)
    }

    /// Says whether the use constructs a type whose construction a list counts as an operation.
    pub fn constructs_listed(&self, operation_list: &OperationList) -> bool {
        let constructed_name = self.use_resolution.value_type.base_type.to_outside();
        self.use_resolution.is_construction
            && constructed_name.is_some_and(|type_name| operation_list.is_constructed(type_name))
    }

    /// Returns the candidate of a check at the use's line. A construction is named by its type alone.
    pub fn to_candidate<'rules>(
        &self,
        file_typing: &FileTyping<'_, '_>,
        check_name: &'rules CheckName,
    ) -> FoundCandidate<'rules> {
        let operation_text = if self.use_resolution.is_construction {
            describe_operation(file_typing, self.use_resolution.value_type, &[], NO_FACT)
        } else {
            describe_operation(file_typing, self.root_type, &self.call_chain, self.jvm_use.name)
        };
        FoundCandidate {
            line: self.jvm_use.line,
            check_name,
            operation_text,
        }
    }
}

/// Names an operation by the own name of its type, the calls of its chain and its own name, such as
/// `OrderRepository.findAll`.
fn describe_operation(
    file_typing: &FileTyping<'_, '_>,
    value_type: ValueType,
    call_chain: &[FactId],
    operation_name: FactId,
) -> String {
    // name a type of the read and a class outside the selection by its own name
    let link_index = file_typing.link_index();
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
