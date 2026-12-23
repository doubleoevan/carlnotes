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

    /// Keeps one record for each repeated Python or Rust call with the place of every other use.
    pub fn group_repeated_calls(&mut self) {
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

        // free the room that each growing list holds beyond its entries
        for package_call_site in &mut self.package_call_sites {
            package_call_site.additional_lines.shrink_to_fit();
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::read_result::PackageCallSiteOptions;

    /// Describes a record's api, its line and the offset and the line of every other use.
    type GroupedCall = (String, usize, Vec<(usize, usize)>);

    /// Returns a call of the kettle crate's api on a line.
    fn to_call_site(api: &str, line: usize) -> PackageCallSite {
        PackageCallSite::new(&PackageCallSiteOptions {
            ecosystem: PackageEcosystem::Cargo,
            package_name: "kettle",
            file_path: "src/main.rs",
            symbol_name: "kettle",
            line,
            api,
        })
    }

    /// Returns each record's api, line and other uses after the calls on lines 1 to the count are grouped.
    fn group_calls(call_count: usize) -> Vec<GroupedCall> {
        // call two apis in turn, one call on each line
        let mut call_sites = FileCallSites::default();
        for line in 1..=call_count {
            let api = ["pour", "boil"][(line + 1) % 2];
            call_sites.package_call_sites.push(to_call_site(api, line));
        }

        // group the calls and read each record that is left
        call_sites.group_repeated_calls();
        let to_grouped_call = |call_site: &PackageCallSite| {
            (
                call_site.api.to_string(),
                call_site.line,
                call_site.additional_lines.clone(),
            )
        };
        call_sites.package_call_sites.iter().map(to_grouped_call).collect()
    }

    #[test]
    fn groups_each_repeated_call_under_its_first_use() {
        // each api keeps its first use with the offset and the line of every other use
        let pour_uses = vec![(2, 3), (4, 5), (6, 7), (8, 9)];
        let boil_uses = vec![(3, 4), (5, 6), (7, 8)];
        assert_eq!(
            group_calls(9),
            [("pour".to_owned(), 1, pour_uses), ("boil".to_owned(), 2, boil_uses)]
        );
    }

    #[test]
    fn leaves_a_short_list_of_calls_as_written() {
        let grouped_calls = group_calls(7);
        assert_eq!(grouped_calls.len(), 7);
        assert!(grouped_calls.iter().all(|(_, _, other_uses)| other_uses.is_empty()));
    }
}
