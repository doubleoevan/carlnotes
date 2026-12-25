//! Resolves the type names that one C# file writes, in the compiler's order. The file's own types and the types that
//! its base types nest come first. The steps of `visible_names` follow.

use crate::csharp_syntax::package_types::PackageTypeVersion;
use crate::csharp_syntax::project_names::{
    ALIAS_NAME, NAMESPACE_PART, NESTED_TYPE_NAME, PACKAGE_TYPE_NAME, TYPE_NAME, UsingAlias,
};
use crate::csharp_syntax::visible_names::{MAXIMUM_DECLARATIONS, NameScope, VisibleNamespace, list_every_declaration};
use crate::typed_languages::declared_names::{
    DeclaredKind, DeclaredName, FileId, MAXIMUM_CANDIDATE_FILES, list_declaring_files,
};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, ResolvedType};
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Stands before a full name that no using and no namespace changes.
const FULL_NAME_START: &str = "global";

/// Says which files a search takes a declaration from.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum SearchRange {
    /// Takes the files of the file's own project and of the projects that it references.
    SeenProjects,
    /// Takes every file. A name that the build files do not lead to can still have only one declaration.
    EveryFile,
    /// Takes no file, only the types of packages that an older version of another package brings in. A project with a
    /// newer version has none of them.
    PackagesNeededByOlderVersions,
}

/// Lists the ranges of a search for a method, the nearer one first.
pub(crate) const METHOD_SEARCH_RANGES: [SearchRange; 2] = [SearchRange::SeenProjects, SearchRange::EveryFile];

/// Lists the ranges of a search for a type, the likelier one first.
pub(super) const TYPE_SEARCH_RANGES: [SearchRange; 3] = [
    SearchRange::SeenProjects,
    SearchRange::EveryFile,
    SearchRange::PackagesNeededByOlderVersions,
];

/// Holds a written name in the parts that a search reads.
#[derive(Clone, Copy, Debug)]
pub(super) struct SearchedName<'text> {
    /// Marks the first name.
    pub(super) first_name: FactId,
    /// Holds the names after the first one, joined by dots.
    pub(super) rest_text: &'text str,
}

impl<'link, 'paths> FileScope<'link, 'paths> {
    /// Resolves a written type name in the compiler's order.
    pub(crate) fn find_csharp_type(&mut self, written_name: FactId) -> ResolvedType<'paths> {
        let link_index = self.link_index;
        let written_text = link_index.name_table.text(written_name);

        // a name after `::` goes on from an alias. the alias `global` starts a full name
        if let Some((alias_text, dotted_text)) = written_text.split_once("::") {
            return if alias_text == FULL_NAME_START {
                self.find_type_by_full_name(dotted_text)
            } else {
                self.find_type_behind_alias(alias_text, dotted_text)
            };
        }

        // a name with no dot is already known by its index
        if written_text.contains('.') {
            return self.find_dotted_type(written_text);
        }
        let searched_name = SearchedName {
            first_name: written_name,
            rest_text: "",
        };
        self.find_visible_type(searched_name, written_text)
    }

    /// Resolves a dotted name that code writes as a value.
    pub(crate) fn find_dotted_type(&mut self, dotted_text: &str) -> ResolvedType<'paths> {
        let (first_text, rest_text) = dotted_text.split_once('.').unwrap_or((dotted_text, ""));
        let first_name = self.link_index.name_table.find(first_text).unwrap_or(NO_FACT);
        self.find_visible_type(SearchedName { first_name, rest_text }, dotted_text)
    }

    /// Searches a name step after step, first in the projects that the file sees and then in every file.
    fn find_visible_type(&mut self, searched_name: SearchedName<'_>, written_text: &str) -> ResolvedType<'paths> {
        // most names stand for no type that a file declares, a rule lists or a package ships. only a dotted name can go
        // on from a namespace
        let project_names = &self.link_index.project_names;
        let known_marks = TYPE_NAME | NESTED_TYPE_NAME | ALIAS_NAME | PACKAGE_TYPE_NAME;
        let is_known_name = project_names.has_mark(searched_name.first_name, known_marks);
        let starts_with_namespace =
            !searched_name.rest_text.is_empty() && project_names.has_mark(searched_name.first_name, NAMESPACE_PART);
        if !is_known_name && !starts_with_namespace {
            return ResolvedType::none();
        }

        // the types of the file itself come first
        if is_known_name && let Some(own_type) = self.find_own_type_id(searched_name.first_name) {
            return self.to_declared_type(own_type, searched_name.rest_text);
        }

        // the first step that knows the name settles it
        for search_range in TYPE_SEARCH_RANGES {
            for name_scope in &self.visible_names.name_scopes {
                let scope_type = if is_known_name {
                    self.find_in_scope(name_scope, searched_name, search_range)
                } else {
                    None
                };

                // a namespace around the code can hold the rest of a dotted name
                let found_type = scope_type.or_else(|| {
                    (starts_with_namespace && name_scope.is_enclosing)
                        .then(|| self.find_in_enclosing_namespaces(name_scope, written_text, search_range))
                        .flatten()
                });

                // go on to the next step only if this one does not know the name
                if let Some(found_type) = found_type {
                    return found_type;
                }
            }
        }
        ResolvedType::none()
    }

    /// Finds the type that one step supplies for a name. Finds none if the step does not know the name. A name that
    /// the step supplies twice has no type, and the file references each file that declares it.
    pub(super) fn find_in_scope(
        &self,
        name_scope: &NameScope<'link>,
        searched_name: SearchedName<'_>,
        search_range: SearchRange,
    ) -> Option<ResolvedType<'paths>> {
        if search_range == SearchRange::PackagesNeededByOlderVersions {
            return self.find_package_type(name_scope, searched_name, true);
        }

        // an alias of the step wins over its namespaces
        let SearchedName { first_name, rest_text } = searched_name;
        let mut using_aliases = name_scope.aliases.iter();
        if let Some(using_alias) = using_aliases.find(|using_alias| using_alias.name == first_name) {
            return Some(self.read_alias(*using_alias, rest_text));
        }

        // collect what each namespace of the step declares under the name, or what a rule lists there
        let link_index = self.link_index;
        let listed_names = &link_index.linked_rules.listed_names;
        let mut declared_names: Vec<DeclaredName> = Vec::new();
        let mut listed_type = NO_FACT;
        let mut using_file = NO_FACT;
        let mut supplier_count = 0;

        for visible_namespace in &name_scope.namespaces {
            let namespace_declared =
                self.list_declared_names(visible_namespace, first_name, DeclaredKind::Type, search_range);

            // pass over a namespace without the name
            let listed_name = listed_names
                .find(visible_namespace.name, first_name)
                .filter(|_| visible_namespace.is_listed);
            if namespace_declared.is_empty() && listed_name.is_none() {
                continue;
            }

            // two versions of a package can list one name in two namespaces. only one of them is installed
            let listed_name = listed_name.unwrap_or(listed_type);
            let common_type = self.find_common_type(listed_type, listed_name);
            supplier_count += u32::from(common_type.is_none());
            using_file = visible_namespace.using_file;
            listed_type = common_type.unwrap_or(listed_name);
            declared_names.extend(namespace_declared);

            // two suppliers leave the name open. the others can only add more files
            if supplier_count > 1 && declared_names.len() >= MAXIMUM_DECLARATIONS {
                break;
            }
        }

        // a type that a `using static` names can nest one of the name
        if link_index.project_names.has_mark(first_name, NESTED_TYPE_NAME) {
            // each of these types is another supplier of the name
            for (outer_type, visible_using) in self.list_outer_types(name_scope).iter().zip(&name_scope.static_types) {
                if let Some(nested_type) = self.find_nested_in(*outer_type, first_name) {
                    supplier_count += 1;
                    using_file = visible_using.using_file;
                    declared_names.push(nested_type);
                }
            }
        }

        // a type of a package comes last
        if supplier_count == 0 {
            return self.find_package_type(name_scope, searched_name, false);
        }

        // settle the name if every declaration is a part of one type, or if one rule alone lists it
        let first_type_parts = declared_names
            .iter()
            .map(|declared_name| link_index.project_types.to_first_type_part(declared_name.type_id));
        let mut declared_types: Vec<u32> = first_type_parts.collect();
        declared_types.sort_unstable();
        declared_types.dedup();
        let mut resolved_type = match declared_types.as_slice() {
            [declared_type] if supplier_count == 1 => self.to_declared_type(*declared_type, rest_text),
            [] if supplier_count == 1 => self.to_listed_type(listed_type, rest_text),
            _ => ResolvedType {
                file_ids: list_declaring_files(&declared_names),
                ..ResolvedType::none()
            },
        };
        resolved_type.using_file = using_file;
        Some(resolved_type)
    }

    /// Finds the type of a NuGet package that one step supplies for a name. The table holds the types of several
    /// versions of a package, so a type that the read declares or a rule lists comes first. The type of the newest
    /// version counts. A name that two types of it share has no type.
    fn find_package_type(
        &self,
        name_scope: &NameScope<'link>,
        SearchedName { first_name, rest_text }: SearchedName<'_>,
        is_needed_by_older_version: bool,
    ) -> Option<ResolvedType<'paths>> {
        let link_index = self.link_index;
        if !link_index.project_names.has_mark(first_name, PACKAGE_TYPE_NAME) {
            return None;
        }

        // look for the type in each namespace of the step
        let scope_namespaces = name_scope.namespaces.iter();
        let package_types: Vec<_> = scope_namespaces
            .filter_map(|visible_namespace| {
                let package_type = link_index.package_types.find_type(visible_namespace.name, first_name)?;

                // the packages that only an older version brings in have a search of their own
                let is_wanted_type = (package_type.type_version == PackageTypeVersion::NeededByOlderVersion)
                    == is_needed_by_older_version;
                is_wanted_type.then_some((package_type, visible_namespace.using_file))
            })
            .collect();

        // keep the types of the newest version
        let newest_version = package_types
            .iter()
            .map(|(package_type, _)| package_type.type_version)
            .min()?;
        let mut newest_types = package_types
            .iter()
            .filter(|(package_type, _)| package_type.type_version == newest_version);
        let (package_type, using_file) = *newest_types.next()?;

        // leave the name open if two types are left
        if newest_types.next().is_some() {
            return Some(ResolvedType::none());
        }
        Some(ResolvedType {
            using_file,
            ..self.to_listed_type(package_type.full_name, rest_text)
        })
    }

    /// Returns the one of two listed types that the other one counts as.
    fn find_common_type(&self, first_type: FactId, second_type: FactId) -> Option<FactId> {
        let value_type_lists = &self.link_index.linked_rules.value_type_lists;

        // compare in both directions
        if value_type_lists.find_base_type(first_type) == Some(second_type) {
            Some(second_type)
        } else {
            value_type_lists
                .find_base_type(second_type)
                .filter(|base_type| *base_type == first_type)
        }
    }

    /// Lists what a namespace declares under a name, in the files of a range.
    pub(crate) fn list_declared_names(
        &self,
        visible_namespace: &VisibleNamespace<'link>,
        own_name: FactId,
        wanted_kind: DeclaredKind,
        search_range: SearchRange,
    ) -> Vec<DeclaredName> {
        let every_declared = visible_namespace
            .package_names
            .and_then(|package_names| package_names.get(&own_name));
        let Some(every_declared) = every_declared else {
            return Vec::new();
        };

        // keep the files of the range
        match search_range {
            SearchRange::SeenProjects => {
                self.visible_names
                    .list_visible_declarations(self.link_index, every_declared, wanted_kind)
            }
            SearchRange::EveryFile => list_every_declaration(every_declared, wanted_kind),
            SearchRange::PackagesNeededByOlderVersions => Vec::new(),
        }
    }

    /// Lists the type of the repository that each `using static` of a step names. The step keeps them, because every
    /// other name of the file asks for them too.
    fn list_outer_types<'scope>(&self, name_scope: &'scope NameScope<'link>) -> &'scope [Option<u32>] {
        name_scope.outer_types.get_or_init(|| {
            let static_usings = name_scope.static_types.iter();
            static_usings
                .map(|visible_using| self.find_outer_type(name_scope, visible_using.name))
                .collect()
        })
    }

    /// Finds the type of the repository that a `using static` of a step names. The namespaces of the other steps count
    /// for it too, as in `using static Prices` inside a namespace.
    fn find_outer_type(&self, name_scope: &NameScope<'link>, written_name: FactId) -> Option<u32> {
        let named_type = self.find_type_by_full_name(self.link_index.name_table.text(written_name));
        if let Some(type_id) = named_type.value_type.base_type.to_project() {
            return Some(type_id);
        }

        // the search of the step itself needs the type that this one looks for
        let name_scopes = self.visible_names.name_scopes.iter();
        let other_scopes = name_scopes.filter(|other_scope| !std::ptr::eq(*other_scope, name_scope));

        // take the first type of the name in the namespaces of the other steps
        let mut other_namespaces = other_scopes.flat_map(|other_scope| &other_scope.namespaces);
        other_namespaces.find_map(|visible_namespace| {
            let search_range = SearchRange::SeenProjects;
            let declared_types =
                self.list_declared_names(visible_namespace, written_name, DeclaredKind::Type, search_range);
            declared_types.first().map(|declared_type| declared_type.type_id)
        })
    }

    /// Finds a type that a type of a `using static` nests.
    fn find_nested_in(&self, outer_type: Option<u32>, nested_name: FactId) -> Option<DeclaredName> {
        // the nested type is one of the repository too
        let project_types = &self.link_index.project_types;
        let nested_type = project_types.find_nested(outer_type?, nested_name)?;
        Some(DeclaredName {
            file_id: project_types.get(nested_type)?.file_id,
            kind: DeclaredKind::Type,
            type_id: nested_type,
        })
    }

    /// Finds a type by the name of an alias and the names after it.
    fn find_type_behind_alias(&self, alias_text: &str, rest_text: &str) -> ResolvedType<'paths> {
        let alias_name = self.link_index.name_table.find(alias_text);
        let mut using_aliases = self
            .visible_names
            .name_scopes
            .iter()
            .flat_map(|name_scope| &name_scope.aliases);

        // take the nearest alias of the name
        let using_alias = using_aliases.find(|using_alias| Some(using_alias.name) == alias_name);
        using_alias.map_or_else(ResolvedType::none, |using_alias| {
            self.read_alias(*using_alias, rest_text)
        })
    }

    /// Reads the type that an alias stands for, or the type that the names after the alias reach from it.
    fn read_alias(&self, using_alias: UsingAlias, rest_text: &str) -> ResolvedType<'paths> {
        let aliased_text = self.link_index.name_table.text(using_alias.aliased_name);
        let (mut value_type, file_ids) = if using_alias.alias_file == NO_FACT {
            let named_type = self.find_type_by_full_name(aliased_text);
            (named_type.value_type, named_type.file_ids)
        } else {
            // take the type that the file of the alias resolves it to
            let aliased_type = self.find_aliased_type(using_alias.alias_file, using_alias.name);
            let type_files = aliased_type
                .base_type
                .to_project()
                .map(|type_id| self.list_type_files(type_id));
            (aliased_type, type_files.unwrap_or_default())
        };

        // the names after the alias go on from its type, or from the namespace that it stands for
        let mut resolved_type = ResolvedType::none();
        if rest_text.is_empty() {
            value_type.is_type_name = false;
            resolved_type.value_type = value_type;
            resolved_type.file_ids = file_ids;
        } else if let Some(type_id) = value_type.base_type.to_project() {
            // follow the names after it into the types that it nests
            resolved_type = self.to_declared_type(type_id, rest_text);
        } else if let Some(outside_name) = value_type.base_type.to_outside() {
            resolved_type = self.to_listed_type(outside_name, rest_text);
        } else if self.should_follow_aliases {
            resolved_type = self.find_type_by_full_name(&format!("{aliased_text}.{rest_text}"));
        }

        // a name that goes through the alias of another file is recorded under that file
        if using_alias.alias_file != self.file_id {
            resolved_type.alias_file = using_alias.alias_file;
        }
        resolved_type
    }

    /// Settles a name on a declared type and follows the names after it into the types that it nests.
    fn to_declared_type(&self, declared_type: u32, rest_text: &str) -> ResolvedType<'paths> {
        let name_table = &self.link_index.name_table;
        let mut nested_type = Some(declared_type);

        // go on from each type to the one that it nests
        for rest_name in rest_text.split('.').filter(|rest_name| !rest_name.is_empty()) {
            nested_type = nested_type.and_then(|type_id| {
                let project_types = &self.link_index.project_types;
                project_types.find_nested(type_id, name_table.find(rest_name)?)
            });
        }

        // a name that goes on with no type, such as the member of an enum, still leads to the files of the first type
        ResolvedType {
            value_type: nested_type.map_or(ValueType::NONE, |type_id| ValueType::of(TypeRef::project(type_id))),
            file_ids: self.list_type_files(nested_type.unwrap_or(declared_type)),
            ..ResolvedType::none()
        }
    }

    /// Returns the type outside the repository that a name stands for. A rule lists such a type, or a package ships it.
    fn to_listed_type(&self, listed_type: FactId, rest_text: &str) -> ResolvedType<'paths> {
        let outside_name = self.to_outside_type_name(listed_type, rest_text);
        ResolvedType {
            value_type: ValueType::of(TypeRef::outside(outside_name)),
            ..ResolvedType::none()
        }
    }

    /// Lists the files that declare a type, one for each part up to the limit of one name.
    pub(crate) fn list_type_files(&self, type_id: u32) -> Vec<FileId> {
        let project_types = &self.link_index.project_types;
        let mut type_files: Vec<FileId> = Vec::new();
        for part_id in project_types.list_type_parts(type_id) {
            let Some(project_type) = project_types.get(part_id) else {
                continue;
            };

            // list a file once, because it can hold several parts
            if type_files.len() < MAXIMUM_CANDIDATE_FILES && !type_files.contains(&project_type.file_id) {
                type_files.push(project_type.file_id);
            }
        }
        type_files
    }
}
