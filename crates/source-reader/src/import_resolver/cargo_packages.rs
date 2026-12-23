//! Indexes the Cargo packages of the selection: their roots, their library names and their dependencies.
//! Reads manifests as data. Runs no build script and asks no registry.

// read one manifest's own tables, then give each member what its workspace root sets
mod cargo_manifest;
mod workspace_inheritance;

#[cfg(test)]
mod tests;

use std::collections::{BTreeSet, HashMap};

use crate::import_resolver::selected_paths::SelectedPaths;
use crate::repository_path::{join_path, strip_folder, to_file_name, to_folder, to_folder_chain};
use cargo_manifest::read_manifest;

/// Lists the folders that hold one crate root for each file.
const TARGET_FOLDERS: [&str; 3] = ["tests", "benches", "examples"];

/// Says where a Cargo dependency comes from.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CargoSource {
    /// Marks a crate from crates.io.
    CratesIo,
    /// Marks a crate in a folder.
    Path,
    /// Marks a crate in a git repository.
    Git,
    /// Marks a crate from a registry that the manifest names.
    Registry,
    /// Marks a workspace dependency that the workspace root does not declare.
    Unresolved,
}

/// Holds one dependency declaration with everything that the workspace root adds to it.
/// The result lists the declaration as it is, without the folder of a path dependency.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CargoDependency {
    /// Holds the key in the manifest's table.
    pub dependency_key: String,
    /// Holds the crate's name in its registry.
    pub package_name: String,
    /// Holds the name that code uses for the crate.
    pub code_name: String,
    /// Says where the crate comes from.
    pub source: CargoSource,
    /// Holds the version requirement.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requirement: Option<String>,
    /// Names the table that declares the dependency.
    pub group: &'static str,
    /// Holds the declaration's line in the package's own manifest.
    pub line: usize,
    /// Holds the declaration's line in the workspace root's manifest for an inherited dependency.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_line: Option<usize>,
    /// Marks a dependency that a feature turns on.
    pub is_optional: bool,
    /// Marks a dependency that the declaration or a features table names features of.
    pub has_features: bool,
    /// Holds the repository folder of a path dependency.
    #[serde(skip)]
    pub path_folder: Option<String>,
}

/// Holds what one `Cargo.toml` says about its package.
#[derive(Debug, Default)]
pub struct CargoPackage {
    /// Holds the manifest's path.
    pub manifest_path: String,
    /// Marks a manifest that parsed. A manifest that does not parse declares nothing.
    pub is_parsed: bool,
    /// Holds the package's folder.
    pub folder: String,
    /// Holds the package's name. A virtual workspace root names no package.
    pub name: Option<String>,
    /// Marks a package of the 2015 edition, where a `use` path starts at the crate root.
    pub is_2015_edition: bool,
    /// Holds the name that code uses for the package's library.
    pub library_name: String,
    /// Holds the selected file that the library starts from.
    pub library_root: Option<String>,
    /// Lists the selected files that the package's targets start from, in path order.
    pub root_paths: Vec<String>,
    /// Counts the selected Rust files that the package owns.
    pub source_file_count: usize,
    /// Holds the manifest of the workspace root that the package belongs to.
    pub workspace_path: Option<String>,
    /// Holds the earliest Rust version that the package promises to build on.
    pub rust_version: Option<String>,
    /// Marks a package that a registry can receive.
    pub is_publishable: bool,
    /// Lists the crates that a patch or replace table takes from another source.
    pub patched_package_names: Vec<String>,
    /// Lists the dependency declarations in line order.
    pub dependencies: Vec<CargoDependency>,
    /// Says what each declared crate name stands for in the package's code.
    pub crates_by_code_name: HashMap<String, CrateResolution>,
    /// Holds what the package's own tables say before the workspace root is read.
    declared_package: DeclaredPackage,
}

impl CargoPackage {
    /// Checks whether one of the package's targets starts from a file.
    pub fn is_root(&self, file_path: &str) -> bool {
        self.root_paths
            .binary_search_by(|root_path| root_path.as_str().cmp(file_path))
            .is_ok()
    }
}

/// Holds the parts of a manifest that another manifest can change.
#[derive(Debug, Default)]
struct DeclaredPackage {
    /// Holds the folder that `package.workspace` names.
    workspace_folder: Option<String>,
    /// Marks a manifest with a workspace table.
    is_workspace_root: bool,
    /// Marks an edition that the workspace root sets.
    is_edition_inherited: bool,
    /// Marks a Rust version that the workspace root sets.
    is_rust_version_inherited: bool,
    /// Marks a publish setting that the workspace root sets.
    is_publish_inherited: bool,
    /// Holds the edition that the workspace table sets for its members.
    workspace_edition: Option<String>,
    /// Holds the Rust version that the workspace table sets for its members.
    workspace_rust_version: Option<String>,
    /// Holds whether the workspace table lets a registry receive its members.
    is_member_publishable: Option<bool>,
    /// Holds the dependencies that the workspace table declares, by key.
    workspace_dependencies: HashMap<String, DeclaredDependency>,
    /// Holds the library file that the manifest names.
    library_path: Option<String>,
    /// Lists the root files that the target tables name.
    target_paths: Vec<String>,
    /// Lists the dependency declarations before the workspace root resolves them.
    dependencies: Vec<DeclaredDependency>,
    /// Lists the dependencies that the features table names.
    feature_dependencies: BTreeSet<String>,
}

/// Holds one dependency as its own table writes it.
#[derive(Clone, Debug, Default)]
struct DeclaredDependency {
    /// Holds the key.
    dependency_key: String,
    /// Names the table.
    group: &'static str,
    /// Holds the line of the key.
    line: usize,
    /// Marks `workspace = true`.
    is_inherited: bool,
    /// Holds the `package` field.
    package_name: Option<String>,
    /// Holds the `version` field or a bare requirement.
    requirement: Option<String>,
    /// Holds the `path` field.
    path: Option<String>,
    /// Marks a `git` field.
    has_git: bool,
    /// Marks a `registry` or `registry-index` field.
    has_registry: bool,
    /// Marks `optional = true`.
    is_optional: bool,
    /// Marks a `features` list or `default-features = false`.
    has_features: bool,
}

/// Says what a crate name stands for in one package's code.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CrateResolution {
    /// Stands for a selected library and names the file that the library starts from.
    Library(String),
    /// Stands for a declared dependency and names the crate in its registry.
    Package(String),
    /// Stands for no known crate: no selected workspace root declares it, or two declarations name different
    /// crates or sources.
    Unresolved,
}

/// Says where a file's `crate` paths start.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CrateRoot<'packages> {
    /// Starts at one root file.
    File(&'packages str),
    /// Starts at a folder that holds several roots. A path to an item of the root resolves to nothing.
    Folder(&'packages str),
}

/// Holds the Cargo packages of the selection by folder.
#[derive(Default)]
pub struct CargoPackages {
    /// Holds each package by its folder.
    packages_by_folder: HashMap<String, CargoPackage>,
    /// Holds the roots that sit directly in a folder, by that folder.
    roots_by_folder: HashMap<String, Vec<String>>,
}

impl CargoPackages {
    /// Reads every selected `Cargo.toml` and finds each package's root files among the selected paths.
    pub fn read(manifest_texts: &[(String, String)], paths: &[String], selected_paths: &SelectedPaths) -> Self {
        let mut packages_by_folder = HashMap::new();
        for (manifest_path, manifest_text) in manifest_texts {
            if to_file_name(manifest_path) == "Cargo.toml" {
                let package = read_manifest(manifest_path, manifest_text);
                packages_by_folder.insert(package.folder.clone(), package);
            }
        }

        // resolve what each package takes from its workspace root, then find its root files and its crate names
        let mut cargo_packages = Self {
            packages_by_folder,
            roots_by_folder: HashMap::new(),
        };
        cargo_packages.resolve_workspaces();
        cargo_packages.add_root_paths(paths, selected_paths);
        cargo_packages.resolve_crate_names();
        cargo_packages
    }

    /// Returns the package that a manifest declares.
    pub fn package_of_manifest(&self, manifest_path: &str) -> Option<&CargoPackage> {
        self.packages_by_folder
            .get(to_folder(manifest_path))
            .filter(|package| package.manifest_path == manifest_path)
    }

    /// Returns the package that owns a file: the nearest manifest at or above the file, if it names a package.
    pub fn package_of_file(&self, file_path: &str) -> Option<&CargoPackage> {
        to_folder_chain(to_folder(file_path))
            .find_map(|folder| self.packages_by_folder.get(folder))
            .filter(|package| package.name.is_some())
    }

    /// Finds where a file's `crate` paths start.
    pub fn crate_root_of<'packages>(
        &'packages self,
        package: &'packages CargoPackage,
        file_path: &'packages str,
    ) -> Option<CrateRoot<'packages>> {
        if package.is_root(file_path) {
            return Some(CrateRoot::File(file_path));
        }

        // take the nearest folder at or above the file that directly holds a root of the package
        for folder in to_folder_chain(to_folder(file_path)) {
            if let Some(folder_roots) = self.roots_by_folder.get(folder) {
                let library_root = package
                    .library_root
                    .as_ref()
                    .filter(|root_path| to_folder(root_path) == folder);
                return Some(match (library_root, folder_roots.as_slice()) {
                    (Some(library_root), _) => CrateRoot::File(library_root),
                    (None, [only_root]) => CrateRoot::File(only_root),
                    (None, _) => CrateRoot::Folder(folder),
                });
            }
            if folder == package.folder {
                break;
            }
        }
        None
    }

    /// Finds what each declared crate name stands for, once for every file that names the crate.
    fn resolve_crate_names(&mut self) {
        // find each selected library by the folder of its package
        let library_roots_by_folder: HashMap<String, String> = self
            .packages_by_folder
            .iter()
            .filter_map(|(folder, package)| Some((folder.clone(), package.library_root.clone()?)))
            .collect();

        // read each declaration of a package
        for package in self.packages_by_folder.values_mut() {
            let mut declared_crates = HashMap::new();
            for dependency in &package.dependencies {
                // a path dependency with a selected library stands for that library's root file
                let path_folder = dependency.path_folder.as_ref();
                let library_root = path_folder.and_then(|path_folder| library_roots_by_folder.get(path_folder));
                let crate_resolution = match (dependency.source, library_root) {
                    (CargoSource::Unresolved, _) => CrateResolution::Unresolved,
                    (_, Some(library_root)) => CrateResolution::Library(library_root.clone()),
                    (_, None) => CrateResolution::Package(dependency.package_name.clone()),
                };

                // two declarations of one name join only if they name one crate from one source
                let declared_crate = (crate_resolution, dependency.source, path_folder);
                let first_declared_crate = declared_crates
                    .entry(dependency.code_name.as_str())
                    .or_insert_with(|| declared_crate.clone());
                if *first_declared_crate != declared_crate {
                    first_declared_crate.0 = CrateResolution::Unresolved;
                }
            }

            // keep what each name stands for without the declarations
            package.crates_by_code_name = declared_crates
                .into_iter()
                .map(|(code_name, (crate_resolution, ..))| (code_name.to_owned(), crate_resolution))
                .collect();
        }
    }

    /// Finds each package's root files among the selected paths.
    fn add_root_paths(&mut self, paths: &[String], selected_paths: &SelectedPaths) {
        for package in self.packages_by_folder.values_mut() {
            // a manifest can name its library file and the root file of each target
            let named_paths = package
                .declared_package
                .library_path
                .iter()
                .chain(&package.declared_package.target_paths);

            // add the named files that are selected
            let mut root_paths: Vec<String> = named_paths
                .filter_map(|relative_path| join_path(&package.folder, relative_path))
                .filter(|root_path| selected_paths.contains(root_path))
                .collect();
            package.root_paths.append(&mut root_paths);

            // the library starts at the file that the manifest names for it
            package.library_root = package
                .declared_package
                .library_path
                .as_ref()
                .and_then(|library_path| join_path(&package.folder, library_path))
                .filter(|library_root| selected_paths.contains(library_root));
        }

        // add the roots that Cargo finds by their place in the package
        for path in paths.iter().filter(|path| path.ends_with(".rs")) {
            // find the package that owns the file
            let package_folder =
                to_folder_chain(to_folder(path)).find(|folder| self.packages_by_folder.contains_key(*folder));
            let Some(package) = package_folder.and_then(|folder| self.packages_by_folder.get_mut(folder)) else {
                continue;
            };

            // count the file, then check whether it is a root by its place in the package
            package.source_file_count += 1;
            let Some(path_in_package) = strip_folder(path, &package.folder) else {
                continue;
            };
            if is_conventional_root(path_in_package) {
                package.root_paths.push(path.clone());
            }

            // the library starts at src/lib.rs unless the manifest names another file
            if path_in_package == "src/lib.rs" && package.declared_package.library_path.is_none() {
                package.library_root = Some(path.clone());
            }
        }

        // keep each root once and index the roots by the folder that directly holds them
        for package in self.packages_by_folder.values_mut() {
            package.root_paths.sort_unstable();
            package.root_paths.dedup();

            // index each root by its folder
            for root_path in &package.root_paths {
                let folder_roots = self.roots_by_folder.entry(to_folder(root_path).to_owned()).or_default();
                folder_roots.push(root_path.clone());
            }
        }
    }
}

/// Checks whether Cargo takes a file as a crate root by its place in the package.
fn is_conventional_root(path_in_package: &str) -> bool {
    let path_segments: Vec<&str> = path_in_package.split('/').collect();
    match path_segments.as_slice() {
        ["build.rs"] | ["src", "lib.rs" | "main.rs"] | ["src", "bin", _] | ["src", "bin", _, "main.rs"] => true,
        [target_folder, _] | [target_folder, _, "main.rs"] => TARGET_FOLDERS.contains(target_folder),
        _ => false,
    }
}

/// Returns the name that code uses for a crate name: hyphens become underscores.
pub fn to_code_name(crate_name: &str) -> String {
    crate_name.replace('-', "_")
}
