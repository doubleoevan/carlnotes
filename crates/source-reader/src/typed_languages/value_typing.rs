//! Gives each value of a Java, Kotlin or C# file a type, and each operation the declaration that it calls, reads or
//! constructs.
//!
//! A value has a type only if the file's own declarations and the declared types of the read settle it. Any other
//! value has no type and an operation on that value finds nothing.

// the typing's lookups of a declared member, of what a construction makes and of where a value comes from
mod constructions;
mod declared_members;
mod value_origins;

use crate::csharp_syntax::package_values::{ExtensionMethodCache, LambdaCall};
use crate::csharp_syntax::used_members::CSharpCall;
use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{
    Expression, FactId, FileFacts, NO_FACT, OperationFact, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
    to_result_id,
};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::project_types::FoundMember;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Limits the calls that the search for the value at the start of a chain follows.
pub const MAXIMUM_CHAIN_CALLS: usize = 8;

/// Holds what one operation calls, reads or constructs.
#[derive(Clone, Copy, Debug)]
pub struct OperationResolution {
    /// Holds the type of the value that the operation is on. A call through a static import is on the imported type.
    pub receiver_type: ValueType,
    /// Holds the type of what the operation yields.
    pub value_type: ValueType,
    /// Holds the member of a declared type of the read that the operation calls or reads.
    pub found_member: Option<FoundMember>,
    /// Marks the file that the map records the call under, or nothing for an operation that the map records no call
    /// for.
    pub call_file: FileId,
    /// Holds the name that the map records the call under.
    pub call_name: FactId,
    /// Holds the full name of a function outside the selection that a call with no receiver names.
    pub outside_function: FactId,
    /// Marks an operation that constructs a value of its type.
    pub is_construction: bool,
}

impl OperationResolution {
    /// Holds an operation on a value that finds nothing.
    pub(crate) const fn new(receiver_type: ValueType) -> Self {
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

    /// Keeps the member that the operation reads. The operation yields the member's declared type.
    pub(crate) fn set_member(&mut self, found_member: FoundMember) {
        self.found_member = Some(found_member);
        self.value_type = found_member.type_member.value_type;
    }
}

/// Names the member that an operation looks for and says where the lookup starts.
#[derive(Clone, Copy)]
pub(crate) struct MemberLookup {
    /// Holds the type of the value before the name.
    pub(crate) receiver_type: ValueType,
    /// Holds the member's name.
    pub(crate) member_name: FactId,
    /// Marks a name on the code's own instance. The name can also stand for a member of the types around the code.
    pub(crate) is_own: bool,
}

impl MemberLookup {
    /// Looks a name up on the type of a value alone.
    pub(crate) const fn on_value(receiver_type: ValueType, member_name: FactId) -> Self {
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
    /// Keeps the type of each expression that no operation yields.
    expression_types: Vec<Option<ValueType>>,
    /// Keeps what each operation calls, reads or constructs.
    constructions: Vec<Option<OperationResolution>>,
    /// Lists the files that declare a name with several candidates. The file references each of those files.
    pub candidate_files: Vec<FileId>,
    /// Keeps the extension methods of packages that the C# code calls.
    pub(crate) package_extensions: ExtensionMethodCache<'link>,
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
            constructions: vec![None; file_facts.operations.len()],
            candidate_files: Vec::new(),
            package_extensions: ExtensionMethodCache::new(),
        }
    }

    /// Returns the file's facts.
    pub fn file_facts(&self) -> &'link FileFacts {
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

    /// Returns what an operation calls, reads or constructs.
    pub fn resolve_operation(&mut self, operation_index: usize) -> OperationResolution {
        // type the expression that stands for what the operation yields
        self.resolve_expression(to_result_id(operation_index));

        // return the kept resolution. an index with no operation finds nothing
        self.constructions
            .get(operation_index)
            .copied()
            .flatten()
            .unwrap_or(OperationResolution::new(ValueType::NONE))
    }

    /// Returns the kept type of an expression, or no type for an expression that is not typed yet.
    fn resolved_type(&self, expression_id: FactId) -> ValueType {
        let kept_type = match to_operation_index(expression_id) {
            Some(operation_index) => self
                .constructions
                .get(operation_index)
                .copied()
                .flatten()
                .map(|operation_resolution| operation_resolution.value_type),
            None => self.expression_types.get(expression_id as usize).copied().flatten(),
        };
        kept_type.unwrap_or(ValueType::NONE)
    }

    /// Says whether an expression is typed. A missing expression counts as typed and has no type.
    fn is_resolved(&self, expression_id: FactId) -> bool {
        match to_operation_index(expression_id) {
            Some(operation_index) => self.constructions.get(operation_index).is_none_or(Option::is_some),
            None => self
                .expression_types
                .get(expression_id as usize)
                .is_none_or(Option::is_some),
        }
    }

    /// Returns the expression that an expression builds on, or the unknown expression.
    fn to_dependency(&self, expression_id: FactId) -> FactId {
        let file_facts = self.file_scope.file_facts;
        if let Some(operation_fact) =
            to_operation_index(expression_id).and_then(|operation_index| file_facts.operations.get(operation_index))
        {
            return operation_fact.receiver;
        }
        match file_facts.expression(expression_id) {
            Expression::Typed { origin_id, .. } => origin_id,
            Expression::Result { receiver_id, .. }
            | Expression::Member { receiver_id, .. }
            | Expression::LambdaInput { receiver_id, .. } => receiver_id,
            Expression::Element(collection_id) => collection_id,
            Expression::Awaited(task_id) => task_id,

            // the two values of a choice take their turn
            Expression::Choice {
                first_value,
                second_value,
            } => {
                if self.is_resolved(first_value) {
                    second_value
                } else {
                    first_value
                }
            }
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

    /// Types one expression or operation whose dependency is typed. Keeps the result.
    fn type_waiting_expression(&mut self, expression_id: FactId) {
        // type an expression that no operation yields and keep the type
        let file_facts = self.file_scope.file_facts;
        let Some(operation_index) = to_operation_index(expression_id) else {
            let value_type = self.compute_expression(expression_id);
            if let Some(kept_type) = self.expression_types.get_mut(expression_id as usize) {
                *kept_type = Some(value_type);
            }
            return;
        };

        // find what the operation calls, reads or constructs and keep the resolution
        let Some(operation_fact) = file_facts.operations.get(operation_index).copied() else {
            return;
        };
        let operation_resolution = match operation_fact.kind {
            OperationKind::Construct if file_facts.is_swift() => self.find_swift_construction(&operation_fact),
            OperationKind::Construct => self.find_construction(operation_fact.name),
            OperationKind::Call | OperationKind::BareCall => self.find_call_resolution(&operation_fact),
            OperationKind::Read | OperationKind::Write => {
                self.find_read_resolution(operation_fact.receiver, operation_fact.name)
            }
        };
        if let Some(kept_resolution) = self.constructions.get_mut(operation_index) {
            *kept_resolution = Some(operation_resolution);
        }
    }

    /// Finds the method that a call names, by the rules of the file's language.
    fn find_call_resolution(&mut self, operation_fact: &OperationFact) -> OperationResolution {
        let member_lookup = self.to_member_lookup(operation_fact.receiver, operation_fact.name);
        let argument_count = (!operation_fact.has_more_arguments).then_some(operation_fact.argument_count);
        if self.file_facts().is_csharp() {
            self.find_csharp_call(CSharpCall {
                member_lookup,
                receiver_id: operation_fact.receiver,
                is_bare: operation_fact.kind == OperationKind::BareCall,
                argument_count,
                type_argument: operation_fact.type_argument,
            })
        } else if self.file_facts().is_swift() {
            self.find_swift_call(member_lookup, operation_fact)
        } else {
            self.find_call(member_lookup, argument_count)
        }
    }

    /// Finds what a read names, by the rules of the file's language.
    fn find_read_resolution(&mut self, receiver_id: FactId, member_name: FactId) -> OperationResolution {
        let member_lookup = self.to_member_lookup(receiver_id, member_name);

        // each language finds its members in its own way
        if self.file_facts().is_csharp() {
            self.find_csharp_read(member_lookup, receiver_id)
        } else if self.file_facts().is_swift() {
            self.find_swift_read(member_lookup)
        } else {
            self.find_read(member_lookup)
        }
    }

    /// Types an expression that no operation yields.
    fn compute_expression(&mut self, expression_id: FactId) -> ValueType {
        let file_facts = self.file_scope.file_facts;
        match file_facts.expression(expression_id) {
            Expression::Unknown
            | Expression::Constant
            | Expression::FixedSizeList
            | Expression::UnlimitedSelect
            | Expression::KnownText(_)
            | Expression::Joined { .. } => ValueType::NONE,

            // take the type of the first value, or the type of the second value if the first has none
            Expression::Choice {
                first_value,
                second_value,
            } => {
                let first_type = self.resolved_type(first_value);
                if first_type.is_none() {
                    self.resolved_type(second_value)
                } else {
                    first_type
                }
            }
            Expression::Value(written_type) => self.file_scope.type_of_written(written_type),

            // Swift code can leave out the name of a type that nothing in the file says
            Expression::TypeName(NO_FACT) => ValueType::type_name(TypeRef::NONE),
            Expression::TypeName(type_name) => {
                let mut named_type = self.file_scope.type_of_name(type_name).base_type;
                if named_type.is_none() {
                    named_type = self.file_scope.find_unlisted_type(type_name);
                }

                // the name of a type is no value of the type
                if named_type.is_none() {
                    ValueType::NONE
                } else {
                    ValueType::type_name(named_type)
                }
            }

            // a declared name has the type that the code writes or else the type of the value that the name starts as
            Expression::Typed {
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
            Expression::Result {
                receiver_id,
                member_name,
            } if self.file_facts().is_csharp() => {
                let csharp_call = CSharpCall {
                    member_lookup: self.to_member_lookup(receiver_id, member_name),
                    receiver_id,
                    is_bare: false,
                    argument_count: None,
                    type_argument: NO_FACT,
                };
                self.find_csharp_call(csharp_call).value_type
            }
            Expression::Result {
                receiver_id,
                member_name,
            } => {
                self.find_call(self.to_member_lookup(receiver_id, member_name), None)
                    .value_type
            }

            // a member with no name stands for the type of a value, as Swift's `.sample()` needs it
            Expression::Member {
                receiver_id,
                member_name: NO_FACT,
            } => ValueType {
                is_type_name: true,
                ..self.resolved_type(receiver_id)
            },
            Expression::Member {
                receiver_id,
                member_name,
            } => self.find_read_resolution(receiver_id, member_name).value_type,
            Expression::Element(collection_id) => self.find_row_type(self.resolved_type(collection_id)),
            Expression::LambdaInput {
                receiver_id,
                member_name,
                parameter_position,
                ..
            } if self.file_facts().is_swift() => {
                self.find_swift_input(self.to_member_lookup(receiver_id, member_name), parameter_position)
            }
            Expression::LambdaInput {
                receiver_id,
                member_name,
                type_argument,
                parameter_position,
            } => self.find_lambda_input(LambdaCall {
                receiver_type: self.resolved_type(receiver_id),
                member_name,
                type_argument,
                parameter_position,
            }),
            Expression::Awaited(task_id) => self.resolved_type(task_id).to_awaited(),
            Expression::Own(local_type) => self.type_of_local(local_type),
        }
    }

    /// Returns the lookup of a name on a value that is typed already.
    fn to_member_lookup(&self, receiver_id: FactId, member_name: FactId) -> MemberLookup {
        MemberLookup {
            receiver_type: self.resolved_type(receiver_id),
            member_name,
            is_own: matches!(self.file_scope.file_facts.expression(receiver_id), Expression::Own(_)),
        }
    }

    /// Returns the type of an instance of a type that the file declares. Code outside every type belongs to the file's
    /// top level.
    pub fn type_of_local(&self, local_type: FactId) -> ValueType {
        // find the type among every type of the read
        let type_id = if local_type == NO_FACT {
            self.file_scope.facade_type()
        } else {
            self.file_scope.to_type_id(local_type)
        };

        // a file whose top level declares nothing has no type for its top level. the first part stands for a C# type
        if type_id == NO_FACT {
            ValueType::NONE
        } else {
            let project_types = &self.file_scope.link_index.project_types;
            ValueType::of(TypeRef::project(project_types.to_first_type_part(type_id)))
        }
    }

    /// Lists the names of the classes outside the selection that a value's type is or extends.
    pub fn list_outside_names(&self, value_type: ValueType) -> Vec<FactId> {
        list_outside_names(self.file_scope.link_index, value_type)
    }
}

/// Lists the names of the classes outside the selection that a type is or extends. The list also has each listed C#
/// type that the repository holds as source, and the base type that a C# rule file gives a listed type.
pub fn list_outside_names(link_index: &LinkIndex<'_>, value_type: ValueType) -> Vec<FactId> {
    // list the types outside the selection
    let (project_types, listed_types) = (&link_index.project_types, &link_index.listed_types);
    let outside_ancestors = project_types.list_outside_ancestors(value_type).into_iter();
    let ancestor_names = outside_ancestors.filter_map(|ancestor_type| ancestor_type.base_type.to_outside());

    // list the listed types that the repository holds as source
    let declared_type_id = value_type.base_type.to_project().filter(|_| !listed_types.is_empty());
    let declared_lineage = declared_type_id.map(|type_id| project_types.list_lineage(type_id));
    let declared_types = declared_lineage.into_iter().flatten();
    let declared_names = declared_types.filter_map(|type_id| listed_types.get(&type_id).copied());

    // add the base type of each listed type
    let value_type_lists = &link_index.linked_rules.value_type_lists;
    ancestor_names
        .chain(declared_names)
        .flat_map(|listed_name| std::iter::once(listed_name).chain(value_type_lists.find_base_type(listed_name)))
        .collect()
}
