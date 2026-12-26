//! Resolves the name of a workspace package to its folder and its files.

use std::collections::HashMap;

use serde::Deserialize;

use crate::import_resolver::glob_pattern::{GlobPattern, compile_glob};
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::package_call_sites::script_call_sites::{SpecifierPackage, to_specifier_package};
use crate::package_manifests::package_json::PackageJson;
use crate::package_manifests::read_budget::ReadBudget;
use crate::repository_path::{join_path, strip_folder, to_file_name, to_folder, to_folder_chain};

/// Names the folders that may hold a package's source beside the built files that its manifest names.
const SOURCE_FOLDERS: [&str; 3] = ["", "src", "lib"];

/// Limits the globs that one manifest's workspaces declare.
const MAXIMUM_WORKSPACE_GLOBS: usize = 256;

/// Limits the steps that the globs of a selection take to read the folders of its packages. 9,000 packages below a root
/// with four globs take a twentieth of it.
const MAXIMUM_GLOB_STEPS: usize = 2_000_000;

/// Holds every `package.json` of the selection.
#[derive(Default)]
pub struct Workspaces {
    /// Holds each manifest by its folder.
    manifests_by_folder: HashMap<String, PackageJson>,
    /// Lists the packages of each name.
    packages_by_name: HashMap<String, Vec<NamedPackage>>,
}

/// Holds one of the packages that share a name.
struct NamedPackage {
    /// Holds the folder of the package.
    folder: String,
    /// Lists the folders above the package that name it as a workspace. Each one is the length of its path.
    root_lengths: Vec<usize>,
}

/// Holds the globs that name a root's workspaces.
#[derive(Default)]
struct WorkspaceGlobs {
    /// Holds the globs that add folders.
    included_globs: Vec<GlobPattern>,
    /// Holds the globs that take folders away.
    excluded_globs: Vec<GlobPattern>,
}

/// Holds a `pnpm-workspace.yaml`.
#[derive(Deserialize)]
struct PnpmWorkspace {
    /// Lists the globs.
    #[serde(default)]
    packages: Vec<String>,
}

impl Workspaces {
    /// Reads the manifests of a selection.
    pub fn read(manifest_texts: &[(String, String)]) -> Self {
        // read every manifest first. a package's manifest can come before its workspace root's manifest
        let mut manifests_by_folder = HashMap::new();
        let mut globs_by_folder = HashMap::new();
        for (manifest_path, manifest_text) in manifest_texts {
            let manifest_folder = to_folder(manifest_path);

            // keep the globs of each workspace root by its folder
            match to_file_name(manifest_path) {
                "package.json" => {
                    if let Some(package_manifest) = PackageJson::parse(manifest_text) {
                        add_globs(&mut globs_by_folder, manifest_folder, &package_manifest.workspace_globs);
                        manifests_by_folder.insert(manifest_folder.to_owned(), package_manifest);
                    }
                }
                // pnpm lists its workspaces in a file of their own
                "pnpm-workspace.yaml" => {
                    let globs = ast_grep_config::from_str::<PnpmWorkspace>(manifest_text)
                        .map(|pnpm_workspace| pnpm_workspace.packages)
                        .unwrap_or_default();
                    // the globs of `pnpm-workspace.yaml` mean the same as the globs of a manifest
                    add_globs(&mut globs_by_folder, manifest_folder, &globs);
                }
                _ => {}
            }
        }
        Self {
            packages_by_name: list_named_packages(manifest_texts, &manifests_by_folder, &globs_by_folder),
            manifests_by_folder,
        }
    }

    /// Finds the selected file that an import of a workspace package stands for.
    pub fn resolve(&self, importer_folder: &str, specifier: &str, selected_paths: &SelectedPaths) -> Option<String> {
        let SpecifierPackage { package_name, subpath } = to_specifier_package(specifier)?;
        let package_folder = self.find_package_folder(importer_folder, package_name)?;
        let manifest = self.manifests_by_folder.get(package_folder)?;

        // return the first path that the import can stand for and that the selection holds
        list_module_paths(manifest, subpath)
            .iter()
            .filter_map(|module_path| join_path(package_folder, module_path))
            .find_map(|base_path| selected_paths.find_module(&base_path))
    }

    /// Finds the folder of the importer's own package or of a package that shares a workspace root with the importer.
    pub fn find_package_folder(&self, importer_folder: &str, package_name: &str) -> Option<&str> {
        let named_packages = self.packages_by_name.get(package_name)?;
        to_folder_chain(importer_folder).find_map(|root_folder| {
            // a root reaches itself and its workspaces
            let mut reachable_packages = named_packages.iter().filter(|named_package| {
                let is_workspace = named_package.root_lengths.contains(&root_folder.len());
                named_package.folder == root_folder
                    || is_workspace && strip_folder(&named_package.folder, root_folder).is_some()
            });

            // take the first one in the order of the manifests
            reachable_packages
                .next()
                .map(|named_package| named_package.folder.as_str())
        })
    }

    /// Lists the folders whose manifest declares a package.
    pub fn list_dependent_folders(&self, package_name: &str) -> impl Iterator<Item = &str> {
        let declares_package = move |manifest: &PackageJson| {
            let mut requires = manifest.requires.iter();
            requires.any(|require| require.package_name == package_name)
        };

        // take the folder of each manifest that has the package
        self.manifests_by_folder
            .iter()
            .filter(move |(_, manifest)| declares_package(manifest))
            .map(|(folder, _)| folder.as_str())
    }

    /// Finds the selected file behind a private import such as `#lib/money`, which the nearest manifest declares.
    pub fn resolve_private_import(
        &self,
        importer_folder: &str,
        specifier: &str,
        selected_paths: &SelectedPaths,
    ) -> Option<String> {
        let (package_folder, manifest) = to_folder_chain(importer_folder)
            .find_map(|folder| Some((folder, self.manifests_by_folder.get(folder)?)))?;

        // put the text behind the star into each path that the import can stand for
        let base_paths = manifest.private_imports.iter().flat_map(|private_import| {
            let wildcard_text = match_wildcard(&private_import.pattern, specifier);
            let file_paths = private_import.file_paths.iter();
            file_paths.filter_map(move |file_path| join_path(package_folder, &file_path.replace('*', wildcard_text?)))
        });

        // take the first path with a selected file
        base_paths
            .into_iter()
            .find_map(|base_path| selected_paths.find_module(&base_path))
    }

    /// Check only the dependency declarations of this project.
    pub fn declares_here(&self, folder: &str, package: &str) -> bool {
        self.manifests_by_folder
            .get(folder)
            .is_some_and(|manifest| manifest.requires.iter().any(|require| require.package_name == package))
    }

    /// Look for the package in this folder or a containing workspace.
    pub fn declares(&self, importer_folder: &str, specifier: &str) -> bool {
        let Some(SpecifierPackage { package_name, .. }) = to_specifier_package(specifier) else {
            return false;
        };

        // a dependency declared at any folder up to the root counts
        to_folder_chain(importer_folder).any(|folder| self.declares_here(folder, package_name))
    }
}

impl WorkspaceGlobs {
    /// Says whether a folder below the root is one of its workspaces. A folder counts only if the budget lasts for the
    /// globs that leave it out as well.
    fn is_match(&self, inner_folder: &str, read_budget: &mut ReadBudget) -> bool {
        let mut matches_any_glob = |glob_patterns: &[GlobPattern]| {
            glob_patterns
                .iter()
                .any(|glob_pattern| glob_pattern.is_match(inner_folder, read_budget))
        };

        // leave out a folder that an excluded glob matches
        let is_workspace = matches_any_glob(&self.included_globs) && !matches_any_glob(&self.excluded_globs);
        is_workspace && !read_budget.is_used_up()
    }
}

/// Adds the globs that a folder declares.
fn add_globs(globs_by_folder: &mut HashMap<String, WorkspaceGlobs>, manifest_folder: &str, glob_texts: &[String]) {
    if glob_texts.is_empty() {
        return;
    }
    let workspace_globs = globs_by_folder.entry(manifest_folder.to_owned()).or_default();
    for glob_text in glob_texts.iter().take(MAXIMUM_WORKSPACE_GLOBS) {
        match glob_text.strip_prefix('!') {
            Some(excluded_glob) => workspace_globs.excluded_globs.extend(compile_glob(excluded_glob)),
            None => workspace_globs.included_globs.extend(compile_glob(glob_text)),
        }
    }
}

/// Lists the packages of each name with the roots that they are a workspace of. A repository can hold two packages of
/// one name.
fn list_named_packages(
    manifest_texts: &[(String, String)],
    manifests_by_folder: &HashMap<String, PackageJson>,
    globs_by_folder: &HashMap<String, WorkspaceGlobs>,
) -> HashMap<String, Vec<NamedPackage>> {
    let mut packages_by_name: HashMap<String, Vec<NamedPackage>> = HashMap::new();
    let mut read_budget = ReadBudget::new(MAXIMUM_GLOB_STEPS);
    for (manifest_path, _) in manifest_texts {
        // take each package once, in the order of the manifests
        let package_folder = to_folder(manifest_path);
        let package_manifest = manifests_by_folder.get(package_folder);
        let is_manifest = to_file_name(manifest_path) == "package.json";

        // leave out a file that names no package
        let Some(package_name) = package_manifest
            .and_then(|package_manifest| package_manifest.name.clone())
            .filter(|_| is_manifest)
        else {
            continue;
        };

        // compare the folder with the globs of each folder above it. a glob is relative to its root
        let root_folders = to_folder_chain(package_folder).filter(|root_folder| {
            let workspace_globs = globs_by_folder.get(*root_folder);
            let inner_folder = strip_folder(package_folder, root_folder);
            workspace_globs
                .zip(inner_folder)
                .is_some_and(|(workspace_globs, inner_folder)| workspace_globs.is_match(inner_folder, &mut read_budget))
        });
        let named_package = NamedPackage {
            root_lengths: root_folders.map(str::len).collect(),
            folder: package_folder.to_owned(),
        };
        packages_by_name.entry(package_name).or_default().push(named_package);
    }
    packages_by_name
}

/// Lists the files that an import can stand for inside a package, in the order that the search tries them.
fn list_module_paths(manifest: &PackageJson, subpath: Option<&str>) -> Vec<String> {
    let mut module_paths = list_exported_paths(manifest, subpath);
    if subpath.is_none() {
        module_paths.extend(manifest.entry_paths.iter().cloned());
    }

    // try the source beside the built files. a manifest often names only built files
    let source_name = subpath.unwrap_or("index");
    module_paths.extend(SOURCE_FOLDERS.iter().map(|folder| format!("{folder}/{source_name}")));
    module_paths
}

/// Lists the files that a manifest's exports name for an import.
fn list_exported_paths(manifest: &PackageJson, subpath: Option<&str>) -> Vec<String> {
    let export_path = subpath.map_or_else(|| ".".to_owned(), |subpath| format!("./{subpath}"));

    // a wildcard export fills in what the import names
    manifest
        .package_exports
        .iter()
        .find_map(|package_export| {
            let wildcard_text = match_wildcard(&package_export.pattern, &export_path)?;
            // every condition's file in order
            Some(
                package_export
                    .file_paths
                    .iter()
                    .map(|file_path| file_path.replace('*', wildcard_text))
                    .collect(),
            )
        })
        .unwrap_or_default()
}

/// Matches a path against a pattern with at most one `*` and returns the text that the `*` stands for.
pub fn match_wildcard<'path>(pattern: &str, path: &'path str) -> Option<&'path str> {
    let Some((prefix, suffix)) = pattern.split_once('*') else {
        return (pattern == path).then_some("");
    };
    path.strip_prefix(prefix)?.strip_suffix(suffix)
}
