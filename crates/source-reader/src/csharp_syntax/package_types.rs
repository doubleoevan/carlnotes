//! Holds which NuGet packages ship the types that the C# files of a read name.
//!
//! The names come from a generated table of public packages. No name of a type says which package ships it.

use std::collections::{HashMap, HashSet};

use crate::csharp_syntax::full_type_names::MAXIMUM_NAME_PARTS;
use crate::csharp_syntax::package_tables::{PACKAGE_SEPARATOR, RepositoryPackages};
use crate::csharp_syntax::project_names::{PACKAGE_TYPE_NAME, ProjectNames};
use crate::name_table::{FactId, NO_FACT, NameTable};

/// Starts the line of a namespace. The lines after it name the types that the newest release of the package does not
/// have. The lines after any other line of a namespace name the types of the newest release.
const OLDER_TYPES_LINE: &str = "olderTypes";

/// Limits the length of a full name whose outer types a search looks up. .NET refuses a type with a longer name.
const MAXIMUM_FULL_NAME_BYTES: usize = 1_024;

/// Says which version of a package has a type. The newest one comes first.
#[derive(Clone, Copy, Debug, Default, Eq, Ord, PartialEq, PartialOrd)]
pub enum PackageTypeVersion {
    /// The newest release of the package has the type.
    #[default]
    Newest,
    /// Only other versions of the package have the type, which nearly always are older ones.
    Older,
    /// Another package brings the package in, but not in its newest release.
    NeededByOlderVersion,
}

/// Holds a type of a package.
#[derive(Clone, Copy, Debug)]
pub struct PackageType {
    /// Holds the full name.
    pub full_name: FactId,
    /// Says which version of the package has the type.
    pub type_version: PackageTypeVersion,
}

/// Holds the packages of the types whose names the files write.
#[derive(Debug, Default)]
pub struct PackageTypes {
    /// Finds the full name of a type by its namespace and its own name.
    full_names: HashMap<(FactId, FactId), PackageType>,
    /// Finds the packages that ship a type by its full name.
    type_packages: HashMap<FactId, FactId>,
    /// Holds the full name of each type, also of one from a package that no use can count for.
    listed_types: HashSet<FactId>,
}

/// Says what the names of the next lines are.
#[derive(Clone, Copy, Debug, Default)]
struct TableSection<'text> {
    /// Names the package, or nothing for one that no use can count for.
    package_name: Option<&'static str>,
    /// Names the namespace.
    namespace: &'text str,
    /// Says which version of the package has the types.
    type_version: PackageTypeVersion,
}

impl PackageTypes {
    /// Reads the types of the packages that a repository can have. The types of a package that does not count still
    /// have their names.
    pub fn read(
        name_table: &mut NameTable,
        project_names: &mut ProjectNames,
        repository_packages: &RepositoryPackages<'_>,
    ) -> Self {
        let mut package_types = Self::default();
        for listed_package in repository_packages.list_packages() {
            let is_wanted_package = repository_packages.is_wanted_package(listed_package);
            let types_text = listed_package.unpack_types();
            let mut table_section = TableSection {
                package_name: is_wanted_package.then_some(listed_package.name),
                ..TableSection::default()
            };
            for table_line in types_text.lines() {
                // a line with a tab says what the names after it are
                if let Some((line_start, namespace_text)) = table_line.split_once('\t') {
                    table_section.namespace = namespace_text;
                    table_section.type_version = match line_start {
                        _ if listed_package.is_needed_by_older_version => PackageTypeVersion::NeededByOlderVersion,
                        OLDER_TYPES_LINE => PackageTypeVersion::Older,
                        _ => PackageTypeVersion::Newest,
                    };
                } else {
                    // any other line is the name of a type
                    package_types.add_type(name_table, project_names, table_section, table_line);
                }
            }
        }
        package_types
    }

    /// Adds a type that a file writes by its own name or by its full name. The walk writes down the whole name of an
    /// attribute's class too.
    fn add_type(
        &mut self,
        name_table: &mut NameTable,
        project_names: &mut ProjectNames,
        table_section: TableSection<'_>,
        own_text: &str,
    ) {
        let namespace_text = table_section.namespace;
        let full_name_text = to_full_name_text(namespace_text, own_text);
        if name_table.find(own_text).is_none() && name_table.find(&full_name_text).is_none() {
            return;
        }

        // give the type its indexes and add its package
        let namespace_name = to_namespace(name_table, namespace_text);
        let (own_name, full_name) = (name_table.intern(own_text), name_table.intern(&full_name_text));
        project_names.add_package_name(name_table, (namespace_name, own_name), PACKAGE_TYPE_NAME);

        // an older type of one package can be a newer one of another
        let type_version = table_section.type_version;
        let package_type = self
            .full_names
            .entry((namespace_name, own_name))
            .or_insert(PackageType {
                full_name,
                type_version,
            });
        package_type.type_version = package_type.type_version.min(type_version);

        // a type of a package that does not count is listed without the package
        self.listed_types.insert(full_name);
        if let Some(package_name) = table_section.package_name {
            self.add_package(name_table, full_name, package_name);
        }
    }

    /// Adds a package to the ones that ship a type.
    fn add_package(&mut self, name_table: &mut NameTable, full_name: FactId, package_name: &str) {
        let package_list = match self.type_packages.get(&full_name) {
            Some(earlier_packages) => {
                format!(
                    "{}{PACKAGE_SEPARATOR}{package_name}",
                    name_table.text(*earlier_packages)
                )
            }
            None => package_name.to_owned(),
        };
        self.type_packages.insert(full_name, name_table.intern(&package_list));
    }

    /// Finds a type by its namespace and its own name.
    pub fn find_type(&self, namespace_name: FactId, own_name: FactId) -> Option<PackageType> {
        self.full_names.get(&(namespace_name, own_name)).copied()
    }

    /// Says whether a package ships a type.
    pub fn has_package_type(&self, full_name: FactId) -> bool {
        self.listed_types.contains(&full_name)
    }

    /// Finds the packages that ship a type. Several packages are one name with a space between them.
    pub fn find_type_packages(&self, full_name: FactId) -> Option<FactId> {
        self.type_packages.get(&full_name).copied()
    }

    /// Finds the packages that ship a type or the type around it. A nested type comes with the type around it, and the
    /// table lists only the outer one.
    pub fn find_outer_packages(&self, name_table: &NameTable, full_name: FactId) -> Option<FactId> {
        let full_name_text = name_table.text(full_name);
        if full_name_text.len() > MAXIMUM_FULL_NAME_BYTES {
            return None;
        }

        // start with the type itself and go on with each type around it
        let name_dots = full_name_text.rmatch_indices('.').take(MAXIMUM_NAME_PARTS);
        let outer_names = name_dots.filter_map(|(name_end, _)| name_table.find(full_name_text.get(..name_end)?));
        std::iter::once(full_name)
            .chain(outer_names)
            .find_map(|outer_name| self.find_type_packages(outer_name))
    }
}

/// Joins a namespace and the name of a type in it.
pub(super) fn to_full_name_text(namespace_text: &str, own_text: &str) -> String {
    if namespace_text.is_empty() {
        own_text.to_owned()
    } else {
        [namespace_text, ".", own_text].concat()
    }
}

/// Returns the index of a namespace. The one outside every namespace has none.
pub(super) fn to_namespace(name_table: &mut NameTable, namespace_text: &str) -> FactId {
    if namespace_text.is_empty() {
        NO_FACT
    } else {
        name_table.intern(namespace_text)
    }
}
