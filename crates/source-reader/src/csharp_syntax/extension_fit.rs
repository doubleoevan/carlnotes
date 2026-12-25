//! Says whether a value can have the type that an extension method extends, from the types that the read knows for the
//! value and for its elements.

use crate::name_table::NameTable;
use crate::typed_languages::check_candidates::to_own_name;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::FactId;
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::FileTyping;

/// Says how well a value fits the type that an extension method extends. The better fit is the smaller one.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) enum ExtensionFit {
    /// The value is of the type.
    Known {
        /// Counts the types of the value that are nearer than this one.
        nearer_types: usize,
        /// Counts the types of its elements that are nearer than the ones that the method takes.
        nearer_element_types: usize,
        /// Marks a method that takes elements of every type. A method for the type of the elements comes first.
        takes_every_element: bool,
    },
    /// The value can be of the type. The read does not know enough about one of the two.
    Possible,
}

impl ExtensionFit {
    /// Says how well a value fits its own type.
    const EXACT_FIT: Self = Self::Known {
        nearer_types: 0,
        nearer_element_types: 0,
        takes_every_element: false,
    };
}

/// Holds what is known about the type of a value or of its elements.
#[derive(Clone, Debug, Default)]
pub(super) struct KnownTypes {
    /// Lists the types that the value is of, the nearest first. A type of .NET is under its listed name.
    pub(super) types: Vec<TypeRef>,
    /// Marks a value that can be of more types, because neither a rule nor a package table says what its type extends.
    can_have_other_types: bool,
}

/// Holds what is known about a value that a call extends.
#[derive(Clone, Debug, Default)]
pub(super) struct ExtendedValue {
    /// Holds the types of the value itself.
    pub(super) own_types: KnownTypes,
    /// Holds the types of its elements.
    element_types: KnownTypes,
    /// Marks a task, which is no value of the type that it yields.
    pub(super) is_task: bool,
}

impl ExtendedValue {
    /// Says whether every known type of the value has another own name than a type. The namespace says nothing, because
    /// a type that no rule lists has only the name that the code writes.
    pub(super) fn has_other_type_name(&self, name_table: &NameTable, type_name: FactId) -> bool {
        let own_name = to_own_name(name_table.text(type_name));
        let known_types = &self.own_types.types;

        // a value without a known type can be of any type
        !known_types.is_empty()
            && known_types.iter().all(|known_type| {
                let known_name = known_type.to_outside();
                known_name.is_none_or(|known_name| to_own_name(name_table.text(known_name)) != own_name)
            })
    }
}

impl FileTyping<'_, '_> {
    /// Collects what is known about a value and about its elements.
    pub(super) fn to_extended_value(&self, value_type: ValueType) -> ExtendedValue {
        let value_type_lists = &self.link_index().linked_rules.value_type_lists;
        let own_types = if value_type.base_type.is_none() && value_type.argument_count == 1 {
            // a value that is known by its elements alone is an array or a list in memory
            self.to_known_types(TypeRef::outside(value_type_lists.list_type))
        } else {
            self.to_known_types(value_type.base_type)
        };

        // a type of .NET can say what it holds, such as the characters of a text
        let element_type = if value_type.argument_count == 1 {
            value_type.argument_type
        } else {
            let mut outside_types = own_types.types.iter().filter_map(|own_type| own_type.to_outside());
            let element_name = outside_types.find_map(|own_type| value_type_lists.find_platform_element(own_type));
            element_name.map_or(TypeRef::NONE, TypeRef::outside)
        };
        ExtendedValue {
            own_types,
            element_types: self.to_known_types(element_type),
            is_task: value_type.is_task,
        }
    }

    /// Lists the types that a value of one type is of.
    fn to_known_types(&self, value_type: TypeRef) -> KnownTypes {
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let mut known_types = KnownTypes::default();
        if value_type.is_none() {
            return known_types;
        }

        // a type of the repository is one of the known types itself
        for receiver_type in self.list_receiver_types(ValueType::of(value_type)) {
            let Some(outside_name) = receiver_type.to_outside() else {
                known_types.types.push(receiver_type);
                continue;
            };

            // the table of the packages lists the types that one of its types is
            let platform_type = value_type_lists.to_platform_type(&link_index.name_table, outside_name);
            let package_types = &link_index.package_types;
            known_types.can_have_other_types |= platform_type.is_none()
                && !link_index
                    .package_members
                    .has_known_base_types(outside_name, package_types);
            let base_names = link_index.package_members.list_base_names(outside_name);

            // add the type and every type above it
            for type_name in std::iter::once(outside_name).chain(base_names) {
                self.add_platform_types(&mut known_types, type_name);
            }
        }
        known_types
    }

    /// Adds a type outside the repository. The rules list every type that a type of .NET is.
    fn add_platform_types(&self, known_types: &mut KnownTypes, type_name: FactId) {
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let platform_type = value_type_lists.to_platform_type(&link_index.name_table, type_name);
        let platform_supertypes = platform_type.map_or(&[][..], |platform_type| {
            value_type_lists.list_platform_supertypes(platform_type)
        });

        // add each of the types once
        let listed_types =
            std::iter::once(platform_type.unwrap_or(type_name)).chain(platform_supertypes.iter().copied());
        for listed_type in listed_types.map(TypeRef::outside) {
            if !known_types.types.contains(&listed_type) {
                known_types.types.push(listed_type);
            }
        }
    }

    /// Says how well a value fits the type that an extension method extends. A value that cannot be of the type has no
    /// fit.
    pub(super) fn find_extension_fit(
        &self,
        extended_value: &ExtendedValue,
        extended_type: ValueType,
    ) -> Option<ExtensionFit> {
        // a method of `object` or of a type parameter extends every value
        let value_type_lists = &self.link_index().linked_rules.value_type_lists;
        let extended_type = extended_type.replace_type_parameter(value_type_lists.method_parameter, ValueType::NONE);
        if extended_type.is_none() && extended_type.argument_count == 0 {
            return Some(ExtensionFit::Possible);
        }

        // only a method of a task extends a task
        let has_known_value = !extended_value.own_types.types.is_empty();
        if extended_value.is_task != extended_type.is_task && (has_known_value || extended_value.is_task) {
            return None;
        }

        // a method of an array extends a value that is known by its elements
        let own_type = if extended_type.base_type.is_none() && extended_type.argument_count == 1 {
            TypeRef::outside(value_type_lists.list_type)
        } else {
            extended_type.base_type
        };

        // the value has to fit as a whole
        let own_fit = self.find_type_fit(&extended_value.own_types, own_type)?;
        if extended_type.argument_count != 1 {
            return Some(own_fit);
        }

        // the elements have to fit too. a type parameter takes elements of every type
        let takes_every_element = extended_type.argument_type.is_none();
        let element_fit = if takes_every_element {
            ExtensionFit::EXACT_FIT
        } else {
            self.find_type_fit(&extended_value.element_types, extended_type.argument_type)?
        };

        // elements of a nearer type decide between two methods of one list type
        Some(match (own_fit, element_fit) {
            (
                ExtensionFit::Known { nearer_types, .. },
                ExtensionFit::Known {
                    nearer_types: nearer_element_types,
                    ..
                },
            ) => ExtensionFit::Known {
                nearer_types,
                nearer_element_types,
                takes_every_element,
            },
            _ => ExtensionFit::Possible,
        })
    }

    /// Says how well a value of known types fits one type.
    fn find_type_fit(&self, known_types: &KnownTypes, wanted_type: TypeRef) -> Option<ExtensionFit> {
        if known_types.types.is_empty() || wanted_type.is_none() {
            return Some(ExtensionFit::Possible);
        }

        // a type of .NET has one name in the rules
        let link_index = self.link_index();
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let platform_type = self.find_platform_type(wanted_type);
        let listed_type = platform_type.map_or(wanted_type, TypeRef::outside);

        // the type fits best if it stands first among the types of the value
        let known_type_index = known_types
            .types
            .iter()
            .position(|known_type| *known_type == listed_type);
        if let Some(nearer_types) = known_type_index {
            return Some(ExtensionFit::Known {
                nearer_types,
                nearer_element_types: 0,
                takes_every_element: false,
            });
        }

        // a call before this one can have made another list or a query of a list
        let enumerable_type = TypeRef::outside(value_type_lists.enumerable_type);
        let is_changed_list = platform_type
            .is_some_and(|type_name| value_type_lists.changed_list_types.contains(&type_name))
            && known_types.types.contains(&enumerable_type);
        if is_changed_list {
            return Some(ExtensionFit::Possible);
        }

        // a type outside the repository never extends one of the repository. a value of an unlisted type can be of a
        // type of a package too, or of an interface of .NET
        let outside_name = wanted_type.to_outside().filter(|_| known_types.can_have_other_types)?;
        let can_be_implemented =
            platform_type.is_none_or(|_| is_interface_name(link_index.name_table.text(outside_name)));
        can_be_implemented.then_some(ExtensionFit::Possible)
    }
}

/// Says whether a type's name is the one of an interface, such as `System.IDisposable`.
pub(super) fn is_interface_name(type_name: &str) -> bool {
    to_own_name(type_name)
        .strip_prefix('I')
        .is_some_and(starts_with_uppercase)
}
