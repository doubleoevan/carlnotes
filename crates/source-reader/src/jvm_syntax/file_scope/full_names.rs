//! Follows a full name, such as the name that an import writes, to what the name leads to.

use crate::import_resolver::jvm_builds::FileSite;
use crate::jvm_syntax::declared_names::{DeclaredName, FileId};
use crate::jvm_syntax::fact_builder::starts_with_uppercase;
use crate::jvm_syntax::facts::{FactId, NO_FACT};
use crate::jvm_syntax::file_scope::{FileScope, NameResolution, ResolutionKind, WantedDeclaration};
use crate::jvm_syntax::selected_files::MAXIMUM_CANDIDATE_FILES;

/// Limits the parts of a full name. A longer name leads nowhere.
const MAXIMUM_NAME_PARTS: usize = 64;

/// Limits the declarations of one full name that a lookup compares.
const MAXIMUM_DECLARATIONS: usize = 256;

impl<'paths> FileScope<'_, 'paths> {
    /// Finds where a full name leads. It leads to a declaration or a file of the selection, to a missing type of a
    /// selected package, to the platform or to a package outside the selection.
    pub fn resolve_full_name(&self, full_name: &str) -> NameResolution<'paths> {
        let name_table = &self.link_index.name_table;
        let name_parts: Vec<&str> = full_name.split('.').take(MAXIMUM_NAME_PARTS + 1).collect();
        if name_parts.len() > MAXIMUM_NAME_PARTS {
            return NameResolution::default();
        }
        let mut package_end = full_name.len();

        // try the longest package first. a nested type and a member follow their type's name
        for name_place in (0..name_parts.len()).rev() {
            let Some(own_name) = name_parts.get(name_place).copied() else {
                continue;
            };

            // look the name up in the package that ends before it
            package_end = package_end.saturating_sub(own_name.len() + 1);
            let package_text = full_name.get(..package_end).unwrap_or_default();
            let package_name = if package_text.is_empty() {
                Some(NO_FACT)
            } else {
                name_table.find(package_text)
            };
            let mut name_resolution = self.find_in_package(
                (package_name, package_text),
                (name_table.find(own_name), own_name),
                WantedDeclaration::Any,
            );
            if name_resolution.kind != ResolutionKind::Unknown {
                // keep the names after the declared name
                let rest_parts = name_parts.get(name_place + 1..).unwrap_or_default();
                let to_rest_name = |rest_part: &&str| name_table.find(rest_part).unwrap_or(NO_FACT);
                name_resolution.rest_names = rest_parts.iter().map(to_rest_name).collect();
                return name_resolution;
            }
        }

        // nothing selected declares the name
        let resolution_kind = if self.is_selected_package(to_package_text(full_name)) {
            ResolutionKind::Missing
        } else if self.link_index.linked_rules.is_platform_name(full_name) {
            ResolutionKind::Platform
        } else {
            ResolutionKind::Outside
        };
        NameResolution {
            kind: resolution_kind,
            outside_name: name_table.find(full_name).unwrap_or(NO_FACT),
            ..NameResolution::default()
        }
    }

    /// Finds where an explicit import leads.
    pub fn resolve_import(&mut self, import_place: usize) -> &NameResolution<'paths> {
        // resolve the import's full name once
        let is_resolved = self.import_resolutions.get(import_place).is_some_and(Option::is_some);
        if !is_resolved {
            let jvm_import = self.file_facts.imports.get(import_place);
            let import_name = jvm_import.map_or(NO_FACT, |jvm_import| jvm_import.name);
            let name_resolution = self.resolve_full_name(self.link_index.name_table.text(import_name));

            // keep the resolution for the next lookup
            if let Some(import_resolution) = self.import_resolutions.get_mut(import_place) {
                *import_resolution = Some(name_resolution);
            }
        }

        // return the kept resolution. an import that the file does not hold leads nowhere
        static UNKNOWN_RESOLUTION: NameResolution<'static> = NameResolution {
            kind: ResolutionKind::Unknown,
            name: NO_FACT,
            declared_names: Vec::new(),
            rest_names: Vec::new(),
            outside_paths: Vec::new(),
            outside_name: NO_FACT,
        };
        self.import_resolutions
            .get(import_place)
            .and_then(Option::as_ref)
            .unwrap_or(&UNKNOWN_RESOLUTION)
    }

    /// Says whether a selected file declares a package or sits in the package's folder.
    pub fn is_selected_package(&self, package_text: &str) -> bool {
        let link_index = self.link_index;
        if package_text.is_empty() {
            return false;
        }

        // look for a file that declares the package, then for a file in the package's folder
        let package_name = link_index.name_table.find(package_text);
        package_name.is_some_and(|package_name| link_index.declared_names.has_package(package_name))
            || link_index
                .selected_files
                .list_package_folders(package_text)
                .next()
                .is_some()
    }

    /// Lists the declarations of a name at the top level of a package, with the selected files outside the read that
    /// are named after it. The build chooses among several files.
    pub(super) fn find_in_package(
        &self,
        (package_name, package_text): (Option<FactId>, &str),
        (own_name, own_text): (Option<FactId>, &str),
        wanted_declaration: WantedDeclaration,
    ) -> NameResolution<'paths> {
        // find the name's declarations in the read's files and the files outside the read that are named after it
        let link_index = self.link_index;
        let every_declared: &[DeclaredName] = match (package_name, own_name) {
            (Some(package_name), Some(own_name)) => link_index.declared_names.find(package_name, own_name),
            _ => &[],
        };
        let mut outside_paths = self.list_outside_paths(package_text, own_text, wanted_declaration);

        // take the declarations of the file's own workspace first. the build chooses them before any other file
        let mut declared_names = if outside_paths.is_empty() {
            self.list_own_declared(every_declared, wanted_declaration)
        } else {
            Vec::new()
        };

        // let the build choose among every file that declares the name otherwise
        if declared_names.is_empty() {
            declared_names.extend(
                every_declared
                    .iter()
                    .filter(|declared_name| wanted_declaration.takes(declared_name.kind))
                    .take(MAXIMUM_DECLARATIONS),
            );
            self.keep_chosen(&mut declared_names, &mut outside_paths);
        }

        // say what the lookup found
        let resolution_kind = if !declared_names.is_empty() {
            ResolutionKind::Declared
        } else if outside_paths.is_empty() {
            ResolutionKind::Unknown
        } else {
            ResolutionKind::OutsideRead
        };
        NameResolution {
            kind: resolution_kind,
            name: own_name.unwrap_or(NO_FACT),
            declared_names,
            rest_names: Vec::new(),
            outside_paths,
            outside_name: NO_FACT,
        }
    }

    /// Lists the selected files outside the read that are named after a type. A read that holds every selected file
    /// lists none.
    fn list_outside_paths(
        &self,
        package_text: &str,
        own_text: &str,
        wanted_declaration: WantedDeclaration,
    ) -> Vec<&'paths str> {
        let link_index = self.link_index;
        if !matches!(wanted_declaration, WantedDeclaration::Types | WantedDeclaration::Any)
            || link_index.is_whole_read()
            || package_text.is_empty()
        {
            return Vec::new();
        }

        // find the files by the path that the package and the type's name give
        link_index
            .selected_files
            .list_named_files(package_text, own_text)
            .filter(|path| link_index.find_file(path).is_none())
            .take(MAXIMUM_CANDIDATE_FILES + 1)
            .collect()
    }

    /// Lists the wanted declarations of a name in the file's own workspace that the build chooses before any other
    /// file. Those of the file's own source set win over those outside the test source sets. Lists nothing if the
    /// workspace has none. The declarations are in the order of their files.
    fn list_own_declared(
        &self,
        every_declared: &[DeclaredName],
        wanted_declaration: WantedDeclaration,
    ) -> Vec<DeclaredName> {
        let link_index = self.link_index;
        let own_site = link_index.file_site(self.file_id);
        let Some((first_file, last_file)) = link_index.list_workspace_files(own_site.workspace_id) else {
            return Vec::new();
        };

        // skip the declarations before the workspace's first file
        let first_place = every_declared.partition_point(|declared_name| declared_name.file_id < first_file);
        let later_declared = every_declared.get(first_place..).unwrap_or_default();

        // read the workspace's declarations up to its last file
        let own_declared = later_declared
            .iter()
            .take_while(|declared_name| declared_name.file_id <= last_file)
            .take(MAXIMUM_DECLARATIONS)
            .filter(|declared_name| wanted_declaration.takes(declared_name.kind))
            .filter(|declared_name| link_index.file_site(declared_name.file_id).workspace_id == own_site.workspace_id);

        // prefer the declarations of the file's own source set
        let own_set_declared: Vec<DeclaredName> = own_declared
            .clone()
            .filter(|declared_name| link_index.file_site(declared_name.file_id).source_set == own_site.source_set)
            .copied()
            .collect();
        if !own_set_declared.is_empty() {
            return own_set_declared;
        }

        // take the declarations outside the test source sets otherwise
        own_declared
            .filter(|declared_name| !link_index.file_site(declared_name.file_id).is_test)
            .copied()
            .collect()
    }

    /// Keeps the declarations and the files outside the read that the build chooses among the files that declare a
    /// name. The declarations are in the order of their files.
    fn keep_chosen(&self, declared_names: &mut Vec<DeclaredName>, outside_paths: &mut Vec<&'paths str>) {
        // list the files that declare the name
        let link_index = self.link_index;
        let mut candidate_files: Vec<FileId> = declared_names
            .iter()
            .map(|declared_name| declared_name.file_id)
            .collect();
        candidate_files.dedup();

        // list the site of each of these files, then of each file outside the read
        let mut candidate_sites: Vec<FileSite> = candidate_files
            .iter()
            .map(|file_id| link_index.file_site(*file_id))
            .collect();
        candidate_sites.extend(outside_paths.iter().map(|path| link_index.site_of_path(path)));
        if candidate_sites.is_empty() {
            return;
        }

        // keep what the build chose. the chosen places rise and so do the files
        let chosen_places = link_index
            .jvm_builds
            .choose_places(link_index.file_site(self.file_id), &candidate_sites);
        let chosen_files: Vec<FileId> = chosen_places
            .iter()
            .filter_map(|candidate_place| candidate_files.get(*candidate_place).copied())
            .collect();
        declared_names.retain(|declared_name| chosen_files.binary_search(&declared_name.file_id).is_ok());

        // keep the chosen files outside the read. their places follow the places of the read's files
        let mut outside_place = candidate_files.len();
        outside_paths.retain(|_| {
            outside_place += 1;
            chosen_places.binary_search(&(outside_place - 1)).is_ok()
        });
    }
}

/// Returns the package of a full name. A package ends before the first capitalized name, and a name with no
/// capitalized name ends in a function or a property.
pub fn to_package_text(full_name: &str) -> &str {
    let mut package_end = 0;
    let mut name_start = 0;
    for name_part in full_name.split('.') {
        // stop at the first capitalized name and at the last name
        let is_last_name = name_start + name_part.len() >= full_name.len();
        if starts_with_uppercase(name_part) || is_last_name {
            break;
        }

        // end the package after the name
        package_end = name_start + name_part.len();
        name_start = package_end + 1;
    }
    full_name.get(..package_end).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ends_a_package_before_the_first_capitalized_name() {
        assert_eq!(to_package_text("com.acme.orders.Order"), "com.acme.orders");
        assert_eq!(to_package_text("com.acme.orders.Order.Status"), "com.acme.orders");
        assert_eq!(to_package_text("com.acme.orders.total"), "com.acme.orders");
        assert_eq!(to_package_text("Order"), "");
        assert_eq!(to_package_text("total"), "");
    }
}
