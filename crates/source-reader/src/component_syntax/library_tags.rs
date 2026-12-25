//! Match unbound tags to the libraries that the containing project installs.
use crate::import_resolver::{ImportResolution, ImportResolver};
use crate::read_result::{PackageCallSite, PackageCallSiteOptions, PackageEcosystem};
use serde::Deserialize;
use std::{collections::HashMap, sync::LazyLock};

/// Read the two maps once from the published component lists.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    /// Dependencies that another package registers.
    brings_in: HashMap<String, Vec<String>>,
    /// Components that a package declares.
    tags: HashMap<String, Vec<String>>,
}

/// Index package names and their original exported spelling by tag.
type PackageTags = HashMap<String, Vec<(&'static str, &'static str)>>;
/// Load only for applications with unowned tags.
static CATALOG: LazyLock<Catalog> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../rules/component-library-tags.json")).unwrap_or_default());
/// Include all owners so a collision stays unresolved.
static PACKAGES: LazyLock<PackageTags> = LazyLock::new(|| {
    let mut packages = PackageTags::new();
    for (package, names) in &CATALOG.tags {
        for name in names {
            // Retain all candidate owners for ambiguity checks.
            packages.entry(tag_key(name)).or_default().push((package, name));
        }
    }
    packages
});

/// Match kebab case and Pascal case alike.
fn tag_key(name: &str) -> String {
    name.replace('-', "").to_ascii_lowercase()
}

/// Use only one owner at the nearest level. Never follow a second transitive dependency.
pub fn find_library_tag(resolver: &ImportResolver, path: &str, name: &str, line: usize) -> Option<PackageCallSite> {
    let owners = PACKAGES.get(&tag_key(name))?;
    let is_declared_package = |package: &str| matches!(resolver.resolve(path, package), ImportResolution::Package);
    for is_direct_dependency in [true, false] {
        let mut owner = None;
        for &(package, api) in owners {
            // Prefer a declared dependency over a transitive dependency.
            let has_declared_owner = if is_direct_dependency {
                is_declared_package(package)
            } else {
                CATALOG.brings_in.iter().any(|(parent, children)| {
                    children.iter().any(|child| child == package) && is_declared_package(parent)
                })
            };
            // Skip packages outside the declaring workspace.
            if !has_declared_owner {
                continue;
            }
            if owner.is_some_and(|(earlier, _)| earlier != package) {
                return None;
            }
            owner = Some((package, api));
        }

        // Keep the public name at the original line.
        if let Some((package, api)) = owner {
            return Some(package_site(path, package, api, name, line));
        }
    }
    None
}

/// Preserve both the exported and local name at the package use.
pub fn package_site(path: &str, package: &str, api: &str, name: &str, line: usize) -> PackageCallSite {
    PackageCallSite::new(&PackageCallSiteOptions {
        ecosystem: PackageEcosystem::Npm,
        package_name: package,
        file_path: path,
        symbol_name: name,
        line,
        api,
    })
}

#[cfg(test)]
mod tests {
    use super::{CATALOG, PACKAGES};
    #[test]
    fn checks_the_published_names_and_their_owners() {
        assert_eq!(CATALOG.tags.len(), 274);
        assert_eq!(CATALOG.tags.values().map(Vec::len).sum::<usize>(), 9618);
        assert!(PACKAGES["elbutton"].contains(&("element-plus", "ElButton")));
        assert!(CATALOG.brings_in["nuxt"].iter().any(|package| package == "vue-router"));
    }
}
