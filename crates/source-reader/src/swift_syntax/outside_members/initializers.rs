//! Match initializers that extensions add to imported types.

use super::ExtensionReach;
use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::argument_labels::{ANY_LABEL, TRAILING_FUNCTION, find_parameter};
use crate::swift_syntax::swift_names::OpenExtension;
use crate::swift_syntax::used_members::WantedName;
use crate::typed_languages::facts::{NO_FACT, OperationFact};
use crate::typed_languages::project_types::{MEMBER_INTERNAL, TypeMember};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

impl FileTyping<'_, '_> {
    /// Records a new object of a type outside the repository under the file of the extension that adds the
    /// initializer. The type itself has the initializer, and no type above it.
    pub(in crate::swift_syntax) fn set_added_initializer(
        &mut self,
        operation_resolution: &mut OperationResolution,
        operation_fact: &OperationFact,
    ) {
        let link_index = self.link_index();
        let made_type = operation_resolution.value_type;
        let initializer_name = link_index.name_table.find(INITIALIZER_NAME).unwrap_or(NO_FACT);

        // list the extensions of the type that add an initializer
        let outside_extensions = &link_index.swift_names.outside_extensions;
        let member_extensions = outside_extensions.list_member_extensions(initializer_name).iter();
        let type_extensions: Vec<OpenExtension> = member_extensions
            .filter(|outside_extension| made_type.base_type.to_outside() == Some(outside_extension.extended_name))
            .copied()
            .collect();
        // Return early when no extension matches the type.
        if type_extensions.is_empty() {
            return;
        }

        // take the first extension whose initializer the call can mean
        let call_labels = link_index.name_table.text(operation_fact.labels);
        let argument_types: Vec<ValueType> = (self.file_facts().list_arguments(operation_fact).iter())
            .map(|argument_id| self.find_known_type(*argument_id))
            .collect();
        // Match every overload visible at the call, including unlabeled initializers.
        let wanted_name = WantedName::Function(call_labels);
        let mut added_initializers = type_extensions.into_iter().filter(|extension| {
            if !self.is_in_reach(*extension, ExtensionReach::Imported) {
                return false;
            }
            // Require an explicit testable import for another module's internal member.
            let sees_internal = link_index
                .swift_names
                .sees_internal_function(self.file_scope.file_id, extension.file_id);
            // Look past earlier overloads with incompatible argument types.
            self.list_wanted_members(extension.type_id, initializer_name, wanted_name)
                .any(|member| {
                    (member.flags & MEMBER_INTERNAL == 0 || sees_internal)
                        && self.shows_initializer(member, call_labels, &argument_types)
                })
        });

        // lead the call to the extension's file
        if let Some(outside_extension) = added_initializers.next() {
            operation_resolution.call_file = outside_extension.file_id;
            operation_resolution.call_name = outside_extension.extended_name;
        }
    }

    /// Says whether a call shows that it means the initializer of an extension. The type outside the repository can have
    /// an initializer of its own for the same call. A label shows it. Without one, the type of a value must.
    fn shows_initializer(&self, type_member: TypeMember, call_labels: &str, argument_types: &[ValueType]) -> bool {
        let link_index = self.file_scope.link_index;
        let signatures = &link_index.swift_names.signatures;
        let parameter_labels = link_index.name_table.text(signatures.to_labels(type_member.labels));
        let takes_functions = !call_labels.contains(TRAILING_FUNCTION) || parameter_labels.contains(TRAILING_FUNCTION);

        // a label that the call writes shows the initializer
        let mut value_labels = call_labels.split_terminator(':');
        let has_label = value_labels.any(|value_label| !matches!(value_label, ANY_LABEL | TRAILING_FUNCTION));
        if has_label || !takes_functions {
            return takes_functions;
        }

        // compare each value of a known type with the parameter that takes it
        let mut argument_types = argument_types.iter().enumerate();
        argument_types.any(|(argument_index, argument_type)| {
            // compare each argument with the type of its parameter
            let parameter_index = find_parameter(parameter_labels, ANY_LABEL, argument_index);
            let parameter_type = parameter_index.map_or(ValueType::NONE, |parameter_index| {
                signatures.find_type(type_member.labels, parameter_index, None)
            });
            parameter_type != ValueType::NONE && self.is_value_of(*argument_type, parameter_type)
        })
    }
}
