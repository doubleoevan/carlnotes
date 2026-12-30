//! Finds what the repository's extensions add to types outside it: a member such as `date.isToday`, and an initializer
//! such as `Color(hex: text)`.

mod initializers;

use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::argument_labels::find_parameter;
use crate::swift_syntax::swift_names::OpenExtension;
use crate::swift_syntax::used_members::WantedName;
use crate::typed_languages::facts::{FactId, OperationFact};
use crate::typed_languages::project_types::{FoundMember, MEMBER_INTERNAL, MEMBER_STATIC, MEMBER_SUSPEND};
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::{FileTyping, MemberLookup};

/// Ends the name of a type that is surely a protocol.
const PROTOCOL_ENDING: &str = "Protocol";

/// Says how far a file looks for an extension.
#[derive(Clone, Copy)]
enum ExtensionReach {
    /// Looks into the file's own modules.
    Own,
    /// Looks into the modules that some file of the file's own modules imports.
    Imported,
    /// Looks into every module that those import too. The compiler finds the member of an extension there as well.
    Behind,
}

impl ExtensionReach {
    /// Lists how far a file looks in the order of the search.
    const ALL: [Self; 3] = [Self::Own, Self::Imported, Self::Behind];
}

/// Holds the member of an extension that continues a type outside the repository.
#[derive(Clone, Copy)]
pub(super) struct OutsideMember {
    /// Holds the member.
    pub(super) found_member: FoundMember,
    /// Says that a value without the extension has such a member too.
    has_platform_member: bool,
    /// Says that the platform's member can be the one that the operation means.
    pub(super) is_open: bool,
}

/// Holds the member that the extensions of one type give its values.
#[derive(Clone, Copy)]
struct ExtendedMember {
    /// Holds the member.
    found_member: FoundMember,
    /// Says that the member is a function that gets a value for each parameter.
    is_filled: bool,
    /// Says that only some values of the type have the member.
    is_constrained: bool,
}

impl FileTyping<'_, '_> {
    /// Finds the function of an extension that a call calls. If the platform has such a function too, a value shows it:
    /// `defaults.bool(forKey: .isSignedIn)` calls the one for the app's own keys.
    pub(super) fn find_outside_function(
        &mut self,
        member_lookup: MemberLookup,
        operation_fact: &OperationFact,
    ) -> Option<FoundMember> {
        let link_index = self.link_index();
        let call_labels = link_index.name_table.text(operation_fact.labels);
        let outside_member = self.find_outside_member(member_lookup, WantedName::Function(call_labels))?;

        // code calls an async function only with `await`, and the platform's one of the same name is none
        let is_async = outside_member.found_member.type_member.flags & MEMBER_SUSPEND != 0;
        let is_settled = if is_async {
            operation_fact.is_awaited || !outside_member.has_platform_member
        } else {
            !outside_member.is_open
        };
        // Keep a settled result or an asynchronous alternative.
        if is_settled || is_async {
            return is_settled.then_some(outside_member.found_member);
        }

        // compare each value of the call with the parameter that takes it
        let signatures = &link_index.swift_names.signatures;
        let signature_index = outside_member.found_member.type_member.labels;
        let parameter_labels = link_index.name_table.text(signatures.to_labels(signature_index));
        let argument_ids = self.file_facts().list_arguments(operation_fact).to_vec();
        let mut labeled_arguments = call_labels.split_terminator(':').zip(argument_ids).enumerate();
        let takes_own_value = labeled_arguments.any(|(argument_index, (argument_label, argument_id))| {
            // Match the argument against its declared parameter label.
            let parameter_index = find_parameter(parameter_labels, argument_label, argument_index);
            let parameter_type = parameter_index.map_or(ValueType::NONE, |parameter_index| {
                signatures.find_type(signature_index, parameter_index, None)
            });

            // the platform's function takes no type of the repository
            parameter_type.base_type.to_project().is_some() && {
                let argument_type = self.find_known_type(argument_id);
                self.is_value_of(argument_type, parameter_type)
            }
        });
        takes_own_value.then_some(outside_member.found_member)
    }

    /// Finds the member of an extension that continues a type outside the repository.
    pub(super) fn find_outside_member(
        &self,
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
    ) -> Option<OutsideMember> {
        let link_index = self.file_scope.link_index;
        let MemberLookup {
            receiver_type,
            member_name,
            ..
        } = member_lookup;
        let outside_extensions = &link_index.swift_names.outside_extensions;
        let member_extensions = outside_extensions.list_member_extensions(member_name);
        if member_extensions.is_empty()
            && !outside_extensions.has_adopted_member(member_name, receiver_type.is_type_name)
        {
            // Ignore members absent from every applicable extension.
            return None;
        }

        // the extensions of the nearest type that the value is known to have come first
        let platform_members = &link_index.linked_rules.swift_value_lists.platform_members;
        let is_platform_member = |receiver_name: FactId, wanted_name: WantedName<'_>| {
            platform_members.has_member(Some(receiver_name), member_name, wanted_name)
        };
        let receiver_names = self.list_receiver_names(receiver_type);
        for (receiver_index, receiver_name) in receiver_names.iter().copied().enumerate() {
            // Follow inherited names after the receiver.
            let mut inherited_names = receiver_names.iter().skip(receiver_index);
            let has_platform_member =
                inherited_names.any(|inherited_name| is_platform_member(*inherited_name, wanted_name));
            let is_open = is_platform_member(receiver_name, wanted_name);

            // the type itself comes before the ones that it inherits, unless only some of its values have the member
            let type_extensions: Vec<OpenExtension> = member_extensions
                .iter()
                .filter(|outside_extension| outside_extension.extended_name == receiver_name)
                .copied()
                .collect();
            if let Some(type_member) = self.find_type_member(&type_extensions, member_lookup, wanted_name) {
                return Some(OutsideMember {
                    found_member: type_member.found_member,
                    has_platform_member,
                    is_open: if type_member.is_filled {
                        is_platform_member(receiver_name, wanted_name.to_filled())
                    } else {
                        is_open || type_member.is_constrained && has_platform_member
                    },
                });
            }

            // a member that the type inherits comes before one of a protocol. the platform's own member ends the search
            let adopted_member = ExtensionReach::ALL.into_iter().find_map(|extension_reach| {
                self.find_adopted_member(receiver_name, member_lookup, wanted_name, extension_reach)
            });
            if let Some(found_member) = adopted_member {
                return Some(OutsideMember {
                    found_member,
                    has_platform_member,
                    is_open: has_platform_member,
                });
            } else if is_open {
                return None;
            }
        }

        // a common name on any other value is most often one outside the repository, and a value of no known type can
        // have a type of the repository with such a member. any other name can lead to the only file that declares it
        let common_members = &link_index.linked_rules.swift_value_lists.common_members;
        let receiver_name = receiver_names.first().copied();
        let is_own_name = || {
            let call_labels = wanted_name
                .labels()
                .and_then(|labels| link_index.name_table.find(labels));
            outside_extensions.has_member(member_name, call_labels, receiver_type.is_type_name)
        };
        // Check local declarations before resolving an outside member.
        if receiver_type.base_type.to_project().is_some()
            || common_members.contains(&member_name)
            || receiver_name.is_none() && is_own_name()
        {
            return None;
        }

        // a type has the initializers of no other type
        let is_initializer = link_index.name_table.text(member_name) == INITIALIZER_NAME;
        if receiver_name.is_some() && is_initializer {
            return None;
        }
        let member_extensions = self.list_other_extensions(member_name, receiver_name);
        // Search imported and visible extensions in order.
        let found_member = [ExtensionReach::Imported, ExtensionReach::Behind]
            .into_iter()
            .find_map(|extension_reach| {
                self.find_only_member(&member_extensions, member_lookup, wanted_name, extension_reach)
            })?;
        let has_platform_member =
            receiver_name.is_none() && platform_members.has_member(None, member_name, wanted_name);
        Some(OutsideMember {
            found_member,
            has_platform_member,
            is_open: has_platform_member,
        })
    }

    /// Lists the extensions that add a member of a name to a type that the value can have besides the known ones.
    fn list_other_extensions(&self, member_name: FactId, receiver_name: Option<FactId>) -> Vec<OpenExtension> {
        let link_index = self.file_scope.link_index;
        let outside_extensions = &link_index.swift_names.outside_extensions;
        let value_lists = &link_index.linked_rules.swift_value_lists;
        let member_extensions = outside_extensions.list_member_extensions(member_name).iter();
        let Some(receiver_name) = receiver_name else {
            return member_extensions.copied().collect();
        };

        // a protocol or a class above the value's type is one that a type of the repository inherits from too, or its
        // name says what it is
        let fitting_extensions = member_extensions.filter(|outside_extension| {
            let extended_name = outside_extension.extended_name;
            let is_inherited = outside_extensions.is_inherited(extended_name)
                || link_index.name_table.text(extended_name).ends_with(PROTOCOL_ENDING);
            value_lists.can_inherit(receiver_name, extended_name, is_inherited)
        });
        fitting_extensions.copied().collect()
    }

    /// Finds the member that the extensions of one type give its values. The compiler takes the function that gets a
    /// value for each parameter. Of two such functions, the one of the file's own modules comes first, and an imported
    /// module comes before one behind it.
    fn find_type_member(
        &self,
        type_extensions: &[OpenExtension],
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
    ) -> Option<ExtendedMember> {
        // a condition of an extension can leave out this value, so such a function needs no value for each parameter
        [true, false].into_iter().find_map(|is_filled| {
            let wanted_name = if is_filled {
                wanted_name.to_filled()
            } else {
                wanted_name
            };
            // Search each reachable extension once.
            ExtensionReach::ALL.into_iter().find_map(|extension_reach| {
                let mut taken_extensions = type_extensions
                    .iter()
                    .filter(|outside_extension| !(is_filled && outside_extension.is_constrained));
                taken_extensions.find_map(|outside_extension| {
                    let found_member =
                        self.find_extension_member(*outside_extension, member_lookup, wanted_name, extension_reach)?;
                    Some(ExtendedMember {
                        found_member,
                        is_filled,
                        is_constrained: outside_extension.is_constrained,
                    })
                })
            })
        })
    }

    /// Finds the member of a name that only one file declares, or that extensions of only one type declare. The value
    /// has this type then.
    fn find_only_member(
        &self,
        member_extensions: &[OpenExtension],
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
        extension_reach: ExtensionReach,
    ) -> Option<FoundMember> {
        let mut first_member = None;
        let mut type_extensions: Vec<OpenExtension> = Vec::new();
        let (mut has_one_file, mut has_one_type) = (true, true);
        for outside_extension in member_extensions {
            // one extension of an alias can stand here with several types
            let last_extension = type_extensions.last();
            if last_extension.is_some_and(|last_extension| last_extension.type_id == outside_extension.type_id) {
                continue;
            }
            let found_member =
                self.find_extension_member(*outside_extension, member_lookup, wanted_name, extension_reach);
            // Skip a member with no matching declaration.
            let Some(found_member) = found_member else {
                continue;
            };

            // extensions of two types in two files leave it open
            if let Some(first_extension) = type_extensions.first() {
                has_one_file &= first_extension.file_id == outside_extension.file_id;
                has_one_type &= first_extension.extended_name == outside_extension.extended_name;
            }
            if !has_one_file && !has_one_type {
                // Leave several possible destinations unresolved.
                return None;
            }
            first_member.get_or_insert(found_member);
            type_extensions.push(*outside_extension);
        }

        // choose among the extensions of the type
        if has_one_file {
            return first_member;
        }
        self.find_type_member(&type_extensions, member_lookup, wanted_name)
            .map(|type_member| type_member.found_member)
    }

    /// Finds the member of an extension that an operation can use. A type's name leads to a member of the type itself,
    /// and a value to one of its values.
    fn find_extension_member(
        &self,
        outside_extension: OpenExtension,
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
        extension_reach: ExtensionReach,
    ) -> Option<FoundMember> {
        let found_member = self.find_usable_member(outside_extension.type_id, member_lookup, wanted_name)?;

        // leave out an extension in a module that this file can't look into
        self.is_in_reach(outside_extension, extension_reach)
            .then_some(found_member)
    }

    /// Finds the member of one declaration that an operation can use. A type's name leads to a member of the type
    /// itself.
    fn find_usable_member(
        &self,
        owner_id: u32,
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
    ) -> Option<FoundMember> {
        let link_index = self.file_scope.link_index;
        let declaring_file = link_index.project_types.get(owner_id)?.file_id;
        let sees_internal = || {
            link_index
                .swift_names
                .sees_internal_function(self.file_scope.file_id, declaring_file)
        };
        // Select members for the receiver's access mode.
        let wants_static = member_lookup.receiver_type.is_type_name;
        self.list_wanted_members(owner_id, member_lookup.member_name, wanted_name)
            .find(|type_member| {
                (member_lookup.is_own || (type_member.flags & MEMBER_STATIC != 0) == wants_static)
                    && (type_member.flags & MEMBER_INTERNAL == 0 || sees_internal())
            })
            .map(|type_member| FoundMember { type_member, owner_id })
    }

    /// Says whether an extension stands in a module that the file can look into.
    fn is_in_reach(&self, outside_extension: OpenExtension, extension_reach: ExtensionReach) -> bool {
        let swift_names = &self.file_scope.link_index.swift_names;
        match extension_reach {
            ExtensionReach::Own => swift_names.shares_module(self.file_scope.file_id, outside_extension.file_id),
            ExtensionReach::Imported => swift_names.sees_extension(self.file_scope.file_id, outside_extension),
            ExtensionReach::Behind => swift_names.reaches_extension(self.file_scope.file_id, outside_extension),
        }
    }

    /// Finds a member that a type outside the repository gets with a protocol of the repository: `extension UIView:
    /// Reusable {}` gives each view what the extensions of `Reusable` declare.
    fn find_adopted_member(
        &self,
        receiver_name: FactId,
        member_lookup: MemberLookup,
        wanted_name: WantedName<'_>,
        extension_reach: ExtensionReach,
    ) -> Option<FoundMember> {
        let link_index = self.file_scope.link_index;
        let outside_extensions = &link_index.swift_names.outside_extensions;
        let adopting_extensions = outside_extensions.list_adopting_extensions(receiver_name).iter();
        let mut reached_extensions =
            adopting_extensions.filter(|adopting_extension| self.is_in_reach(**adopting_extension, extension_reach));

        // the protocol itself only demands its members, so the type has its own ones for them
        let project_types = &link_index.project_types;
        reached_extensions.find_map(|adopting_extension| {
            let protocol_parts = project_types.list_lineage(adopting_extension.type_id).into_iter();
            protocol_parts
                .filter(|part_id| project_types.to_first_type_part(*part_id) != *part_id)
                .find_map(|part_id| self.find_usable_member(part_id, member_lookup, wanted_name))
        })
    }

    /// Says whether a value of one type is also a value of another one: of the same type, or of a type above it.
    fn is_value_of(&self, value_type: ValueType, wanted_type: ValueType) -> bool {
        if value_type == wanted_type {
            return true;
        }
        let project_types = &self.file_scope.link_index.project_types;
        match (value_type.base_type.to_project(), wanted_type.base_type.to_project()) {
            (Some(type_id), Some(wanted_id)) => project_types.list_lineage(type_id).contains(&wanted_id),
            (_, None) if !wanted_type.base_type.is_none() => {
                let wanted_name = wanted_type.base_type.to_outside();
                let mut receiver_names = self.list_receiver_names(value_type).into_iter();
                receiver_names.any(|receiver_name| Some(receiver_name) == wanted_name)
            }
            _ => false,
        }
    }

    /// Lists the names of the types outside the repository that a value has, the nearest first.
    fn list_receiver_names(&self, receiver_type: ValueType) -> Vec<FactId> {
        let link_index = self.file_scope.link_index;
        let value_lists = &link_index.linked_rules.swift_value_lists;
        let Some(type_id) = receiver_type.base_type.to_project() else {
            return value_lists.list_platform_types(receiver_type);
        };

        // code inside an extension of a type outside the repository is on a value of that type
        let extended_types = link_index.swift_names.outside_extensions.find_extension(type_id).iter();
        let own_types =
            extended_types.map(|outside_extension| ValueType::of(TypeRef::outside(outside_extension.extended_name)));

        // add the outside types that it inherits
        let outside_ancestors = link_index
            .project_types
            .list_outside_ancestors(receiver_type)
            .into_iter();

        // list each of them with the platform's types above it
        let ancestor_names = own_types
            .chain(outside_ancestors)
            .flat_map(|outside_type| value_lists.list_platform_types(outside_type));
        ancestor_names.collect()
    }
}
