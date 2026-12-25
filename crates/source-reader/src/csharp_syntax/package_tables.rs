//! Opens the tables of the public NuGet packages that a repository can have: the types that each package ships, and
//! what the members of these types yield.
//!
//! One file holds the tables of every listed package. Each package is packed by itself, so a read opens only the
//! packages that the build files of its repository declare and the ones that these bring in.

use std::collections::{HashMap, HashSet, VecDeque};

use miniz_oxide::inflate;

/// Holds the file. `bun run nuget:package-tables` writes it, and with `--show` and a name it prints what the file says
/// about a package.
///
/// It starts with a line for each package: its kind, its name, the packages that its newest release brings in, the ones
/// that only other versions bring in, and the lengths of its two packed texts. An empty line ends the list, and the
/// packed texts follow in the same order.
static PACKAGE_TABLES: &[u8] = include_bytes!("../../data/nuget-package-tables.bin");

/// Stands between the list of the packages and their packed texts.
const PACKAGE_LIST_END: &[u8] = b"\n\n";

/// Starts the line of a package whose types come with .NET or ASP.NET Core, so a project needs no reference for them.
const FRAMEWORK_PACKAGE_LINE: &str = "frameworkPackage";

/// Stands between the names of two packages. No name of a package holds a space.
pub(super) const PACKAGE_SEPARATOR: char = ' ';

/// Holds what the file says about a package.
#[derive(Clone, Copy, Debug)]
pub(super) struct ListedPackage {
    /// Names the package, in lower case.
    pub(super) name: &'static str,
    /// Marks a package whose types come with .NET or ASP.NET Core.
    is_framework_package: bool,
    /// Names the packages that its newest release brings in.
    needed_package_names: &'static str,
    /// Names the packages that only other versions bring in.
    package_names_needed_by_older_versions: &'static str,
    /// Marks a package that another one brings in, but not in its newest release.
    pub(super) is_needed_by_older_version: bool,
    /// Holds the packed names of its types.
    packed_types: &'static [u8],
    /// Holds the packed lines of their members.
    packed_members: &'static [u8],
}

/// Holds the packages that a repository can have by its build files. No other package can have a use.
#[derive(Debug, Default)]
pub struct RepositoryPackages<'read> {
    /// Holds the names of the packages that a build file declares, in lower case.
    declared_packages: Option<&'read HashSet<String>>,
    /// Lists these packages, the ones that they bring in and those of every .NET project, in the order in which their
    /// types count. A type can stand in two packages, because it moved to the other one.
    listed_packages: Vec<ListedPackage>,
}

impl ListedPackage {
    /// Unpacks the names of its types.
    pub(super) fn unpack_types(&self) -> String {
        unpack_text(self.packed_types)
    }

    /// Unpacks the lines of their members.
    pub(super) fn unpack_members(&self) -> String {
        unpack_text(self.packed_members)
    }
}

impl<'read> RepositoryPackages<'read> {
    /// Lists the packages by the names that the build files declare. A package that the repository builds itself is
    /// left out, because NuGet takes a project before the package of the same name.
    pub fn new(declared_packages: &'read HashSet<String>, built_packages: &HashSet<String>) -> Self {
        let every_package = list_every_package();
        let packages_by_name = every_package
            .iter()
            .map(|listed_package| (listed_package.name, listed_package))
            .collect();
        let mut package_opener = PackageOpener {
            packages_by_name,
            opened_names: HashSet::new(),
            listed_packages: Vec::new(),
        };

        // the declared packages count first. .NET holds the rest of its own packages by itself, so these bring no other
        // package in
        let is_declared = |listed_package: &&ListedPackage| declared_packages.contains(listed_package.name);
        let is_of_framework = |listed_package: &&ListedPackage| listed_package.is_framework_package;
        package_opener.open_packages(every_package.iter().filter(is_declared).collect(), |_| true);
        package_opener.open_packages(
            every_package.iter().filter(is_of_framework).collect(),
            |needed_package| needed_package.is_framework_package,
        );
        let mut listed_packages = package_opener.listed_packages;
        listed_packages.retain(|listed_package| !built_packages.contains(listed_package.name));
        Self {
            declared_packages: Some(declared_packages),
            listed_packages,
        }
    }

    /// Lists the packages, each one after the ones that it brings in.
    pub(super) fn list_packages(&self) -> &[ListedPackage] {
        &self.listed_packages
    }

    /// Says whether a use of a package's names is a use of the package. A package that every project has counts only if
    /// a build file names it, because no other project can change its version.
    pub(super) fn is_wanted_package(&self, listed_package: &ListedPackage) -> bool {
        let mut declared_packages = self.declared_packages.into_iter();
        !listed_package.is_framework_package
            || declared_packages.any(|declared_packages| declared_packages.contains(listed_package.name))
    }
}

/// Lists packages with the ones that they bring in.
struct PackageOpener<'list> {
    /// Finds a package by its name.
    packages_by_name: HashMap<&'static str, &'list ListedPackage>,
    /// Holds the names of the packages that are open.
    opened_names: HashSet<&'static str>,
    /// Lists the packages in the order in which their types count.
    listed_packages: Vec<ListedPackage>,
}

impl<'list> PackageOpener<'list> {
    /// Opens packages and the wanted packages that they bring in. A needed package comes first, because a type that
    /// both packages have moved to the needed one. A package that only other versions bring in comes last, because its
    /// types moved away.
    fn open_packages(
        &mut self,
        first_packages: Vec<&'list ListedPackage>,
        is_wanted_package: impl Fn(&ListedPackage) -> bool,
    ) {
        let first_packages = first_packages.into_iter().map(|first_package| (first_package, false));
        let mut later_packages: VecDeque<_> = first_packages.collect();
        while let Some((later_package, is_needed_by_older_version)) = later_packages.pop_front() {
            let mut waiting_packages = vec![(later_package, false)];
            while let Some((listed_package, is_opened)) = waiting_packages.pop() {
                if is_opened {
                    self.listed_packages.push(ListedPackage {
                        is_needed_by_older_version,
                        ..*listed_package
                    });
                } else if self.opened_names.insert(listed_package.name) {
                    // list the package once the ones that it brings in are listed
                    waiting_packages.push((listed_package, true));
                    let needed_packages = self.find_packages(listed_package.needed_package_names, &is_wanted_package);
                    waiting_packages.extend(needed_packages.map(|needed_package| (needed_package, false)));

                    // the packages that an older version brings in wait until every other package is open
                    let packages_needed_by_older_versions = self.find_packages(
                        listed_package.package_names_needed_by_older_versions,
                        &is_wanted_package,
                    );
                    later_packages.extend(
                        packages_needed_by_older_versions.map(|older_version_package| (older_version_package, true)),
                    );
                }
            }
        }
    }

    /// Finds the wanted packages among some names.
    fn find_packages(
        &self,
        package_names: &'static str,
        is_wanted_package: impl Fn(&ListedPackage) -> bool,
    ) -> impl Iterator<Item = &'list ListedPackage> {
        package_names
            .split(PACKAGE_SEPARATOR)
            .filter_map(|package_name| self.packages_by_name.get(package_name).copied())
            .filter(move |listed_package| is_wanted_package(listed_package))
    }
}

/// Reads the list at the start of the file.
fn list_every_package() -> Vec<ListedPackage> {
    let mut list_end_offsets = PACKAGE_TABLES.windows(PACKAGE_LIST_END.len());
    let list_length = list_end_offsets
        .position(|byte_window| byte_window == PACKAGE_LIST_END)
        .unwrap_or_default();
    let (list_bytes, mut packed_texts) = PACKAGE_TABLES.split_at(list_length);
    packed_texts = packed_texts.get(PACKAGE_LIST_END.len()..).unwrap_or_default();

    // take the packed texts one after the other by their lengths
    let mut take_text = |length_text: Option<&str>| {
        let text_length = length_text.and_then(|length_text| length_text.parse().ok())?;
        let (packed_text, later_texts) = packed_texts.split_at_checked(text_length)?;
        packed_texts = later_texts;
        Some(packed_text)
    };

    // read the line of each package and take its two texts
    let package_lines = str::from_utf8(list_bytes).unwrap_or_default().lines();
    let listed_packages = package_lines.filter_map(|package_line| {
        let mut line_parts = package_line.split('\t');
        Some(ListedPackage {
            is_framework_package: line_parts.next()? == FRAMEWORK_PACKAGE_LINE,
            name: line_parts.next()?,
            needed_package_names: line_parts.next()?,
            package_names_needed_by_older_versions: line_parts.next()?,
            is_needed_by_older_version: false,
            packed_types: take_text(line_parts.next())?,
            packed_members: take_text(line_parts.next())?,
        })
    });
    listed_packages.collect()
}

/// Unpacks a text. The tests unpack every text of the file, so a broken one never ships.
fn unpack_text(packed_text: &[u8]) -> String {
    let unpacked_bytes = inflate::decompress_to_vec(packed_text).unwrap_or_default();
    String::from_utf8(unpacked_bytes).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the packages that can have a use if the build files declare some packages.
    fn list_wanted_names(declared_names: &[&str]) -> Vec<&'static str> {
        let declared_packages = declared_names
            .iter()
            .map(|package_name| (*package_name).to_owned())
            .collect();
        let repository_packages = RepositoryPackages::new(&declared_packages, &HashSet::new());

        // leave out the packages that no use can count for
        let listed_packages = repository_packages.list_packages().iter();
        listed_packages
            .filter(|listed_package| repository_packages.is_wanted_package(listed_package))
            .map(|listed_package| listed_package.name)
            .collect()
    }

    #[test]
    fn unpacks_every_text() {
        let every_package = list_every_package();
        assert!(every_package.len() > 2_500, "{} packages", every_package.len());
        for listed_package in &every_package {
            // the first line of each text says what it is, and a tab follows
            for (packed_text, first_words) in [
                (listed_package.packed_types, &["types", "olderTypes"][..]),
                (listed_package.packed_members, &["namespace"][..]),
            ] {
                let unpacked_text = String::from_utf8(inflate::decompress_to_vec(packed_text).unwrap()).unwrap();
                let first_word = unpacked_text.split('\t').next().unwrap();
                let has_known_start = packed_text.len() == 2 || first_words.contains(&first_word);
                assert!(has_known_start, "{} starts with {first_word}", listed_package.name);
            }
        }
    }

    #[test]
    fn lists_the_declared_packages_and_the_ones_that_they_bring_in() {
        assert!(list_wanted_names(&[]).is_empty());
        assert!(list_wanted_names(&["acme.private.billing"]).is_empty());

        // every project has the packages of .NET, so one of them is wanted only if a build file names it
        assert!(!list_wanted_names(&["fluentvalidation"]).contains(&"system.text.json"));
        assert!(list_wanted_names(&["system.text.json"]).contains(&"system.text.json"));

        // a package stands after the ones that it brings in
        let wanted_names = list_wanted_names(&["dapper.contrib"]);
        let find_index = |package_name| wanted_names.iter().position(|wanted_name| *wanted_name == package_name);
        assert!(find_index("dapper").unwrap() < find_index("dapper.contrib").unwrap());
    }

    #[test]
    fn lists_a_package_that_only_older_versions_bring_in_last() {
        let wanted_names = list_wanted_names(&["nettopologysuite"]);
        let find_index = |package_name| wanted_names.iter().position(|wanted_name| *wanted_name == package_name);
        assert!(find_index("nettopologysuite").unwrap() < find_index("nettopologysuite.core").unwrap());
    }
}
