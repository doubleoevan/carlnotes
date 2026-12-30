//! Keeps the extensions that continue a type outside the repository: what they add to its values, the protocols that
//! they give it and the types that they declare inside it.

use std::collections::{HashMap, HashSet};

use crate::swift_syntax::function_inputs::SwiftSignatures;
use crate::swift_syntax::swift_names::OpenExtension;
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::project_types::{MEMBER_STATIC, TypeMember};
use crate::typed_languages::value_types::ValueType;

/// Limits the extensions that add a member of one name to types outside the repository.
const MAXIMUM_NAMED_EXTENSIONS: usize = 256;

/// Holds the extensions of types outside the repository.
#[derive(Debug, Default)]
pub(super) struct OutsideExtensions {
    /// Finds an extension by its index among every type. One of a type alias can continue a type on each platform.
    extended_types: HashMap<u32, Vec<OpenExtension>>,
    /// Finds the extensions by the name of a member that they add.
    member_extensions: HashMap<FactId, Vec<OpenExtension>>,
    /// Finds the extensions of a type by the type's name.
    type_extensions: HashMap<FactId, Vec<OpenExtension>>,
    /// Finds the extensions that give a type a protocol of the repository, by the type's name.
    adopting_extensions: HashMap<FactId, Vec<OpenExtension>>,
    /// Holds the types outside the repository that a type of the repository inherits from.
    inherited_types: HashSet<FactId>,
    /// Marks the names of the members that the types of the repository have, with one bit for a member of a type itself
    /// and one for a member of its values.
    member_marks: Vec<u64>,
    /// Holds the name of every subscript.
    subscript_name: Option<FactId>,
}

impl OutsideExtensions {
    /// Says which name every subscript has. Its labels tell one from another.
    pub(super) fn set_subscript_name(&mut self, subscript_name: Option<FactId>) {
        self.subscript_name = subscript_name;
    }

    /// Keeps an extension.
    pub(super) fn add_extension(&mut self, outside_extension: OpenExtension) {
        self.extended_types
            .insert(outside_extension.type_id, vec![outside_extension]);
        self.add_type_extension(outside_extension);
    }

    /// Keeps an extension under the types that its alias stands for.
    pub(super) fn set_extended_types(&mut self, type_id: u32, outside_extensions: Vec<OpenExtension>) {
        for outside_extension in &outside_extensions {
            self.add_type_extension(*outside_extension);
        }
        self.extended_types.insert(type_id, outside_extensions);
    }

    /// Lists an extension under the name of its type.
    fn add_type_extension(&mut self, outside_extension: OpenExtension) {
        let type_extensions = self.type_extensions.entry(outside_extension.extended_name).or_default();
        type_extensions.push(outside_extension);
    }

    /// Takes out an extension that continues a type of the repository.
    pub(super) fn remove_extension(&mut self, type_id: u32) {
        self.extended_types.remove(&type_id);
    }

    /// Lists every extension once, in the order of the read.
    pub(super) fn list_extensions(&self) -> Vec<OpenExtension> {
        let first_extensions = self
            .extended_types
            .values()
            .filter_map(|outside_extensions| outside_extensions.first());
        let mut outside_extensions: Vec<OpenExtension> = first_extensions.copied().collect();
        // Sort extensions before resolving members.
        outside_extensions.sort_by_key(|outside_extension| outside_extension.type_id);
        outside_extensions
    }

    /// Lists an extension with each type that it continues.
    pub(super) fn find_extension(&self, type_id: u32) -> &[OpenExtension] {
        self.extended_types.get(&type_id).map_or(&[], Vec::as_slice)
    }

    /// Lists the extensions of a type.
    pub(super) fn list_type_extensions(&self, type_name: FactId) -> &[OpenExtension] {
        self.type_extensions.get(&type_name).map_or(&[], Vec::as_slice)
    }

    /// Lists the extensions that add a member of a name.
    pub(super) fn list_member_extensions(&self, member_name: FactId) -> &[OpenExtension] {
        self.member_extensions.get(&member_name).map_or(&[], Vec::as_slice)
    }

    /// Lists the extensions that give a type a protocol of the repository.
    pub(super) fn list_adopting_extensions(&self, type_name: FactId) -> &[OpenExtension] {
        self.adopting_extensions.get(&type_name).map_or(&[], Vec::as_slice)
    }

    /// Adds the names of the members of a type, or of an extension of a type outside the repository.
    pub(super) fn add_member_names(
        &mut self,
        type_id: u32,
        type_members: &[TypeMember],
        swift_signatures: &SwiftSignatures,
    ) {
        let Some(outside_extensions) = self.extended_types.get(&type_id) else {
            // mark each name of a type that the project declares. a subscript has its labels in the place of a name
            for type_member in type_members {
                let member_name = if Some(type_member.name) == self.subscript_name {
                    swift_signatures.to_labels(type_member.labels)
                } else {
                    type_member.name
                };
                // Remember the name and its enclosing declaration.
                self.add_member_mark(member_name, type_member.flags & MEMBER_STATIC != 0);
            }
            return;
        };

        // list an extension of an outside type by each of its names
        for type_member in type_members {
            let named_extensions = self.member_extensions.entry(type_member.name).or_default();
            let is_listed = named_extensions
                .last()
                .is_some_and(|last_extension| last_extension.type_id == type_id);

            // two members of one name in an extension count once
            if named_extensions.len() < MAXIMUM_NAMED_EXTENSIONS && !is_listed {
                named_extensions.extend_from_slice(outside_extensions);
            }
        }
    }

    /// Marks the name of a member that a type of the repository has.
    fn add_member_mark(&mut self, member_name: FactId, is_static: bool) {
        if member_name == NO_FACT {
            return;
        }
        let (mark_index, name_mark) = to_name_mark(member_name, is_static);
        if self.member_marks.len() <= mark_index {
            self.member_marks.resize(mark_index + 1, 0);
        }

        // set the mark of the name
        if let Some(member_marks) = self.member_marks.get_mut(mark_index) {
            *member_marks |= name_mark;
        }
    }

    /// Says whether a type of the repository has a member of a name, on the type itself or on its values.
    pub(super) fn has_member_name(&self, member_name: FactId, is_static: bool) -> bool {
        let (mark_index, name_mark) = to_name_mark(member_name, is_static);
        self.member_marks
            .get(mark_index)
            .is_some_and(|member_marks| member_marks & name_mark != 0)
    }

    /// Says whether a type of the repository has what an operation reads or calls. The labels of a call tell one
    /// subscript from another.
    pub(super) fn has_member(&self, member_name: FactId, call_labels: Option<FactId>, is_static: bool) -> bool {
        if Some(member_name) == self.subscript_name {
            call_labels.is_some_and(|call_labels| self.has_member_name(call_labels, is_static))
        } else {
            self.has_member_name(member_name, is_static)
        }
    }

    /// Keeps the types above a type. An extension can give a type outside the repository a protocol of the repository,
    /// as `extension UIView: Reusable {}` does.
    pub(super) fn add_supertypes(&mut self, type_id: u32, supertypes: &[ValueType]) {
        let outside_types = supertypes
            .iter()
            .filter_map(|supertype| supertype.base_type.to_outside());
        self.inherited_types.extend(outside_types);

        // the values of an outside type get what the extensions of the protocol declare
        let has_own_protocol = supertypes
            .iter()
            .any(|supertype| supertype.base_type.to_project().is_some());
        let outside_extensions = self.extended_types.get(&type_id).into_iter().flatten();
        // Index each extension that adopts a local protocol.
        for outside_extension in outside_extensions.filter(|_| has_own_protocol) {
            let adopting_extensions = self
                .adopting_extensions
                .entry(outside_extension.extended_name)
                .or_default();
            // Bound the candidate list for a common name.
            if adopting_extensions.len() < MAXIMUM_NAMED_EXTENSIONS {
                adopting_extensions.push(*outside_extension);
            }
        }
    }

    /// Says whether a type of the repository inherits from a type outside it.
    pub(super) fn is_inherited(&self, type_name: FactId) -> bool {
        self.inherited_types.contains(&type_name)
    }

    /// Says whether a type outside the repository can have a member of a name from a protocol of the repository.
    pub(super) fn has_adopted_member(&self, member_name: FactId, is_static: bool) -> bool {
        !self.adopting_extensions.is_empty() && self.has_member_name(member_name, is_static)
    }
}

/// Returns the index of a name among the marks and its bit there.
fn to_name_mark(member_name: FactId, is_static: bool) -> (usize, u64) {
    let mark_number = u64::from(member_name) * 2 + u64::from(is_static);
    let mark_bits = u64::from(u64::BITS);
    ((mark_number / mark_bits) as usize, 1 << (mark_number % mark_bits))
}
