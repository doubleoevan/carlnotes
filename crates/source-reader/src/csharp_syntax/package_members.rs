//! Holds what the members of the types in NuGet packages yield, and what their methods give the lambdas that they take.
//!
//! The types come from a generated table of public packages. Only the names that stand in a C# file of the read are
//! kept.

// the reader of the table's lines and the values that the lines name
mod listed_values;
mod members_reader;

use std::collections::HashMap;

use crate::csharp_syntax::package_members::listed_values::{ListedType, ListedValue, to_argument_position};
use crate::csharp_syntax::package_types::PackageTypes;
use crate::name_table::{FactId, NO_FACT};
use crate::typed_languages::facts::LambdaParameterPosition;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Limits the types above one type that a search looks through.
const MAXIMUM_LINEAGE_TYPES: usize = 32;

/// Holds what one extension method returns or gives a lambda.
#[derive(Clone, Copy, Debug)]
pub(super) struct ExtensionValue {
    /// Holds the type that the method extends.
    extended_value: ListedValue,
    /// Says which parameter of which lambda gets the value, or nothing for what the method returns.
    parameter_position: Option<LambdaParameterPosition>,
    /// Holds the value.
    listed_value: ListedValue,
    /// Names the package. A package that no use can count for has no name.
    pub(super) package_name: FactId,
    /// Marks a method in a namespace of .NET.
    pub(super) is_in_platform_namespace: bool,
}

/// Holds what the members of package types yield and give to lambdas.
#[derive(Debug, Default)]
pub struct PackageMembers {
    /// Finds what a member of a type yields. A listed member that yields nothing from a package has no value.
    member_values: HashMap<(FactId, FactId), Option<ListedValue>>,
    /// Finds what a method of a type gives a parameter of a lambda.
    lambda_values: HashMap<(FactId, FactId, LambdaParameterPosition), ListedValue>,
    /// Finds what the extension methods of a namespace return and give, by their name.
    extension_values: HashMap<(FactId, FactId), Vec<ExtensionValue>>,
    /// Lists the types from packages that each listed type extends, the base class first.
    base_types: HashMap<FactId, Vec<ListedValue>>,
    /// Lists what else a type is: interfaces of packages by their full names and types of .NET by their own names. Only
    /// the ones that an extension method of a package extends are listed.
    other_types: HashMap<FactId, Vec<FactId>>,
    /// Marks the name under which the table lists what a loop over a value gives.
    loop_name: Option<FactId>,
}

impl PackageMembers {
    /// Lists a type and every type that it extends, the nearest first, each with its first type argument.
    fn list_lineage(&self, value_type: ValueType) -> Vec<ValueType> {
        let mut type_lineage = vec![value_type];
        let mut next_index = 0;
        while let Some(current_type) = type_lineage.get(next_index).copied() {
            next_index += 1;

            // give each base type the type arguments that the lower type writes for it
            for base_type in self.list_base_types(current_type) {
                let base_type = base_type.to_value_type(current_type, ValueType::NONE);
                let is_new_type = type_lineage
                    .iter()
                    .all(|lineage_type| lineage_type.base_type != base_type.base_type);

                // look through a limited number of types
                if is_new_type && type_lineage.len() < MAXIMUM_LINEAGE_TYPES {
                    type_lineage.push(base_type);
                }
            }
        }
        type_lineage
    }

    /// Lists the types from packages that a type extends.
    fn list_base_types(&self, value_type: ValueType) -> &[ListedValue] {
        let full_name = value_type.base_type.to_outside();
        full_name
            .and_then(|full_name| self.base_types.get(&full_name))
            .map_or(&[], Vec::as_slice)
    }

    /// Finds what a member of a value yields. `type_argument` is the first type that a call writes between its angle
    /// brackets.
    pub fn find_member_type(
        &self,
        value_type: ValueType,
        member_name: FactId,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        let type_lineage = self.list_lineage(value_type).into_iter();
        let mut member_types = type_lineage.filter_map(|owner_type| {
            let member_value = self.find_own_member_value(owner_type, member_name)??;
            Some(member_value.to_value_type(owner_type, type_argument))
        });
        member_types.next()
    }

    /// Finds what the type of a loop's variable is where a package says it.
    pub(super) fn find_loop_type(&self, list_type: ValueType) -> Option<ValueType> {
        self.find_member_type(list_type, self.loop_name?, ValueType::NONE)
    }

    /// Finds what a type itself lists for a member.
    fn find_own_member_value(&self, owner_type: ValueType, member_name: FactId) -> Option<Option<ListedValue>> {
        let owner_name = owner_type.base_type.to_outside()?;
        self.member_values.get(&(owner_name, member_name)).copied()
    }

    /// Returns the type that declares a member of a type: the nearest one that lists it, or else the last base class.
    /// The table lists every member of a type that extends another one, so a member that no such type lists comes from
    /// the class above them.
    pub fn find_declaring_type(&self, value_type: ValueType, member_name: FactId) -> ValueType {
        let type_lineage = self.list_lineage(value_type);
        let listing_type = type_lineage
            .iter()
            .find(|owner_type| self.find_own_member_value(**owner_type, member_name).is_some());

        // take the class at the end of the line otherwise
        let last_ancestor_type = type_lineage
            .iter()
            .find(|owner_type| self.list_base_types(**owner_type).is_empty());
        listing_type.or(last_ancestor_type).copied().unwrap_or(value_type)
    }

    /// Finds what a method of a value gives a parameter of the lambda that it takes.
    pub fn find_lambda_type(
        &self,
        value_type: ValueType,
        method_name: FactId,
        parameter_position: LambdaParameterPosition,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        let type_lineage = self.list_lineage(value_type).into_iter();
        let mut lambda_types = type_lineage.filter_map(|owner_type| {
            let owner_name = owner_type.base_type.to_outside()?;

            // the line for this argument comes before the one for every argument
            let mut listed_values = [parameter_position, to_argument_position(parameter_position, NO_FACT)]
                .into_iter()
                .filter_map(|listed_position| self.lambda_values.get(&(owner_name, method_name, listed_position)));
            Some(listed_values.next()?.to_value_type(owner_type, type_argument))
        });
        lambda_types.next()
    }

    /// Lists what the extension methods of one name in a namespace return and give to lambdas.
    pub(super) fn list_extensions(&self, namespace_name: FactId, method_name: FactId) -> &[ExtensionValue] {
        self.extension_values
            .get(&(namespace_name, method_name))
            .map_or(&[], Vec::as_slice)
    }

    /// Returns the type of what an extension method returns or gives a lambda for a value. A call can write what the
    /// type parameter of the method stands for, and the value tells it otherwise.
    pub(super) fn to_extension_type(
        &self,
        extension_value: &ExtensionValue,
        receiver_type: ValueType,
        type_argument: ValueType,
    ) -> ValueType {
        let extended_value = extension_value.extended_value;
        let mut type_lineage = self.list_lineage(receiver_type).into_iter();
        let extended_type = type_lineage.find(|lineage_type| match extended_value.value_type {
            ListedType::Named(full_name) => lineage_type.base_type.to_outside() == Some(full_name),
            _ => false,
        });
        let extended_type = extended_type.unwrap_or(receiver_type);

        // the value tells the type if the call does not write it
        let type_argument = if type_argument.is_none() {
            extended_value.find_method_argument(extended_type)
        } else {
            type_argument
        };
        extension_value.listed_value.to_value_type(extended_type, type_argument)
    }

    /// Lists the names of the other types that a type of a package is. The types that it extends come first, by their
    /// full names. Its interfaces and the types of .NET follow.
    pub(super) fn list_base_names(&self, full_name: FactId) -> Vec<FactId> {
        let type_lineage = self.list_lineage(ValueType::of(TypeRef::outside(full_name)));
        let lineage_names: Vec<FactId> = type_lineage
            .iter()
            .filter_map(|lineage_type| lineage_type.base_type.to_outside())
            .collect();

        // add the interfaces and the types of .NET that these types are
        let other_names = lineage_names
            .iter()
            .flat_map(|lineage_name| self.other_types.get(lineage_name).into_iter().flatten());
        lineage_names.iter().skip(1).chain(other_names).copied().collect()
    }

    /// Says whether the tables know a type and every type that it extends. Nothing else is known about any other type.
    /// A listed type without lines extends none.
    pub(super) fn has_known_base_types(&self, full_name: FactId, package_types: &PackageTypes) -> bool {
        let type_lineage = self.list_lineage(ValueType::of(TypeRef::outside(full_name)));

        // ask each type that the type extends
        type_lineage.iter().all(|lineage_type| {
            let lineage_name = lineage_type.base_type.to_outside();
            lineage_name.is_some_and(|lineage_name| {
                self.has_listed_members(lineage_name) || package_types.has_package_type(lineage_name)
            })
        })
    }

    /// Says whether the table has lines for a type. An enum never has any.
    pub(super) fn has_listed_members(&self, full_name: FactId) -> bool {
        self.base_types.contains_key(&full_name)
    }

    /// Says whether a type or one that it extends lists a member.
    pub fn has_listed_member(&self, value_type: ValueType, member_name: FactId) -> bool {
        let type_lineage = self.list_lineage(value_type);
        let mut own_members = type_lineage
            .iter()
            .map(|owner_type| self.find_own_member_value(*owner_type, member_name));
        own_members.any(|own_member| own_member.is_some())
    }
}

impl ExtensionValue {
    /// Returns the type that the method extends. A type parameter stands for every type.
    pub(super) fn to_extended_type(self) -> ValueType {
        let extended_type = self.extended_value.to_value_type(ValueType::NONE, ValueType::NONE);
        ValueType {
            argument_count: self.extended_value.parameter_count,
            ..extended_type
        }
    }

    /// Says whether the value is what the method returns, or what it gives one parameter of a lambda.
    pub(super) fn is_at_position(self, parameter_position: Option<LambdaParameterPosition>) -> bool {
        self.parameter_position == parameter_position
            // a line that names no argument counts for every argument
            || self
                .parameter_position
                .zip(parameter_position)
                .is_some_and(|(listed_position, parameter_position)| {
                    listed_position == to_argument_position(parameter_position, NO_FACT)
                })
    }
}
