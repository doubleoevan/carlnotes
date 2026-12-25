//! Resolves the name of a workspace package to its folder and its files.

use std::collections::HashMap;

use regex::Regex;
use serde::Deserialize;

use crate::import_resolver::glob_pattern::compile_glob;
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::package_call_sites::script_call_sites::{SpecifierPackage, to_specifier_package};
use crate::package_manifests::package_json::PackageJson;
use crate::repository_path::{join_path, strip_folder, to_file_name, to_folder, to_folder_chain};

/// Names the folders that may hold a package's source beside the built files that its manifest names.
const SOURCE_FOLDERS: [&str; 3] = ["", "src", "lib"];

/// Limits the globs that one manifest's workspaces declare.
const MAXIMUM_WORKSPACE_GLOBS: usize = 256;

/// Holds every `package.json` of the selection.
#[derive(Default)]
pub struct Workspaces {
    /// Holds each manifest by its folder.
    manifests_by_folder: HashMap<String, PackageJson>,
    /// Lists the folders of each package name.
    folders_by_name: HashMap<String, Vec<String>>,
    /// Holds the globs of each folder that declares workspaces.
    globs_by_folder: HashMap<String, WorkspaceGlobs>,
}

/// Holds the globs that name a root's workspaces.
#[derive(Default)]
struct WorkspaceGlobs {
    /// Holds the globs that add folders.
    included_globs: Vec<Regex>,
    /// Holds the globs that take folders away.
    excluded_globs: Vec<Regex>,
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
        // add the manifests in any order. a package's manifest can come before its workspace root's manifest
        let mut workspaces = Self::default();
        for (manifest_path, manifest_text) in manifest_texts {
            let manifest_folder = to_folder(manifest_path);
            match to_file_name(manifest_path) {
                "package.json" => workspaces.add_manifest(manifest_folder, manifest_text),
                // pnpm lists its workspaces in a file of their own
                "pnpm-workspace.yaml" => {
                    let globs = ast_grep_config::from_str::<PnpmWorkspace>(manifest_text)
                        .map(|pnpm_workspace| pnpm_workspace.packages)
                        .unwrap_or_default();
                    // the globs of `pnpm-workspace.yaml` mean the same as the globs of a manifest
                    workspaces.add_globs(manifest_folder, &globs);
                }
                _ => {}
            }
        }
        workspaces
    }

    /// Adds one `package.json`.
    fn add_manifest(&mut self, manifest_folder: &str, manifest_text: &str) {
        let Some(manifest) = PackageJson::parse(manifest_text) else {
            return;
        };
        self.add_globs(manifest_folder, &manifest.workspace_globs);

        // a repository can hold two packages of one name
        if let Some(package_name) = &manifest.name {
            self.folders_by_name
                .entry(package_name.clone())
                .or_default()
                .push(manifest_folder.to_owned());
        }
        self.manifests_by_folder.insert(manifest_folder.to_owned(), manifest);
    }

    /// Adds the globs that a folder declares.
    fn add_globs(&mut self, folder: &str, globs: &[String]) {
        if globs.is_empty() {
            return;
        }
        let workspace_globs = self.globs_by_folder.entry(folder.to_owned()).or_default();
        for glob in globs.iter().take(MAXIMUM_WORKSPACE_GLOBS) {
            match glob.strip_prefix('!') {
                Some(excluded_glob) => workspace_globs.excluded_globs.extend(compile_glob(excluded_glob)),
                None => workspace_globs.included_globs.extend(compile_glob(glob)),
            }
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
        let package_folders = self.folders_by_name.get(package_name)?;
        to_folder_chain(importer_folder).find_map(|root_folder| {
            let workspace_globs = self.globs_by_folder.get(root_folder);
            // a root reaches itself and what its globs match
            package_folders
                .iter()
                .find(|package_folder| {
                    let is_own_package = package_folder.as_str() == root_folder;
                    // a glob is relative to its root
                    is_own_package
                        || workspace_globs.is_some_and(|globs| {
                            strip_folder(package_folder, root_folder).is_some_and(|folder| globs.is_match(folder))
                        })
                })
                .map(String::as_str)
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
    /// Says whether a folder below the root is one of its workspaces.
    fn is_match(&self, folder: &str) -> bool {
        self.included_globs.iter().any(|glob| glob.is_match(folder))
            && !self.excluded_globs.iter().any(|glob| glob.is_match(folder))
    }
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
