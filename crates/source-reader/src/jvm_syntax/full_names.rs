//! Follows the full name that a Java or Kotlin import writes to what the name leads to.

use crate::typed_languages::declared_names::MAXIMUM_CANDIDATE_FILES;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::NO_FACT;
use crate::typed_languages::file_scope::{FileScope, NameResolution, ResolutionKind, WantedDeclaration};

/// Limits the parts of a full name. A longer name leads nowhere.
const MAXIMUM_NAME_PARTS: usize = 64;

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
        for name_index in (0..name_parts.len()).rev() {
            let Some(own_name) = name_parts.get(name_index).copied() else {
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
                let rest_parts = name_parts.get(name_index + 1..).unwrap_or_default();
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
    pub fn resolve_import(&mut self, import_index: usize) -> &NameResolution<'paths> {
        // resolve the import's full name once
        let is_resolved = self.import_resolutions.get(import_index).is_some_and(Option::is_some);
        if !is_resolved {
            let import_fact = self.file_facts.imports.get(import_index);
            let import_name = import_fact.map_or(NO_FACT, |import_fact| import_fact.name);
            let name_resolution = self.resolve_full_name(self.link_index.name_table.text(import_name));

            // keep the resolution for the next lookup
            if let Some(import_resolution) = self.import_resolutions.get_mut(import_index) {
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
            .get(import_index)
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

    /// Lists the selected files outside the read that are named after a type. A read that holds every selected file
    /// lists none.
    pub(crate) fn list_outside_paths(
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
