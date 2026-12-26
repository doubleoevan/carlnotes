//! Lists the uses of types and extension methods from NuGet packages in one C# file.
//!
//! A use is a construction of such a type, a call, a read or a write of its member, a call of an extension method, an
//! attribute or a base type. The type of a field or a parameter alone is no use. Several packages can ship one name, so
//! a use names each of them.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashSet};

use crate::csharp_syntax::ATTRIBUTE_ENDING;
use crate::csharp_syntax::extension_fit::is_interface_name;
use crate::csharp_syntax::package_tables::PACKAGE_SEPARATOR;
use crate::csharp_syntax::project_names::PACKAGE_METHOD_NAME;
use crate::repository_map::linked_results::PackageUse;
use crate::typed_languages::check_candidates::to_own_name;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{FactId, NO_FACT, OperationFact, OperationKind};
use crate::typed_languages::package_uses::count_calls;
use crate::typed_languages::project_types::{FoundMember, WantedMember};
use crate::typed_languages::value_types::{TypeRef, ValueType};
use crate::typed_languages::value_typing::{FileTyping, MemberLookup, OperationResolution};

/// Limits the types of packages whose members the bare names of one file can reach. No file of the public apps has more
/// than a few.
const MAXIMUM_INHERITED_TYPES: usize = 16;

/// Holds what a use reaches in a package.
struct UsedPackageMember<'link> {
    /// Names the packages that ship it.
    package_names: Cow<'link, str>,
    /// Holds the type's own name or the name of the extension method.
    bound_name: &'link str,
    /// Names the member, or again the type or the extension method.
    api_name: &'link str,
}

/// Lists the package uses of one file in the order of their lines.
pub fn list_csharp_package_uses<'link>(file_typing: &mut FileTyping<'link, '_>) -> Vec<PackageUse<'link>> {
    let file_facts = file_typing.file_facts();
    let counts_by_line = count_calls(file_facts, |operation_fact| operation_fact.line);
    let to_package_use = |operation_line: u32, used_member: UsedPackageMember<'link>| PackageUse {
        imported_name: used_member.package_names,
        bound_name: used_member.bound_name,
        api_name: used_member.api_name.into(),
        line: operation_line,
        calls_on_line: counts_by_line.get(&operation_line).copied().unwrap_or(1),
    };

    // list what the code constructs, calls, reads and writes
    let file_operations = file_facts.operations.iter().enumerate();
    let mut package_uses: Vec<PackageUse<'link>> = file_operations
        .filter_map(|(operation_index, operation_fact)| {
            let operation_resolution = file_typing.resolve_operation(operation_index);
            let used_member = file_typing.find_used_package_member(operation_fact, &operation_resolution)?;
            Some(to_package_use(operation_fact.line, used_member))
        })
        .collect();

    // list the names of the base types as the file writes them
    let every_supertype = file_facts.types.iter().flat_map(|type_fact| &type_fact.supertypes);
    let base_names: HashSet<FactId> = every_supertype
        .map(|written_type| file_facts.to_written_name(*written_type))
        .collect();

    // list the attributes and the base types at the first line that names each one
    let name_table = &file_typing.link_index().name_table;
    let named_types = file_facts.type_uses.iter().filter(|type_use| {
        base_names.contains(&type_use.name)
            || to_own_name_without_type_count(name_table.text(type_use.name)).ends_with(ATTRIBUTE_ENDING)
    });

    // leave out the types of the repository and those of .NET
    package_uses.extend(named_types.filter_map(|type_use| {
        let named_type = file_typing.file_scope.type_of_name(type_use.name);
        let used_member = file_typing.find_shipped_type(named_type, None)?;
        Some(to_package_use(type_use.line, used_member))
    }));

    // list what a base class from a package gives the code, such as the `Database` of a `DbContext`, at its first line
    let inherited_types = file_typing.list_inherited_types();
    package_uses.extend(file_facts.value_uses.iter().filter_map(|value_use| {
        let used_member = file_typing.find_inherited_member(&inherited_types, value_use.name)?;
        Some(to_package_use(value_use.line, used_member))
    }));
    package_uses.sort_by_key(|package_use| package_use.line);
    package_uses
}

impl<'link> FileTyping<'link, '_> {
    /// Finds what a use reaches in a package. A member of the app itself is none.
    fn find_used_package_member(
        &mut self,
        operation_fact: &OperationFact,
        operation_resolution: &OperationResolution,
    ) -> Option<UsedPackageMember<'link>> {
        if operation_resolution.is_construction {
            return self.find_shipped_type(operation_resolution.value_type, None);
        }
        let receiver_type = operation_resolution.receiver_type;
        let is_declared_by_app = match &operation_resolution.found_member {
            Some(found_member) => self.is_declared_by_app(receiver_type, found_member),
            None => operation_resolution.call_file != NO_FACT,
        };
        if is_declared_by_app {
            return None;
        }

        // an extension method comes from its own package. any other member comes from the package of the type that
        // declares it
        let extension_method = self.find_extension_method(operation_fact, receiver_type);
        if extension_method.is_some() {
            return extension_method;
        }

        // a member of a task that nothing waited for belongs to the task, such as `ConfigureAwait`
        if receiver_type.is_task {
            return None;
        }
        let outside_type = self.find_outside_owner(operation_fact, receiver_type)?;
        self.find_shipped_type(outside_type, Some(operation_fact.name))
    }

    /// Says whether the app declares a found member itself. An interface beside a base class only repeats what the
    /// class has already, from the app or from a package.
    fn is_declared_by_app(&self, receiver_type: ValueType, found_member: &FoundMember) -> bool {
        let is_interface = |type_id: u32| self.is_app_interface(type_id);
        let receiver_id = receiver_type.base_type.to_project();
        !is_interface(found_member.owner_id) || receiver_id.is_none_or(is_interface)
    }

    /// Says whether a type of the app is an interface by its name.
    fn is_app_interface(&self, type_id: u32) -> bool {
        let link_index = self.link_index();
        let project_type = link_index.project_types.get(type_id);
        project_type.is_some_and(|project_type| is_interface_name(link_index.name_table.text(project_type.name)))
    }

    /// Finds the packages that ship a type, or the type that declares the member that a use reaches in it.
    fn find_shipped_type(
        &self,
        value_type: ValueType,
        member_name: Option<FactId>,
    ) -> Option<UsedPackageMember<'link>> {
        let link_index = self.link_index();
        let declaring_type = member_name.map_or(value_type, |member_name| {
            link_index.package_members.find_declaring_type(value_type, member_name)
        });
        let full_name = declaring_type.base_type.to_outside()?;

        // a nested type comes with the type around it
        let package_names = link_index
            .package_types
            .find_outer_packages(&link_index.name_table, full_name)?;
        let own_name = to_own_name_without_type_count(link_index.name_table.text(full_name));
        Some(UsedPackageMember {
            package_names: link_index.name_table.text(package_names).into(),
            bound_name: own_name,
            api_name: member_name.map_or(own_name, |member_name| link_index.name_table.text(member_name)),
        })
    }

    /// Finds the packages whose extension method a call on a value can name.
    fn find_extension_method(
        &mut self,
        operation_fact: &OperationFact,
        receiver_type: ValueType,
    ) -> Option<UsedPackageMember<'link>> {
        let link_index = self.link_index();
        let is_extension = operation_fact.kind == OperationKind::Call
            && link_index
                .project_names
                .has_mark(operation_fact.name, PACKAGE_METHOD_NAME)
            && !self.is_type_receiver(receiver_type, operation_fact.receiver);

        // every other call belongs to its receiver
        if !is_extension {
            return None;
        }

        // a member of the value's own type comes first, unless only the extension method takes the written type
        let type_argument = self.file_scope.type_of_written(operation_fact.type_argument);
        let is_generic = self
            .find_generic_extension(receiver_type, operation_fact.name, type_argument)
            .is_some();
        if !is_generic && self.has_own_member(operation_fact, receiver_type) {
            return None;
        }

        // take the likeliest methods
        let fitting_methods = self.list_fitting_methods(receiver_type, operation_fact.name);
        let best_rank = fitting_methods
            .iter()
            .map(|fitting_method| fitting_method.method_rank)
            .min()?;

        // a call of a common name on a value that no method is known to extend is most often one of .NET or of the app
        let common_members = &link_index.linked_rules.value_type_lists.common_members;
        if best_rank.is_guess && common_members.contains(&operation_fact.name) {
            return None;
        }

        // name each package of these methods once
        let best_methods = fitting_methods
            .iter()
            .filter(|fitting_method| fitting_method.method_rank == best_rank);
        let package_names: BTreeSet<&str> = best_methods
            .map(|fitting_method| fitting_method.extension_value.package_name)
            .filter(|package_name| *package_name != NO_FACT)
            .map(|package_name| link_index.name_table.text(package_name))
            .collect();

        // name the method twice, because no type of the value declares it
        let package_names = join_package_names(&Vec::from_iter(package_names))?;
        let method_name = link_index.name_table.text(operation_fact.name);
        Some(UsedPackageMember {
            package_names,
            bound_name: method_name,
            api_name: method_name,
        })
    }

    /// Says whether a value's own type has a member of the called name. It comes before every extension method.
    fn has_own_member(&self, operation_fact: &OperationFact, receiver_type: ValueType) -> bool {
        let link_index = self.link_index();
        let argument_count = (!operation_fact.has_more_arguments).then_some(operation_fact.argument_count);
        let value_type_lists = &link_index.linked_rules.value_type_lists;
        let is_platform_member = receiver_type.base_type.to_outside().is_some_and(|platform_type| {
            !receiver_type.is_task
                && value_type_lists.has_platform_member(platform_type, operation_fact.name, argument_count)
        });

        // look at the types from packages after that
        is_platform_member || {
            let outside_ancestors = link_index.project_types.list_outside_ancestors(receiver_type);
            let mut outside_ancestors = outside_ancestors.into_iter();

            // one type with the member is enough
            outside_ancestors.any(|ancestor_type| {
                link_index
                    .package_members
                    .has_listed_member(ancestor_type, operation_fact.name)
            })
        }
    }

    /// Finds the type outside the repository that a use of a member is on: the type of the value, or what a type that
    /// the app declares extends.
    fn find_outside_owner(&mut self, operation_fact: &OperationFact, receiver_type: ValueType) -> Option<ValueType> {
        let link_index = self.link_index();
        let Some(type_id) = receiver_type.base_type.to_project() else {
            return Some(receiver_type);
        };

        // a call of a function inside a function, of a delegate or of a method in an unread file inherits nothing
        let is_local_function = self
            .file_scope
            .visible_names
            .local_functions
            .contains_key(&operation_fact.name);
        let member_lookup = MemberLookup {
            is_own: operation_fact.kind == OperationKind::BareCall,
            ..MemberLookup::on_value(receiver_type, operation_fact.name)
        };

        // leave out a local name, a name in lower case and a member of the app
        let own_field = self.find_member(member_lookup, WantedMember::Field);
        if is_local_function
            || !starts_with_uppercase(link_index.name_table.text(operation_fact.name))
            || self.has_unread_members(member_lookup)
            || own_field.is_some_and(|own_field| self.is_declared_by_app(receiver_type, &own_field))
        {
            return None;
        }

        // a class has one base class, and the interfaces beside it declare no member that the class leaves out. an
        // interface of the app has the members of the package's interface that it extends
        let is_interface = |type_name: FactId| is_interface_name(link_index.name_table.text(type_name));
        let is_own_interface = self.is_app_interface(type_id);
        let outside_ancestors = link_index.project_types.list_outside_ancestors(receiver_type);

        // keep the classes above a class and the interfaces above an interface
        let possible_owners: Vec<ValueType> = outside_ancestors
            .into_iter()
            .filter(|ancestor_type| {
                let full_name = ancestor_type.base_type.to_outside().unwrap_or(NO_FACT);
                is_interface(full_name) == is_own_interface
                    && (!is_own_interface || link_index.package_types.find_type_packages(full_name).is_some())
            })
            .collect();

        // take the nearest type if the table does not know the member
        let listing_owner = possible_owners.iter().find(|owner_type| {
            link_index
                .package_members
                .has_listed_member(**owner_type, operation_fact.name)
        });
        listing_owner.or(possible_owners.first()).copied()
    }

    /// Lists the types from packages that the types of the file extend, each one once.
    fn list_inherited_types(&mut self) -> Vec<ValueType> {
        let link_index = self.link_index();
        let mut inherited_types: Vec<ValueType> = Vec::new();
        for type_id in self.file_scope.list_types_in_scope() {
            // look at every type outside the repository that the type extends
            let own_type = ValueType::of(TypeRef::project(*type_id));
            for ancestor_type in link_index.project_types.list_outside_ancestors(own_type) {
                let outside_name = ancestor_type.base_type.to_outside();
                let is_package_type = outside_name
                    .is_some_and(|full_name| link_index.package_types.find_type_packages(full_name).is_some());

                // two types of the file can extend the same one
                let is_new_type = !inherited_types.contains(&ancestor_type);
                if is_package_type && is_new_type && inherited_types.len() < MAXIMUM_INHERITED_TYPES {
                    inherited_types.push(ancestor_type);
                }
            }
        }
        inherited_types
    }

    /// Finds a member that a type of the file inherits from a type of a package. A member of the app itself is none.
    fn find_inherited_member(
        &mut self,
        inherited_types: &[ValueType],
        member_name: FactId,
    ) -> Option<UsedPackageMember<'link>> {
        let link_index = self.link_index();
        let mut inherited_types = inherited_types.iter();
        let listing_type = inherited_types.find(|inherited_type| {
            link_index
                .package_members
                .has_listed_member(**inherited_type, member_name)
        })?;

        // a member that the app declares hides the inherited one
        let mut types_in_scope = self.file_scope.list_types_in_scope().iter();
        let has_own_member =
            types_in_scope.any(|type_id| !link_index.project_types.list_members(*type_id, member_name).is_empty());

        // leave out the name of an enum too
        if has_own_member || self.is_enum_name(*listing_type, member_name) {
            None
        } else {
            self.find_shipped_type(*listing_type, Some(member_name))
        }
    }

    /// Says whether the file writes the name of an inherited member only for the enum of the same name, such as
    /// `CascadeMode.Stop`. The table lists no member of an enum.
    fn is_enum_name(&self, owner_type: ValueType, member_name: FactId) -> bool {
        let link_index = self.link_index();
        let package_members = &link_index.package_members;
        let member_type = package_members.find_member_type(owner_type, member_name, ValueType::NONE);
        let type_name = member_type.and_then(|member_type| member_type.base_type.to_outside());

        // a name that also stands alone is the member
        self.file_facts().names_without_dot.binary_search(&member_name).is_err()
            && type_name.is_some_and(|type_name| {
                let own_name = to_own_name_without_type_count(link_index.name_table.text(type_name));
                own_name == link_index.name_table.text(member_name) && !package_members.has_listed_members(type_name)
            })
    }
}

/// Returns the own name of a type as the code writes it, without the number of its type parameters.
fn to_own_name_without_type_count(full_name: &str) -> &str {
    let own_name = to_own_name(full_name);
    own_name
        .split_once('`')
        .map_or(own_name, |(name_without_type_count, _)| name_without_type_count)
}

/// Joins the names of several packages. Returns nothing for no name.
fn join_package_names<'link>(package_names: &[&'link str]) -> Option<Cow<'link, str>> {
    match package_names {
        [] => None,
        [package_name] => Some(Cow::Borrowed(package_name)),
        _ => Some(Cow::Owned(package_names.join(&PACKAGE_SEPARATOR.to_string()))),
    }
}
