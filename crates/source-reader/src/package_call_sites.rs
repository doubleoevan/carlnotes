//! Lists each use of an imported package.

pub mod go_call_sites;
pub mod imported_calls;
pub mod node_fetch;
pub mod script_call_sites;
pub mod unread_packages;

use std::collections::BTreeSet;

use crate::read_result::{IncompletePackage, PackageCallSite, PackageEcosystem};
use crate::repository_map::file_imports::MAXIMUM_CALLS;

/// Holds what a file's calls say about its packages.
#[derive(Debug, Default)]
pub struct FileCallSites {
    /// Lists each call to a package.
    pub package_call_sites: Vec<PackageCallSite>,
    /// Lists packages whose calls cannot all be listed.
    pub incomplete_packages: BTreeSet<IncompletePackage>,
}

impl FileCallSites {
    /// Keeps a file's first calls up to a map entry's limit and records each package of a later call as incomplete.
    pub fn limit_calls(&mut self, file_path: &str) {
        if self.package_call_sites.len() <= MAXIMUM_CALLS {
            return;
        }
        for package_call_site in self.package_call_sites.split_off(MAXIMUM_CALLS) {
            self.add_incomplete_package(package_call_site.ecosystem, &package_call_site.package_name, file_path);
        }
    }

    /// Keep repeated Python call locations in the wire budget without discarding uses.
    pub fn group_python_calls(&mut self) {
        if self.package_call_sites.len() < 8 {
            return;
        }
        let mut groups = std::collections::HashMap::<_, usize>::new();
        for (offset, site) in std::mem::take(&mut self.package_call_sites).into_iter().enumerate() {
            // Group only when the binding, member and ambiguity of the line are identical.
            let key = (
                site.package_name.clone(),
                site.symbol_name.clone(),
                site.api.clone(),
                site.calls_on_line,
            );
            if let Some(index) = groups.get(&key) {
                self.package_call_sites[*index]
                    .additional_lines
                    .push((offset, site.line));
            } else {
                // Keep the first occurrence as the shared record.
                groups.insert(key, self.package_call_sites.len());
                self.package_call_sites.push(site);
            }
        }
    }

    /// Records a package whose calls in a file cannot all be listed.
    pub fn add_incomplete_package(&mut self, ecosystem: PackageEcosystem, package_name: &str, file_path: &str) {
        self.incomplete_packages.insert(IncompletePackage {
            ecosystem,
            package_name: package_name.to_owned(),
            file_path: file_path.to_owned(),
        });
    }
}
