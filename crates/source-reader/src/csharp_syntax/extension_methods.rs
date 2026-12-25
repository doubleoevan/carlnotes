//! Finds the extension method that a call on a value names and the extension property that a read names. A method has
//! to take the arguments of the call and to extend a type of the value. The nearest namespace with one wins, as for the
//! compiler.

use crate::csharp_syntax::extension_fit::{ExtendedValue, ExtensionFit};
use crate::csharp_syntax::project_names::EXTENSION_NAME;
use crate::csharp_syntax::type_names::{METHOD_SEARCH_RANGES, SearchRange};
use crate::csharp_syntax::used_members::CSharpCall;
use crate::csharp_syntax::visible_names::MAXIMUM_DECLARATIONS;
use crate::typed_languages::declared_names::{DeclaredKind, DeclaredName, FileId, list_declaring_files};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::link_index::ExtensionReceiver;
use crate::typed_languages::project_types::FoundMember;
use crate::typed_languages::value_types::ValueType;
use crate::typed_languages::value_typing::{FileTyping, OperationResolution};

/// Holds an extension method or an extension property that one step of the search brings in.
#[derive(Clone, Copy, Debug)]
struct VisibleExtension {
    /// Marks the other file whose `global using` supplies the method.
    using_file: FileId,
    /// Holds the static class that declares the method.
    declared_name: DeclaredName,
    /// Holds the method with the type that it extends.
    extension_receiver: ExtensionReceiver,
    /// Says how well the value fits that type.
    extension_fit: ExtensionFit,
}

impl VisibleExtension {
    /// Says whether the extension is a method that takes the arguments of a call.
    fn can_take_arguments(&self, argument_count: Option<u8>) -> bool {
        let type_member = &self.extension_receiver.type_member;
        let has_fitting_parameters =
            argument_count.is_none_or(|argument_count| type_member.can_take_arguments(argument_count));
        type_member.is_method() && has_fitting_parameters
    }
}

impl FileTyping<'_, '_> {
    /// Gives a call the extension method that it names. Methods in two or more files leave the call without one, and
    /// the file references each of those files. Returns whether a visible file declares such a method.
    pub(super) fn set_extension_method(
        &mut self,
        operation_resolution: &mut OperationResolution,
        csharp_call: CSharpCall,
    ) -> bool {
        let link_index = self.link_index();
        let (method_name, argument_count) = (csharp_call.member_lookup.member_name, csharp_call.argument_count);
        if !link_index.project_names.has_mark(method_name, EXTENSION_NAME) {
            return false;
        }

        // a member of the value's own type comes before every extension method
        let extended_value = self.to_extended_value(operation_resolution.receiver_type);
        let own_type = extended_value
            .own_types
            .types
            .first()
            .and_then(|own_type| own_type.to_outside());

        // a task hides the members of the value that it yields
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        if !extended_value.is_task
            && own_type
                .is_some_and(|own_type| value_type_lists.has_platform_member(own_type, method_name, argument_count))
        {
            return false;
        }

        // take the nearest methods of a type that the value is known to have, and else the nearest ones that can fit. a
        // call of a common name on a value that no method is known to extend is most often one outside the repository
        let is_common_member_name = value_type_lists.common_members.contains(&method_name);
        for search_range in METHOD_SEARCH_RANGES {
            let mut possible_extensions = Vec::new();
            for scope_index in 0..self.file_scope.visible_names.name_scopes.len() {
                let mut fitting_extensions =
                    self.list_fitting_extensions(scope_index, method_name, search_range, &extended_value);

                fitting_extensions.retain(|visible_extension| visible_extension.can_take_arguments(argument_count));

                // a method of another part of a split read can extend a value of any type
                let is_unread = |visible_extension: &VisibleExtension| self.is_unread_extension(visible_extension);
                let has_unread_extension = fitting_extensions.iter().any(is_unread);

                // leave the call open, with every file that it can lead to
                if has_unread_extension {
                    operation_resolution.value_type = ValueType::UNREAD;
                    fitting_extensions.extend(possible_extensions);
                    self.add_extension_files(&fitting_extensions, method_name);
                    return true;
                }

                // find out how well the best method fits
                let best_fit = fitting_extensions
                    .iter()
                    .map(|visible_extension| visible_extension.extension_fit)
                    .min();

                // a method that the value is known to fit ends the search
                match best_fit {
                    Some(ExtensionFit::Known { .. }) => {
                        fitting_extensions
                            .retain(|visible_extension| Some(visible_extension.extension_fit) == best_fit);
                        self.set_visible_extension(operation_resolution, &fitting_extensions, csharp_call);
                        return true;
                    }
                    // remember the nearest ones that can fit
                    Some(ExtensionFit::Possible) if !is_common_member_name && possible_extensions.is_empty() => {
                        possible_extensions = fitting_extensions;
                    }
                    _ => {}
                }
            }

            // no namespace of the range has a better one
            if !possible_extensions.is_empty() {
                self.set_visible_extension(operation_resolution, &possible_extensions, csharp_call);
                return true;
            }
        }
        false
    }

    /// Gives a read the extension property that it names, which C# 14 declares in an `extension` block. Returns whether
    /// a visible file declares one.
    pub(super) fn set_extension_property(
        &mut self,
        operation_resolution: &mut OperationResolution,
        property_name: FactId,
    ) -> bool {
        let Some(visible_property) = self.find_visible_property(operation_resolution.receiver_type, property_name)
        else {
            return false;
        };

        // reference the file of the property and the one whose using shows it
        self.candidate_files.push(visible_property.declared_name.file_id);
        if visible_property.using_file != NO_FACT {
            self.candidate_files.push(visible_property.using_file);
        }

        // the property has its written type
        operation_resolution.set_member(FoundMember {
            type_member: visible_property.extension_receiver.type_member,
            owner_id: visible_property.declared_name.type_id,
        });
        self.apply_extended_type(operation_resolution, visible_property.extension_receiver.receiver_type);
        if self.is_unread_extension(&visible_property) {
            operation_resolution.value_type = ValueType::UNREAD;
        }
        true
    }

    /// Finds the nearest extension property of a type that a value is known to have. The scan of another part of a
    /// split read does not say what its extensions extend, so one of those counts too.
    fn find_visible_property(&mut self, receiver_type: ValueType, property_name: FactId) -> Option<VisibleExtension> {
        if !self.link_index().project_names.has_mark(property_name, EXTENSION_NAME) {
            return None;
        }

        // look in the nearest namespace of each range first
        let extended_value = self.to_extended_value(receiver_type);
        for search_range in METHOD_SEARCH_RANGES {
            for scope_index in 0..self.file_scope.visible_names.name_scopes.len() {
                let fitting_extensions =
                    self.list_fitting_extensions(scope_index, property_name, search_range, &extended_value);

                // list the properties that are sure to fit and the ones that only another part of the read knows
                let mut possible_properties = fitting_extensions;
                possible_properties.retain(|visible_extension| {
                    let is_property = !visible_extension.extension_receiver.type_member.is_method();
                    let is_known_fit = matches!(visible_extension.extension_fit, ExtensionFit::Known { .. });
                    (is_property && is_known_fit) || self.is_unread_extension(visible_extension)
                });

                // one of another part can fit best, so the read can lead to the file of each
                let is_unread = |visible_extension: &&VisibleExtension| self.is_unread_extension(visible_extension);
                if let Some(unread_property) = possible_properties.iter().find(is_unread).copied() {
                    self.add_extension_files(&possible_properties, property_name);
                    return Some(unread_property);
                }

                // take the one that fits best, or go on with the next namespace
                let to_fit = |visible_extension: &VisibleExtension| visible_extension.extension_fit;
                if let Some(visible_property) = possible_properties.into_iter().min_by_key(to_fit) {
                    return Some(visible_property);
                }
            }
        }
        None
    }

    /// Says whether only another part of a split read knows what an extension extends.
    fn is_unread_extension(&self, visible_extension: &VisibleExtension) -> bool {
        let static_class = visible_extension.declared_name.type_id;
        self.link_index().project_types.is_unread(static_class)
    }

    /// Lets the file reference the files whose extension method a call on a value of an unread type can name.
    pub(super) fn add_unread_extensions(&mut self, method_name: FactId) {
        if !self.link_index().project_names.has_mark(method_name, EXTENSION_NAME) {
            return;
        }
        for search_range in METHOD_SEARCH_RANGES {
            // nothing is known about the value, so every visible method can extend it
            let mut visible_extensions = Vec::new();
            for scope_index in 0..self.file_scope.visible_names.name_scopes.len() {
                let extended_value = ExtendedValue::default();
                visible_extensions.extend(self.list_fitting_extensions(
                    scope_index,
                    method_name,
                    search_range,
                    &extended_value,
                ));
            }
            if !visible_extensions.is_empty() {
                self.add_extension_files(&visible_extensions, method_name);
                return;
            }
        }
    }

    /// Lets the file reference the files of extension methods that can be the called one. A common name says too
    /// little.
    fn add_extension_files(&mut self, visible_extensions: &[VisibleExtension], method_name: FactId) {
        let common_members = &self.link_index().linked_rules.value_type_lists.common_members;
        if common_members.contains(&method_name) {
            return;
        }

        // each of their files can declare the called one
        let declared_names: Vec<DeclaredName> = visible_extensions
            .iter()
            .map(|visible_extension| visible_extension.declared_name)
            .collect();
        self.candidate_files.extend(list_declaring_files(&declared_names));
    }

    /// Gives a call the one extension method that is left. Methods of one file settle the call too.
    fn set_visible_extension(
        &mut self,
        operation_resolution: &mut OperationResolution,
        visible_extensions: &[VisibleExtension],
        csharp_call: CSharpCall,
    ) {
        let using_files = visible_extensions
            .iter()
            .map(|visible_extension| visible_extension.using_file)
            .filter(|using_file| *using_file != NO_FACT);
        self.candidate_files.extend(using_files);

        // methods of several files leave the call open. it still returns a type that all of them return
        let declared_names: Vec<DeclaredName> = visible_extensions
            .iter()
            .map(|visible_extension| visible_extension.declared_name)
            .collect();
        let declaring_files = list_declaring_files(&declared_names);
        let to_extension_member =
            |visible_extension: &VisibleExtension| visible_extension.extension_receiver.type_member;

        // reference each of the files
        if declaring_files.len() > 1 {
            self.candidate_files.extend(declaring_files);
            let mut returned_types = visible_extensions
                .iter()
                .map(|visible_extension| to_extension_member(visible_extension).value_type);
            let first_type = returned_types.next().unwrap_or(ValueType::NONE);

            // return a type only if all of them return it
            if returned_types.all(|returned_type| returned_type == first_type) {
                operation_resolution.value_type = first_type;
            }
            return;
        }

        // a method with just as many parameters as the call has arguments comes first
        let is_exact = |visible_extension: &&VisibleExtension| {
            let argument_count = csharp_call.argument_count;
            argument_count
                .is_none_or(|argument_count| argument_count == to_extension_member(visible_extension).parameter_count)
        };

        // take the first method if none is exact
        let called_extension = visible_extensions
            .iter()
            .find(is_exact)
            .or_else(|| visible_extensions.first());
        if let Some(called_extension) = called_extension {
            let found_member = FoundMember {
                type_member: to_extension_member(called_extension),
                owner_id: called_extension.declared_name.type_id,
            };
            self.set_called_member(operation_resolution, found_member);

            // the call can write what the type parameter of the method stands for. the value says it otherwise
            if csharp_call.type_argument == NO_FACT {
                self.apply_extended_type(operation_resolution, called_extension.extension_receiver.receiver_type);
            }
        }
    }

    /// Replaces the type parameter in what an extension method returns. The parameter stands for the type of the
    /// extended value or of its elements, as in `IQueryable<T> Page<T>(this IQueryable<T> rows)`.
    fn apply_extended_type(&self, operation_resolution: &mut OperationResolution, extended_type: ValueType) {
        let method_parameter = self.link_index().linked_rules.value_type_lists.method_parameter;
        let receiver_type = operation_resolution.receiver_type;
        let parameter_type = if extended_type.base_type.to_outside() == Some(method_parameter) {
            receiver_type
        } else {
            ValueType::of(receiver_type.argument_type)
        };

        // put the type into what the method returns
        operation_resolution.value_type = operation_resolution
            .value_type
            .replace_type_parameter(method_parameter, parameter_type);
    }

    /// Lists the extension methods and properties of a name that one step of the search brings in and that can extend a
    /// value. They come from its namespaces and from the types that a `using static` names.
    fn list_fitting_extensions(
        &mut self,
        scope_index: usize,
        extension_name: FactId,
        search_range: SearchRange,
        extended_value: &ExtendedValue,
    ) -> Vec<VisibleExtension> {
        let link_index = self.link_index();
        let Some(name_scope) = self.file_scope.visible_names.name_scopes.get(scope_index) else {
            return Vec::new();
        };

        // list the methods of each namespace up to the limit
        let mut declared_extensions = Vec::new();
        for visible_namespace in &name_scope.namespaces {
            if declared_extensions.len() >= MAXIMUM_DECLARATIONS {
                break;
            }
            let namespace_extensions = self.file_scope.list_declared_names(
                visible_namespace,
                extension_name,
                DeclaredKind::Extension,
                search_range,
            );

            // keep the file of the using with each method
            let using_file = visible_namespace.using_file;
            declared_extensions.extend(
                namespace_extensions
                    .into_iter()
                    .map(|declared_name| (using_file, declared_name)),
            );
        }

        // a static class that a using names shows its extension methods too. pass over the types outside the repository
        for owner_type in self.list_static_types(scope_index) {
            let Some(type_id) = owner_type.value_type.base_type.to_project() else {
                continue;
            };
            for part_id in link_index.project_types.list_type_parts(type_id) {
                let has_extension = link_index.extension_receivers.contains_key(&(part_id, extension_name));
                if let Some(project_type) = link_index.project_types.get(part_id).filter(|_| has_extension) {
                    let declared_name = DeclaredName {
                        file_id: project_type.file_id,
                        kind: DeclaredKind::Extension,
                        type_id: part_id,
                    };
                    declared_extensions.push((owner_type.using_file, declared_name));
                }
            }
        }

        // one static class can hold several methods of the name. the limit counts the methods of every class together
        let every_method = declared_extensions.into_iter().flat_map(|(using_file, declared_name)| {
            let extension_key = (declared_name.type_id, extension_name);
            let extension_receivers = link_index.extension_receivers.get(&extension_key).into_iter().flatten();
            extension_receivers.map(move |extension_receiver| (using_file, declared_name, *extension_receiver))
        });

        // keep the methods that fit the value
        every_method
            .take(MAXIMUM_DECLARATIONS)
            .filter_map(|(using_file, declared_name, extension_receiver)| {
                Some(VisibleExtension {
                    using_file,
                    declared_name,
                    extension_receiver,
                    extension_fit: self.find_extension_fit(extended_value, extension_receiver.receiver_type)?,
                })
            })
            .collect()
    }
}
