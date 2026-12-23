//! Gives each value of a Java or Kotlin file a type, and each use the declaration that it calls, reads or constructs.
//!
//! A value has a type only if the file's own declarations and the declared types of the read settle it. Any other
//! value has no type and a use on that value finds nothing.

// the typing's lookups of a declared member, of what a use resolves to and of where a value comes from
mod declared_members;
mod use_resolutions;
mod value_origins;

use crate::jvm_syntax::declared_names::FileId;
use crate::jvm_syntax::facts::{
    FactId, JvmExpression, JvmFileFacts, JvmUseKind, NO_FACT, UNKNOWN_EXPRESSION, USE_RESULT, to_use_place,
};
use crate::jvm_syntax::file_scope::FileScope;
use crate::jvm_syntax::link_index::LinkIndex;
use crate::jvm_syntax::project_types::FoundMember;
use crate::jvm_syntax::value_types::{TypeRef, ValueType};

/// Limits the calls that the search for the value at the start of a chain follows.
pub const MAXIMUM_CHAIN_CALLS: usize = 8;

/// Holds what one use calls, reads or constructs.
#[derive(Clone, Copy, Debug)]
pub struct UseResolution {
    /// Holds the type of the value that the use is on. A call through a static import is on the imported type.
    pub receiver_type: ValueType,
    /// Holds the type of what the use yields.
    pub value_type: ValueType,
    /// Holds the member of a declared type of the read that the use calls or reads.
    pub found_member: Option<FoundMember>,
    /// Marks the file that the map records the call under, or nothing for a use that the map records no call for.
    pub call_file: FileId,
    /// Holds the name that the map records the call under.
    pub call_name: FactId,
    /// Holds the full name of a function outside the selection that a call with no receiver names.
    pub outside_function: FactId,
    /// Marks a use that constructs a value of its type.
    pub is_construction: bool,
}

impl UseResolution {
    /// Holds a use on a value that finds nothing.
    const fn new(receiver_type: ValueType) -> Self {
        Self {
            receiver_type,
            value_type: ValueType::NONE,
            found_member: None,
            call_file: NO_FACT,
            call_name: NO_FACT,
            outside_function: NO_FACT,
            is_construction: false,
        }
    }

    /// Keeps the member that the use reads. The use yields the member's declared type.
    fn set_member(&mut self, found_member: FoundMember) {
        self.found_member = Some(found_member);
        self.value_type = found_member.type_member.value_type;
    }
}

/// Names the member that a use looks for and says where the lookup starts.
#[derive(Clone, Copy)]
struct MemberLookup {
    /// Holds the type of the value before the name.
    receiver_type: ValueType,
    /// Holds the member's name.
    member_name: FactId,
    /// Marks a name on the code's own instance. The name can also stand for a member of the types around the code.
    is_own: bool,
}

impl MemberLookup {
    /// Looks a name up on the type of a value alone.
    const fn on_value(receiver_type: ValueType, member_name: FactId) -> Self {
        Self {
            receiver_type,
            member_name,
            is_own: false,
        }
    }
}

/// Types the values of one file.
#[derive(Debug)]
pub struct FileTyping<'link, 'paths> {
    /// Resolves the names that the file writes.
    pub file_scope: FileScope<'link, 'paths>,
    /// Keeps the type of each expression that no use yields.
    expression_types: Vec<Option<ValueType>>,
    /// Keeps what each use calls, reads or constructs.
    use_resolutions: Vec<Option<UseResolution>>,
    /// Lists the files that declare a name with several candidates. The file references each of those files.
    pub candidate_files: Vec<FileId>,
}

impl<'link, 'paths> FileTyping<'link, 'paths> {
    /// Starts with no typed value but the unknown expression.
    pub fn new(file_scope: FileScope<'link, 'paths>) -> Self {
        let file_facts = file_scope.file_facts;
        let mut expression_types = vec![None; file_facts.expressions.len()];
        if let Some(unknown_type) = expression_types.first_mut() {
            *unknown_type = Some(ValueType::NONE);
        }
        Self {
            file_scope,
            expression_types,
            use_resolutions: vec![None; file_facts.uses.len()],
            candidate_files: Vec::new(),
        }
    }

    /// Returns the file's facts.
    pub fn file_facts(&self) -> &'link JvmFileFacts {
        self.file_scope.file_facts
    }

    /// Returns every file of the read.
    pub fn link_index(&self) -> &'link LinkIndex<'paths> {
        self.file_scope.link_index
    }

    /// Returns the type of an expression.
    pub fn type_of(&mut self, expression_id: FactId) -> ValueType {
        self.resolve_expression(expression_id);
        self.resolved_type(expression_id)
    }

    /// Returns what a use calls, reads or constructs.
    pub fn resolve_use(&mut self, use_place: usize) -> UseResolution {
        // type the expression that stands for what the use yields
        let use_id = FactId::try_from(use_place).map_or(NO_FACT, |use_id| USE_RESULT | use_id);
        self.resolve_expression(use_id);

        // return the kept resolution. a place with no use finds nothing
        self.use_resolutions
            .get(use_place)
            .copied()
            .flatten()
            .unwrap_or(UseResolution::new(ValueType::NONE))
    }

    /// Returns the kept type of an expression, or no type for an expression that is not typed yet.
    fn resolved_type(&self, expression_id: FactId) -> ValueType {
        let kept_type = match to_use_place(expression_id) {
            Some(use_place) => self
                .use_resolutions
                .get(use_place)
                .copied()
                .flatten()
                .map(|use_resolution| use_resolution.value_type),
            None => self.expression_types.get(expression_id as usize).copied().flatten(),
        };
        kept_type.unwrap_or(ValueType::NONE)
    }

    /// Says whether an expression is typed. A missing expression counts as typed and has no type.
    fn is_resolved(&self, expression_id: FactId) -> bool {
        match to_use_place(expression_id) {
            Some(use_place) => self.use_resolutions.get(use_place).is_none_or(Option::is_some),
            None => self
                .expression_types
                .get(expression_id as usize)
                .is_none_or(Option::is_some),
        }
    }

    /// Returns the expression that an expression builds on, or the unknown expression.
    fn to_dependency(&self, expression_id: FactId) -> FactId {
        let file_facts = self.file_scope.file_facts;
        if let Some(jvm_use) = to_use_place(expression_id).and_then(|use_place| file_facts.uses.get(use_place)) {
            return jvm_use.receiver;
        }
        match file_facts.expression(expression_id) {
            JvmExpression::Typed { origin_id, .. } => origin_id,
            JvmExpression::Result { receiver_id, .. } | JvmExpression::Member { receiver_id, .. } => receiver_id,
            JvmExpression::Element(collection_id) => collection_id,
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Types an expression after the expressions that it builds on. The list of waiting expressions always ends
    /// because an expression only builds on earlier expressions. A long chain of calls costs no stack.
    fn resolve_expression(&mut self, expression_id: FactId) {
        let mut waiting_ids = vec![expression_id];
        while let Some(waiting_id) = waiting_ids.last().copied() {
            // drop an expression that is typed already
            if self.is_resolved(waiting_id) {
                waiting_ids.pop();
                continue;
            }

            // type the expression that the waiting expression builds on first
            let dependency_id = self.to_dependency(waiting_id);
            if !self.is_resolved(dependency_id) {
                waiting_ids.push(dependency_id);
                continue;
            }

            // type the waiting expression. its dependency is typed by now
            self.type_waiting_expression(waiting_id);
            waiting_ids.pop();
        }
    }

    /// Types one expression or use whose dependency is typed. Keeps the result.
    fn type_waiting_expression(&mut self, expression_id: FactId) {
        // type an expression that no use yields and keep the type
        let file_facts = self.file_scope.file_facts;
        let Some(use_place) = to_use_place(expression_id) else {
            let value_type = self.compute_expression(expression_id);
            if let Some(kept_type) = self.expression_types.get_mut(expression_id as usize) {
                *kept_type = Some(value_type);
            }
            return;
        };

        // find what the use calls, reads or constructs and keep the resolution
        let Some(jvm_use) = file_facts.uses.get(use_place).copied() else {
            return;
        };
        let member_lookup = self.to_member_lookup(jvm_use.receiver, jvm_use.name);
        let use_resolution = match jvm_use.kind {
            JvmUseKind::Construct => self.find_construction(jvm_use.name),
            JvmUseKind::Call | JvmUseKind::BareCall => {
                let argument_count = (!jvm_use.has_more_arguments).then_some(jvm_use.argument_count);
                self.find_call(member_lookup, argument_count)
            }
            JvmUseKind::Read => self.find_read(member_lookup),
        };
        if let Some(kept_resolution) = self.use_resolutions.get_mut(use_place) {
            *kept_resolution = Some(use_resolution);
        }
    }

    /// Types an expression that no use yields.
    fn compute_expression(&mut self, expression_id: FactId) -> ValueType {
        let file_facts = self.file_scope.file_facts;
        match file_facts.expression(expression_id) {
            JvmExpression::Unknown | JvmExpression::Constant | JvmExpression::Joined { .. } => ValueType::NONE,
            JvmExpression::Value(written_type) => self.file_scope.type_of_written(written_type),
            JvmExpression::TypeName(type_name) => {
                let named_type = self.file_scope.type_of_name(type_name);
                if named_type.base_type.is_none() {
                    ValueType::NONE
                } else {
                    ValueType::type_name(named_type.base_type)
                }
            }

            // a declared name has the type that the code writes or else the type of the value that the name starts as
            JvmExpression::Typed {
                written_type,
                origin_id,
            } => {
                let declared_type = self.file_scope.type_of_written(written_type);
                if declared_type.is_none() {
                    self.resolved_type(origin_id)
                } else {
                    declared_type
                }
            }

            // a call has the type that its method returns. a read has the type of its member
            JvmExpression::Result {
                receiver_id,
                member_name,
            } => {
                self.find_call(self.to_member_lookup(receiver_id, member_name), None)
                    .value_type
            }
            JvmExpression::Member {
                receiver_id,
                member_name,
            } => {
                self.find_read(self.to_member_lookup(receiver_id, member_name))
                    .value_type
            }
            JvmExpression::Element(collection_id) => self.resolved_type(collection_id).to_element(),
            JvmExpression::Own(local_type) => self.to_own_type(local_type),
        }
    }

    /// Returns the lookup of a name on a value that is typed already.
    fn to_member_lookup(&self, receiver_id: FactId, member_name: FactId) -> MemberLookup {
        MemberLookup {
            receiver_type: self.resolved_type(receiver_id),
            member_name,
            is_own: matches!(
                self.file_scope.file_facts.expression(receiver_id),
                JvmExpression::Own(_)
            ),
        }
    }

    /// Returns the type of the instance that code belongs to. Code outside every type belongs to the file's top
    /// level.
    fn to_own_type(&self, local_type: FactId) -> ValueType {
        // find the type among every type of the read. code outside every type belongs to the file's top level
        let type_id = if local_type == NO_FACT {
            self.file_scope.facade_type()
        } else {
            self.file_scope.to_type_id(local_type)
        };

        // a file whose top level declares nothing has no type for its top level
        if type_id == NO_FACT {
            ValueType::NONE
        } else {
            ValueType::of(TypeRef::project(type_id))
        }
    }

    /// Lists the classes outside the selection that a value's type is or extends, by their full names.
    pub fn list_outside_names(&self, value_type: ValueType) -> Vec<FactId> {
        let project_types = &self.file_scope.link_index.project_types;
        let outside_ancestors = project_types.list_outside_ancestors(value_type).into_iter();
        outside_ancestors
            .filter_map(|ancestor_type| ancestor_type.base_type.to_outside())
            .collect()
    }
}
