//! Compares what a C# file uses with the names of a rule file. The Performance checks and the Security checks share it.

use crate::csharp_syntax::namespace_members::NamespaceMembers;
use crate::linked_checks::{NameSet, OperationList};
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{Expression, FactId, OperationKind, to_operation_index};
use crate::typed_languages::project_types::FoundMember;
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::FileTyping;

/// Limits the length of a name that a check searches for words. Many operations of a file can lead to one name.
const MAXIMUM_NAME_BYTES: usize = 256;

/// Says whether a name holds one of several capitalized words, as `ToPagedList` holds `Paged` and `Topics` does not
/// hold `Top`.
pub(super) fn has_whole_word(name_text: &str, wanted_words: &[String]) -> bool {
    let has_wanted_word = |wanted_word: &String| {
        name_text.match_indices(wanted_word.as_str()).any(|(word_start, _)| {
            let text_after = name_text.get(word_start + wanted_word.len()..).unwrap_or_default();
            !text_after.starts_with(char::is_lowercase)
        })
    };

    // a very long name is no word of the rules
    name_text.len() <= MAXIMUM_NAME_BYTES && wanted_words.iter().any(has_wanted_word)
}

/// Says whether a name starts with one of several capitalized words, as `RunSql` starts with `Run` and `Runner` does
/// not.
pub(super) fn has_leading_word(name_text: &str, wanted_words: &[String]) -> bool {
    wanted_words.iter().any(|wanted_word| {
        let text_after = name_text.strip_prefix(wanted_word.as_str());
        text_after.is_some_and(|text_after| !text_after.starts_with(char::is_lowercase))
    })
}

impl FileTyping<'_, '_> {
    /// Says whether a value's type is a listed one or extends a listed one.
    pub(super) fn has_listed_type(&self, value_type: ValueType, listed_types: &NameSet) -> bool {
        let outside_names = self.list_outside_names(value_type);
        outside_names.iter().any(|type_name| listed_types.contains(type_name))
    }

    /// Finds the listed name of a type of .NET, such as `List<string>`. Any other type has none.
    pub(super) fn find_platform_type(&self, type_ref: TypeRef) -> Option<FactId> {
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        value_type_lists.to_platform_type(&link_index.name_table, type_ref.to_outside()?)
    }

    /// Says whether a value's type is one that the read declares or that a rule lists. All that the reader knows about
    /// any other type is the name that the code writes.
    pub(super) fn is_known_type(&self, value_type: ValueType) -> bool {
        let listed_names = &self.link_index().linked_rules.listed_names;
        let outside_name = value_type.base_type.to_outside();
        !value_type.base_type.is_none() && outside_name.is_none_or(|type_name| listed_names.has_full_name(type_name))
    }

    /// Says whether a member belongs to the app itself, and to no listed type that the repository holds as source.
    pub(super) fn is_app_member(&self, found_member: &FoundMember) -> bool {
        !self.link_index().listed_types.contains_key(&found_member.owner_id)
    }

    /// Says whether a library that the repository holds as source calls itself. The candidate belongs to the code that
    /// calls the library.
    pub(super) fn is_library_call(&self, used_operation: &UsedOperation) -> bool {
        let receiver_expression = self.file_facts().expression(used_operation.operation_fact.receiver);
        let own_type = used_operation.operation_resolution.receiver_type.base_type.to_project();
        matches!(receiver_expression, Expression::Own(_))
            && own_type.is_some_and(|type_id| self.link_index().listed_types.contains_key(&type_id))
    }

    /// Says whether an operation calls a listed extension method. A value of an unknown type can be one that the method
    /// extends. A value of a known type has to be one. A repository can hold the method as source.
    pub(super) fn is_extension_call(
        &self,
        used_operation: &UsedOperation,
        extension_methods: &NamespaceMembers,
    ) -> bool {
        let (operation_fact, operation_resolution) =
            (&used_operation.operation_fact, &used_operation.operation_resolution);
        if operation_fact.kind != OperationKind::Call || !extension_methods.has_name(operation_fact.name) {
            return false;
        }

        // an extension method counts for a value of a listed type and for one of an unknown type
        let receiver_type = operation_resolution.receiver_type;
        let is_receiver_extended = |extended_types: &NameSet| {
            receiver_type.base_type.is_none() || self.has_listed_type(receiver_type, extended_types)
        };
        let Some(found_member) = operation_resolution.found_member else {
            // two packages can name a method alike
            let mut visible_extensions = extension_methods.list_visible(&self.file_scope, operation_fact.name);
            return visible_extensions.any(is_receiver_extended);
        };
        let own_namespace = self.link_index().listed_namespaces.get(&found_member.owner_id);
        own_namespace
            .and_then(|import_name| extension_methods.find_in_namespace(*import_name, operation_fact.name))
            .is_some_and(is_receiver_extended)
    }

    /// Says whether the file sees a listed attribute of a name.
    pub(super) fn is_visible_attribute(&self, listed_attributes: &NamespaceMembers, attribute_name: FactId) -> bool {
        let mut visible_attributes = listed_attributes.list_visible(&self.file_scope, attribute_name);
        visible_attributes.next().is_some()
    }

    /// Says whether an expression is a call of a listed operation on a value or on a type's name.
    pub(super) fn is_operation(&mut self, expression_id: FactId, operation_list: &OperationList) -> bool {
        let used_name = to_operation_index(expression_id).and_then(|operation_index| {
            let operation_fact = self.file_facts().operations.get(operation_index)?;
            Some((operation_index, operation_fact.name))
        });

        // most names are on no list, so look there first
        let Some((operation_index, operation_name)) =
            used_name.filter(|(_, operation_name)| operation_list.has_name(*operation_name))
        else {
            return false;
        };

        // compare the names of the type before the called name
        let receiver_type = self.resolve_operation(operation_index).receiver_type;
        let receiver_names = self.list_outside_names(receiver_type);
        operation_list.has_operation(|type_name| receiver_names.contains(&type_name), &[], operation_name)
    }
}
