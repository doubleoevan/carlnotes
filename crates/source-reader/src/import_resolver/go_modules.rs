//! Resolves a Go import path to a package folder through `go.mod` and `go.work`.

use std::collections::HashMap;

use crate::package_manifests::go_mod::{list_local_replacements, read_go_mod, read_go_work};
use crate::read_result::PackageManifest;
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Says what a Go import stands for.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GoImport {
    /// Stands for a package in a folder of the selection.
    Folder(GoPackageFolder),
    /// Stands for a package of a module that `go.mod` requires.
    Module,
    /// Stands for a package of the standard library.
    StandardLibrary,
    /// Stands for nothing that the selection accounts for.
    Unresolved,
}

/// Holds the folder of a package in the selection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GoPackageFolder {
    /// Holds the folder's path.
    pub path: String,
    /// Holds the path of the folder's first file that is not a test.
    pub first_file_path: String,
    /// Says whether the package belongs to the module of the file that imports it.
    pub is_own_module: bool,
}

/// Holds the Go modules of a selection.
#[derive(Default)]
pub struct GoModules {
    /// Holds each module by its folder.
    modules_by_folder: HashMap<String, GoModule>,
    /// Holds each `go.work` by its folder.
    work_files_by_folder: HashMap<String, GoWorkFile>,
    /// Holds each folder's first Go file that is not a test. A folder with tests alone has nothing to import.
    first_files_by_folder: HashMap<String, String>,
}

/// Holds one module.
struct GoModule {
    /// Holds the module's path.
    module_path: Option<String>,
    /// Lists the paths of the modules that the module requires.
    required_paths: Vec<String>,
    /// Lists the modules that a folder of the repository replaces.
    local_replacements: Vec<(String, String)>,
}

/// Holds one workspace file.
struct GoWorkFile {
    /// Lists the folders of the workspace file's modules.
    module_folders: Vec<String>,
    /// Lists the modules that a folder of the repository replaces.
    local_replacements: Vec<(String, String)>,
}

impl GoModules {
    /// Reads the Go manifests of a selection.
    pub fn read(manifest_texts: &[(String, String)], paths: &[String]) -> Self {
        let mut go_modules = Self::default();
        let importable_paths = paths
            .iter()
            .filter(|path| path.ends_with(".go") && !is_go_test_path(path));

        // keep each folder's first path
        for path in importable_paths {
            let first_files = &mut go_modules.first_files_by_folder;
            let first_path = first_files
                .entry(to_folder(path).to_owned())
                .or_insert_with(|| path.clone());

            // the paths can come in any order
            if *path < *first_path {
                first_path.clone_from(path);
            }
        }

        // read what each manifest declares
        for (manifest_path, manifest_text) in manifest_texts {
            let manifest_folder = to_folder(manifest_path).to_owned();
            let package_manifest = match to_file_name(manifest_path) {
                "go.mod" => read_go_mod(manifest_path, manifest_text),
                "go.work" => read_go_work(manifest_path, manifest_text),
                _ => continue,
            };
            let local_replacements = list_local_replacements(manifest_path, manifest_text);
            match package_manifest {
                PackageManifest::GoMod {
                    module_path, requires, ..
                } => {
                    let go_module = GoModule {
                        module_path,
                        required_paths: requires.into_iter().map(|require| require.package_name).collect(),
                        local_replacements,
                    };
                    go_modules.modules_by_folder.insert(manifest_folder, go_module);
                }
                PackageManifest::GoWork { uses, .. } => {
                    let go_work_file = GoWorkFile {
                        module_folders: uses,
                        local_replacements,
                    };
                    go_modules.work_files_by_folder.insert(manifest_folder, go_work_file);
                }
                PackageManifest::PackageJson { .. } | PackageManifest::Python { .. } => {}
            }
        }
        go_modules
    }

    /// Resolves an import that a file in a folder makes.
    pub fn resolve(&self, importer_folder: &str, import_path: &str) -> GoImport {
        let module_entry = to_folder_chain(importer_folder)
            .find_map(|folder| self.modules_by_folder.get(folder).map(|go_module| (folder, go_module)));

        // list the local modules that the importer can use
        let local_modules =
            module_entry.map(|(module_folder, go_module)| self.list_local_modules(module_folder, go_module));

        // pick the local module that holds the import and has the longest path
        let module_and_package_folder = local_modules
            .unwrap_or_default()
            .into_iter()
            .filter_map(|(module_path, module_folder)| {
                Some((module_path, module_folder, strip_module(import_path, module_path)?))
            })
            .max_by_key(|(module_path, _, _)| module_path.len())
            .map(|(_, folder, package_path)| (folder, join_path(folder, package_path)));

        // an import of a local module is a folder of the selection
        if let Some((module_folder, package_folder)) = module_and_package_folder {
            let is_own_module =
                module_entry.is_some_and(|(importer_module_folder, _)| importer_module_folder == module_folder);
            return package_folder
                .and_then(|path| {
                    let first_file_path = self.first_files_by_folder.get(&path)?.clone();
                    Some(GoPackageFolder {
                        path,
                        first_file_path,
                        is_own_module,
                    })
                })
                .map_or(GoImport::Unresolved, GoImport::Folder);
        }

        // only the standard library's paths have no dot in their first part
        let is_standard_library = !import_path
            .split('/')
            .next()
            .is_some_and(|first_part| first_part.contains('.'));

        // any other import needs a module that requires it
        let is_required = module_entry.is_some_and(|(_, go_module)| {
            go_module
                .required_paths
                .iter()
                .any(|required_path| strip_module(import_path, required_path).is_some())
        });

        // return a required module, then the standard library, then unresolved
        if is_required {
            GoImport::Module
        } else if is_standard_library {
            GoImport::StandardLibrary
        } else {
            GoImport::Unresolved
        }
    }

    /// Lists the importer's own module, its replacements and its workspace's modules.
    fn list_local_modules<'modules>(
        &'modules self,
        module_folder: &'modules str,
        go_module: &'modules GoModule,
    ) -> Vec<(&'modules str, &'modules str)> {
        // list the module's replacements, then the module itself
        let to_replaced_modules =
            |(module_path, folder): &'modules (String, String)| (module_path.as_str(), folder.as_str());
        let mut local_modules: Vec<_> = go_module.local_replacements.iter().map(to_replaced_modules).collect();
        local_modules.extend(
            go_module
                .module_path
                .as_deref()
                .map(|module_path| (module_path, module_folder)),
        );

        // a workspace file counts only for the modules that it uses
        let work_file = to_folder_chain(module_folder)
            .find_map(|folder| self.work_files_by_folder.get(folder))
            .filter(|work_file| work_file.module_folders.iter().any(|folder| folder == module_folder));

        // add the workspace's replacements. the modules that the workspace uses can import each other
        if let Some(work_file) = work_file {
            local_modules.extend(work_file.local_replacements.iter().map(to_replaced_modules));
            // add each module that the workspace uses and that declares its path
            local_modules.extend(work_file.module_folders.iter().filter_map(|folder| {
                let used_module = self.modules_by_folder.get(folder)?;
                Some((used_module.module_path.as_deref()?, folder.as_str()))
            }));
        }
        local_modules
    }
}

/// Says whether a Go file holds tests.
pub fn is_go_test_path(path: &str) -> bool {
    path.ends_with("_test.go")
}

/// Returns the part of an import path inside a module, or nothing if another module holds the path.
fn strip_module<'path>(import_path: &'path str, module_path: &str) -> Option<&'path str> {
    let package_path = import_path.strip_prefix(module_path)?;
    if package_path.is_empty() {
        return Some(package_path);
    }
    package_path.strip_prefix('/')
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds the modules of a repository from its files.
    fn to_go_modules(files: &[(&str, &str)]) -> GoModules {
        let paths: Vec<String> = files.iter().map(|(path, _)| (*path).to_owned()).collect();
        let manifest_texts: Vec<_> = files
            .iter()
            .filter(|(path, _)| !path.ends_with(".go"))
            .map(|(path, text)| ((*path).to_owned(), (*text).to_owned()))
            .collect();

        // a folder of Go files is a package
        GoModules::read(&manifest_texts, &paths)
    }

    /// Checks that an import stands for the folder of a file in the importer's own module or in another module.
    fn assert_folder(go_import: GoImport, first_file_path: &str, is_own_module: bool) {
        assert_eq!(
            go_import,
            GoImport::Folder(GoPackageFolder {
                path: to_folder(first_file_path).to_owned(),
                first_file_path: first_file_path.to_owned(),
                is_own_module,
            })
        );
    }

    #[test]
    fn resolves_a_package_of_the_same_module() {
        let go_modules = to_go_modules(&[
            (
                "go.mod",
                "module example.com/freight\nrequire github.com/go-chi/chi/v5 v5.1.0\n",
            ),
            ("main.go", ""),
            ("internal/store/store.go", ""),
            ("internal/store/open.go", ""),
            ("internal/store/a_test.go", ""),
            ("internal/checks/a_test.go", ""),
        ]);
        let store_import = go_modules.resolve("", "example.com/freight/internal/store");
        assert_folder(store_import, "internal/store/open.go", true);
        assert_folder(
            go_modules.resolve("internal/store", "example.com/freight"),
            "main.go",
            true,
        );
        // a folder with tests alone is not a package to import
        assert_eq!(
            go_modules.resolve("", "example.com/freight/internal/checks"),
            GoImport::Unresolved
        );
        assert_eq!(
            go_modules.resolve("", "example.com/freight/missing"),
            GoImport::Unresolved
        );
        assert_eq!(go_modules.resolve("", "example.com/freighter"), GoImport::Unresolved);
        assert_eq!(
            go_modules.resolve("", "github.com/go-chi/chi/v5/middleware"),
            GoImport::Module
        );
        assert_eq!(go_modules.resolve("", "net/http"), GoImport::StandardLibrary);
    }

    #[test]
    fn follows_a_local_replace() {
        let go_modules = to_go_modules(&[
            (
                "api/go.mod",
                "module example.com/api\nrequire example.com/shared v0.0.0\nreplace example.com/shared => ../shared\n",
            ),
            ("api/main.go", ""),
            ("shared/go.mod", "module example.com/shared\n"),
            ("shared/store/store.go", ""),
        ]);
        let store_import = go_modules.resolve("api", "example.com/shared/store");
        assert_folder(store_import, "shared/store/store.go", false);
    }

    #[test]
    fn follows_a_workspace_with_two_modules() {
        let files = [
            ("go.work", "use (\n\t./api\n\t./shared\n)\n"),
            (
                "api/go.mod",
                "module example.com/api\nrequire example.com/other v1.0.0\n",
            ),
            ("api/main.go", ""),
            ("shared/go.mod", "module example.com/shared\n"),
            ("shared/store/store.go", ""),
            ("other/go.mod", "module example.com/other\n"),
            ("other/other.go", ""),
        ];
        let go_modules = to_go_modules(&files);
        let store_import = go_modules.resolve("api", "example.com/shared/store");
        assert_folder(store_import, "shared/store/store.go", false);
        // a module outside the workspace is the published module, even if the repository holds its source
        assert_eq!(go_modules.resolve("api", "example.com/other"), GoImport::Module);
        assert_eq!(
            to_go_modules(&files[1..]).resolve("api", "example.com/shared/store"),
            GoImport::Unresolved
        );
    }
}
