//! Holds the types of the parameters of every Swift function and finds what a function expects as an argument of a call: the
//! type of a value that leaves its type out, or what the function gives a closure.

use std::collections::HashMap;

use crate::swift_syntax::INITIALIZER_NAME;
use crate::swift_syntax::argument_labels::find_parameter;
use crate::swift_syntax::used_members::WantedName;
use crate::typed_languages::facts::{FactId, LambdaParameterPosition, NO_FACT, to_fact_id};
use crate::typed_languages::project_types::TypeMember;
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, MemberLookup};

/// Holds one parameter of a function.
#[derive(Debug)]
pub(crate) struct SwiftParameter {
    /// Holds the type of the parameter.
    pub(crate) value_type: ValueType,
    /// Lists what the parameter gets if it is a function.
    pub(crate) function_inputs: Vec<ValueType>,
}

/// Holds the parameters of the Swift functions of a read. A function keeps the index of its signature.
#[derive(Debug, Default)]
pub struct SwiftSignatures {
    /// Holds the parameters of each function as a call writes them, with the index of the first one's type.
    signatures: Vec<(FactId, FactId)>,
    /// Lists the types of the parameters of every function.
    parameter_types: Vec<ValueType>,
    /// Finds what a parameter that is a function gets, by the index of the parameter's type.
    function_inputs: HashMap<FactId, Box<[ValueType]>>,
}

impl SwiftSignatures {
    /// Counts the signatures.
    pub(crate) fn len(&self) -> FactId {
        to_fact_id(self.signatures.len())
    }

    /// Adds a function and returns the index of its signature.
    pub(crate) fn add(&mut self, labels: FactId, swift_parameters: Vec<SwiftParameter>) -> FactId {
        let signature_index = self.len();
        self.signatures.push((labels, to_fact_id(self.parameter_types.len())));
        for swift_parameter in swift_parameters {
            // most functions are given no value of a known type
            let inputs = swift_parameter.function_inputs;
            if inputs.iter().any(|input_type| *input_type != ValueType::NONE) {
                let parameter_index = to_fact_id(self.parameter_types.len());
                self.function_inputs.insert(parameter_index, inputs.into_boxed_slice());
            }

            // the inputs stand under the index of this type
            self.parameter_types.push(swift_parameter.value_type);
        }
        signature_index
    }

    /// Adds the signatures of one more file after the ones of the files before it.
    pub(crate) fn append(&mut self, file_signatures: Self) {
        let first_parameter = to_fact_id(self.parameter_types.len());
        let signatures = file_signatures.signatures.into_iter();
        self.signatures
            .extend(signatures.map(|(labels, parameter_index)| (labels, parameter_index + first_parameter)));
        self.parameter_types.extend(file_signatures.parameter_types);

        // move the inputs by as many parameters
        let function_inputs = file_signatures.function_inputs.into_iter();
        self.function_inputs
            .extend(function_inputs.map(|(parameter_index, inputs)| (parameter_index + first_parameter, inputs)));
    }

    /// Returns the parameters of a function as a call writes them.
    pub(super) fn to_labels(&self, signature_index: FactId) -> FactId {
        self.signatures
            .get(signature_index as usize)
            .map_or(NO_FACT, |(labels, _)| *labels)
    }

    /// Returns the type of a parameter, or of one value that the parameter gets if it is a function.
    pub(super) fn find_type(
        &self,
        signature_index: FactId,
        parameter_index: usize,
        input_index: Option<usize>,
    ) -> ValueType {
        let signature = self.signatures.get(signature_index as usize);
        let first_index = signature.map_or(NO_FACT, |(_, first_index)| *first_index);
        let type_index = first_index as usize + parameter_index;
        let value_type = match input_index {
            Some(input_index) => self
                .function_inputs
                .get(&to_fact_id(type_index))
                .and_then(|inputs| inputs.get(input_index)),
            None => self.parameter_types.get(type_index),
        };
        value_type.copied().unwrap_or(ValueType::NONE)
    }
}

impl FileTyping<'_, '_> {
    /// Returns the type of the parameter that takes a value of a call, or of what the function in its place gets.
    pub(crate) fn find_swift_input(
        &mut self,
        member_lookup: MemberLookup,
        parameter_position: LambdaParameterPosition,
    ) -> ValueType {
        let link_index = self.link_index();
        let argument_label = link_index.name_table.text(parameter_position.argument_name);
        let earlier_count = usize::from(parameter_position.earlier_argument_count);
        let input_index =
            (parameter_position.parameter_count > 0).then_some(usize::from(parameter_position.earlier_parameter_count));

        // Prefer a type with a local declaration when the overloads agree.
        let signatures = &link_index.swift_names.signatures;
        let mut found_type: Option<ValueType> = None;
        for type_member in self.list_named_functions(member_lookup) {
            // find the parameter that takes the value
            let labels_text = link_index.name_table.text(signatures.to_labels(type_member.labels));
            let Some(parameter_index) = find_parameter(labels_text, argument_label, earlier_count) else {
                continue;
            };
            let input_type = signatures.find_type(type_member.labels, parameter_index, input_index);

            // keep the first type as long as no other one disagrees
            let earlier_type = *found_type.get_or_insert(input_type);
            let is_in_project = |value_type: ValueType| value_type.base_type.to_project().is_some();
            if earlier_type == input_type || is_in_project(earlier_type) && !is_in_project(input_type) {
                continue;
            }

            // two types of the repository leave it open
            if is_in_project(earlier_type) {
                return ValueType::NONE;
            }

            // a type outside the repository counts only if every function agrees
            found_type = Some(if is_in_project(input_type) {
                input_type
            } else {
                ValueType::NONE
            });
        }

        // a struct with no such initializer takes the value of its property
        let is_construction = member_lookup.receiver_type.is_type_name && input_index.is_none();
        found_type.unwrap_or_else(|| {
            let property_lookup = MemberLookup::on_value(
                ValueType {
                    is_type_name: false,
                    ..member_lookup.receiver_type
                },
                parameter_position.argument_name,
            );
            let found_property = is_construction
                .then(|| self.find_swift_member(property_lookup, WantedName::Property))
                .flatten();
            found_property.map_or(ValueType::NONE, |found_property| found_property.type_member.value_type)
        })
    }

    /// Lists the functions of a name that a call can mean, whatever its labels are.
    fn list_named_functions(&self, member_lookup: MemberLookup) -> Vec<TypeMember> {
        // the functions of the value's type and of the types above it
        let link_index = self.link_index();
        let member_name = member_lookup.member_name;
        for owner_type in self.list_owner_types(member_lookup) {
            let type_lineage = link_index.project_types.list_lineage(owner_type);
            let named_functions: Vec<TypeMember> = (type_lineage.iter())
                .flat_map(|owner_id| self.list_wanted_members(*owner_id, member_name, WantedName::AnyFunction))
                .collect();

            // the first type with such a function hides the later ones
            if !named_functions.is_empty() {
                return named_functions;
            }
        }

        // the functions outside every type
        if member_lookup.is_own {
            let global_types = self.list_global_types(member_name);
            let named_functions: Vec<TypeMember> = (global_types.iter())
                .flat_map(|global_type| self.list_wanted_members(*global_type, member_name, WantedName::AnyFunction))
                .collect();

            // the file's own functions come before a value of that name
            if !named_functions.is_empty() {
                return named_functions;
            }
        }

        // the function that an extension adds to a type outside the repository. an initializer belongs to the values
        // and stands behind the type's name
        let is_initializer = link_index.name_table.text(member_name) == INITIALIZER_NAME;
        let outside_lookup = MemberLookup {
            is_own: member_lookup.is_own || is_initializer,
            ..member_lookup
        };
        // Look up the remaining function in imported extensions.
        let outside_function = self.find_outside_member(outside_lookup, WantedName::AnyFunction);
        outside_function
            .map(|outside_member| outside_member.found_member.type_member)
            .into_iter()
            .collect()
    }
}
