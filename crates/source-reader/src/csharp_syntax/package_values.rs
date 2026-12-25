//! Gives a value the type that a NuGet package declares for it: what a call or a read of a member yields, and what the
//! package gives to a lambda. Only a read of package uses has the table of the packages.

use std::collections::HashMap;
use std::rc::Rc;

use crate::csharp_syntax::extension_fit::{ExtensionFit, is_interface_name};
use crate::csharp_syntax::package_members::ExtensionValue;
use crate::csharp_syntax::project_names::PACKAGE_METHOD_NAME;
use crate::typed_languages::facts::{FactId, LambdaParameterPosition};
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::FileTyping;

/// Holds what takes a lambda: a call, a creation, or an event or a member that the code sets.
#[derive(Clone, Copy)]
pub(crate) struct LambdaCall {
    /// Holds the type of the value that has the called method, the event or the member.
    pub(crate) receiver_type: ValueType,
    /// Marks the name of the method, of the event or of the member.
    pub(crate) member_name: FactId,
    /// Marks the first written type between the angle brackets of a call.
    pub(crate) type_argument: FactId,
    /// Says which parameter of the lambda gets the value.
    pub(crate) parameter_position: LambdaParameterPosition,
}

/// Keeps the extension methods of packages that can extend a value, by the value's type and the name of the methods.
pub(crate) type ExtensionMethodCache<'link> = HashMap<(ValueType, FactId), Rc<[FittingExtension<'link>]>>;

/// Holds an extension method of a package that can extend a value.
#[derive(Clone, Copy, Debug)]
pub(crate) struct FittingExtension<'link> {
    /// Holds what the method returns or gives a lambda, with its package.
    pub(super) extension_value: &'link ExtensionValue,
    /// Says how likely the code means the method.
    pub(super) method_rank: MethodRank,
}

/// Says how likely a call names an extension method. The likelier one is the smaller one.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(crate) struct MethodRank {
    /// Marks a value that is not known to be of the type that the method extends.
    pub(super) is_guess: bool,
    /// Marks a method in a namespace of .NET. Every file can see such a namespace, and a using names any other one.
    is_in_platform_namespace: bool,
    /// Says how well the value fits that type.
    extension_fit: ExtensionFit,
}

impl<'link> FileTyping<'link, '_> {
    /// Returns what a member of a package's type yields, for a value of the type or of a type that extends it.
    /// `type_argument` is the first written type between the angle brackets of a call.
    pub(super) fn find_package_member(
        &self,
        value_type: ValueType,
        member_name: FactId,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        let link_index = self.link_index();
        let outside_ancestors = link_index.project_types.list_outside_ancestors(value_type);

        // take the member of the nearest type that lists it
        outside_ancestors.into_iter().find_map(|ancestor_type| {
            link_index
                .package_members
                .find_member_type(ancestor_type, member_name, type_argument)
        })
    }

    /// Returns what a call with a type between its angle brackets yields where only an extension method takes that
    /// type. A member of the value's own type can have the same name, as RestSharp's `Execute` and `Execute<Order>`.
    pub(super) fn find_generic_extension(
        &mut self,
        receiver_type: ValueType,
        method_name: FactId,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        if type_argument.is_none() {
            return None;
        }

        // a method that takes the type yields something else without it
        let own_type = self.find_package_member(receiver_type, method_name, type_argument)?;
        if self.find_package_member(receiver_type, method_name, ValueType::NONE) != Some(own_type) {
            return None;
        }
        let extension_type = self.find_package_extension(receiver_type, method_name, type_argument)?;
        let type_without_argument = self.find_package_extension(receiver_type, method_name, ValueType::NONE);
        (type_without_argument != Some(extension_type)).then_some(extension_type)
    }

    /// Returns what an extension method of a package yields on a value.
    pub(super) fn find_package_extension(
        &mut self,
        receiver_type: ValueType,
        method_name: FactId,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        self.find_extension_type(receiver_type, method_name, None, type_argument)
    }

    /// Returns the type of one row of a value: the type argument of a list, or what a package says that a loop over a
    /// type of its own gives.
    pub(crate) fn find_row_type(&self, list_type: ValueType) -> ValueType {
        let row_type = list_type.to_element();
        if !row_type.is_none() {
            return row_type;
        }
        let package_members = &self.link_index().package_members;
        package_members.find_loop_type(list_type).unwrap_or(ValueType::NONE)
    }

    /// Returns what the code around a lambda gives a parameter. A method that no package lists gives the first
    /// parameter one row of the list that it is called on, as `Where` does.
    pub(crate) fn find_lambda_input(&mut self, lambda_call: LambdaCall) -> ValueType {
        let LambdaCall {
            receiver_type,
            member_name,
            type_argument,
            parameter_position,
        } = lambda_call;
        let link_index = self.link_index();
        let type_argument = self.file_scope.type_of_written(type_argument);
        let outside_ancestors = link_index.project_types.list_outside_ancestors(receiver_type);

        // a member of the value comes before an extension method
        let member_lambda_type = outside_ancestors.into_iter().find_map(|ancestor_type| {
            link_index
                .package_members
                .find_lambda_type(ancestor_type, member_name, parameter_position, type_argument)
        });

        // without both, the first parameter gets one row of the list
        member_lambda_type
            .or_else(|| self.find_extension_type(receiver_type, member_name, Some(parameter_position), type_argument))
            .unwrap_or(if parameter_position.earlier_parameter_count == 0 {
                receiver_type.to_element()
            } else {
                ValueType::NONE
            })
    }

    /// Finds what an extension method returns, or what it gives a parameter of a lambda. The method whose type fits the
    /// value best counts.
    fn find_extension_type(
        &mut self,
        receiver_type: ValueType,
        method_name: FactId,
        parameter_position: Option<LambdaParameterPosition>,
        type_argument: ValueType,
    ) -> Option<ValueType> {
        let fitting_extensions = self.list_fitting_methods(receiver_type, method_name);
        let fitting_extensions = fitting_extensions
            .iter()
            .filter(|fitting_extension| fitting_extension.extension_value.is_at_position(parameter_position));
        let best_extension = fitting_extensions.min_by_key(|fitting_extension| fitting_extension.method_rank)?;

        // a call of a common name on a value that no method is known to extend is most often one of .NET or of the app
        let link_index = self.link_index();
        let common_members = &link_index.linked_rules.value_type_lists.common_members;
        if best_extension.method_rank.is_guess && common_members.contains(&method_name) {
            return None;
        }
        let package_members = &link_index.package_members;
        Some(package_members.to_extension_type(best_extension.extension_value, receiver_type, type_argument))
    }

    /// Lists the extension methods of packages that the usings of the file bring in under a name and that can extend a
    /// value. Most files call the same few methods on values of the same few types, so each list is kept.
    pub(super) fn list_fitting_methods(
        &mut self,
        receiver_type: ValueType,
        method_name: FactId,
    ) -> Rc<[FittingExtension<'link>]> {
        if !self
            .link_index()
            .project_names
            .has_mark(method_name, PACKAGE_METHOD_NAME)
        {
            return Rc::default();
        }

        // search only once for each type of a value
        if let Some(kept_methods) = self.package_extensions.get(&(receiver_type, method_name)) {
            return Rc::clone(kept_methods);
        }
        let fitting_methods: Rc<[_]> = self.find_fitting_methods(receiver_type, method_name).into();
        self.package_extensions
            .insert((receiver_type, method_name), Rc::clone(&fitting_methods));
        fitting_methods
    }

    /// Finds the extension methods of one name that can extend a value.
    fn find_fitting_methods(&self, receiver_type: ValueType, method_name: FactId) -> Vec<FittingExtension<'link>> {
        let link_index = self.link_index();
        let extended_value = self.to_extended_value(receiver_type);

        // look into every namespace that the file can see
        let name_scopes = self.file_scope.visible_names.name_scopes.iter();
        let visible_namespaces = name_scopes.flat_map(|name_scope| &name_scope.namespaces);
        let visible_extensions = visible_namespaces.flat_map(|visible_namespace| {
            let namespace_name = visible_namespace.name;
            link_index.package_members.list_extensions(namespace_name, method_name)
        });

        // keep each method that can extend the value
        visible_extensions
            .filter_map(|extension_value| {
                let extended_type = extension_value.to_extended_type();
                let extension_fit = self.find_extension_fit(&extended_value, extended_type)?;

                // only an interface can be one more type of a value whose type has a name
                let is_other_class = extension_fit == ExtensionFit::Possible
                    && extended_type.base_type.to_outside().is_some_and(|extended_name| {
                        !is_interface_name(link_index.name_table.text(extended_name))
                            && extended_value.has_other_type_name(&link_index.name_table, extended_name)
                    });
                (!is_other_class).then_some(FittingExtension {
                    extension_value,
                    method_rank: MethodRank {
                        is_guess: extension_fit == ExtensionFit::Possible,
                        is_in_platform_namespace: extension_value.is_in_platform_namespace,
                        extension_fit,
                    },
                })
            })
            .collect()
    }
}
