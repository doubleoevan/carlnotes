//! Gives each workspace member what its workspace root sets and resolves every dependency declaration.

use std::collections::HashMap;

use super::{CargoDependency, CargoPackages, CargoSource, DeclaredDependency, to_code_name};
use crate::repository_path::{join_path, to_folder_chain};

impl CargoPackages {
    /// Gives each member what it inherits from its workspace root and resolves every dependency.
    pub(super) fn resolve_workspaces(&mut self) {
        let package_folders: Vec<String> = self.packages_by_folder.keys().cloned().collect();
        let library_names_by_folder = self.list_library_names_by_folder();
        for package_folder in package_folders {
            // find the member and the root of its workspace
            let Some(member_package) = self.packages_by_folder.get(&package_folder) else {
                continue;
            };
            let workspace_folder = self.find_workspace_folder(&package_folder);
            let workspace_root = workspace_folder
                .as_ref()
                .and_then(|workspace_folder| self.packages_by_folder.get(workspace_folder));

            // copy what the member reads from the root before the member is changed
            let workspace_path = workspace_root.map(|root_package| root_package.manifest_path.clone());
            let workspace_edition =
                workspace_root.and_then(|root_package| root_package.declared_package.workspace_edition.clone());
            let workspace_rust_version =
                workspace_root.and_then(|root_package| root_package.declared_package.workspace_rust_version.clone());
            let is_member_publishable =
                workspace_root.and_then(|root_package| root_package.declared_package.is_member_publishable);

            // resolve each declaration against the workspace root's table
            let workspace_folder = workspace_folder.unwrap_or_default();
            let declared_dependencies = member_package.declared_package.dependencies.iter();
            let mut dependencies: Vec<CargoDependency> = declared_dependencies
                .map(|declared_dependency| {
                    // an inherited declaration reads the root's declaration of the same key
                    let inherited_dependency = workspace_root
                        .and_then(|root_package| {
                            root_package
                                .declared_package
                                .workspace_dependencies
                                .get(&declared_dependency.dependency_key)
                        })
                        .filter(|_| declared_dependency.is_inherited);

                    // the member's features table can name features of the dependency
                    let has_named_features = member_package
                        .declared_package
                        .feature_dependencies
                        .contains(&declared_dependency.dependency_key);
                    resolve_dependency(&ResolveOptions {
                        declared_dependency,
                        inherited_dependency,
                        package_folder: &package_folder,
                        workspace_folder: &workspace_folder,
                        library_names_by_folder: &library_names_by_folder,
                        has_named_features,
                    })
                })
                .collect();
            dependencies.sort_by_key(|dependency| dependency.line);

            // change the member once every read of the packages is done
            let Some(package) = self.packages_by_folder.get_mut(&package_folder) else {
                continue;
            };
            package.workspace_path = workspace_path;
            package.declared_package.dependencies = Vec::new();
            package.dependencies = dependencies;

            // take the inherited edition and Rust version
            if package.declared_package.is_edition_inherited {
                package.is_2015_edition = workspace_edition.as_deref().is_none_or(|edition| edition == "2015");
            }
            if package.declared_package.is_rust_version_inherited {
                package.rust_version = workspace_rust_version;
            }

            // take the inherited publish setting. a root that sets none leaves its members publishable
            if package.declared_package.is_publish_inherited {
                package.is_publishable = is_member_publishable.unwrap_or(true);
            }
        }
    }

    /// Finds the folder of the workspace root that governs a package.
    fn find_workspace_folder(&self, package_folder: &str) -> Option<String> {
        let package = self.packages_by_folder.get(package_folder)?;
        if let Some(workspace_folder) = &package.declared_package.workspace_folder {
            return Some(workspace_folder.clone());
        }

        // take the nearest manifest at or above the package that has a workspace table
        to_folder_chain(package_folder)
            .find(|ancestor_folder| {
                self.packages_by_folder
                    .get(*ancestor_folder)
                    .is_some_and(|ancestor_package| ancestor_package.declared_package.is_workspace_root)
            })
            .map(str::to_owned)
    }

    /// Lists the library code name of each package by its folder.
    fn list_library_names_by_folder(&self) -> HashMap<String, String> {
        self.packages_by_folder
            .iter()
            .filter(|(_, package)| package.name.is_some())
            .map(|(folder, package)| (folder.clone(), package.library_name.clone()))
            .collect()
    }
}

/// Holds what resolving one declaration needs.
struct ResolveOptions<'manifest> {
    /// Holds the declaration in the package's own manifest.
    declared_dependency: &'manifest DeclaredDependency,
    /// Holds the declaration that the workspace root gives the same key.
    inherited_dependency: Option<&'manifest DeclaredDependency>,
    /// Holds the package's folder.
    package_folder: &'manifest str,
    /// Holds the workspace root's folder.
    workspace_folder: &'manifest str,
    /// Holds the library code name of each selected package by its folder.
    library_names_by_folder: &'manifest HashMap<String, String>,
    /// Marks a dependency that the package's features table names.
    has_named_features: bool,
}

/// Resolves one declaration to the crate, the source and the code name that it stands for.
fn resolve_dependency(options: &ResolveOptions<'_>) -> CargoDependency {
    let declared_dependency = options.declared_dependency;
    let is_missing_from_workspace = declared_dependency.is_inherited && options.inherited_dependency.is_none();
    let (crate_declaration, declaration_folder) = match options.inherited_dependency {
        Some(inherited_dependency) => (inherited_dependency, options.workspace_folder),
        None => (declared_dependency, options.package_folder),
    };

    // name the crate and say where it comes from. a path inside a workspace table starts at the workspace root
    let package_name = crate_declaration
        .package_name
        .clone()
        .unwrap_or_else(|| declared_dependency.dependency_key.clone());
    let path_folder = crate_declaration
        .path
        .as_ref()
        .and_then(|relative_path| join_path(declaration_folder, relative_path));

    // take the first source that applies
    let dependency_source = match () {
        () if is_missing_from_workspace => CargoSource::Unresolved,
        () if crate_declaration.path.is_some() => CargoSource::Path,
        () if crate_declaration.has_git => CargoSource::Git,
        () if crate_declaration.has_registry => CargoSource::Registry,
        () => CargoSource::CratesIo,
    };

    // code uses the key of a renamed crate, the library name of a selected path dependency, or the key itself
    let path_library_name = path_folder
        .as_ref()
        .and_then(|folder| options.library_names_by_folder.get(folder));
    let code_name = match (&crate_declaration.package_name, path_library_name) {
        (Some(_), _) | (None, None) => to_code_name(&declared_dependency.dependency_key),
        (None, Some(library_name)) => library_name.clone(),
    };
    CargoDependency {
        // identify the declaration
        dependency_key: declared_dependency.dependency_key.clone(),
        group: declared_dependency.group,
        line: declared_dependency.line,
        workspace_line: options
            .inherited_dependency
            .map(|inherited_dependency| inherited_dependency.line),
        // identify the crate
        package_name,
        code_name,
        source: dependency_source,
        requirement: crate_declaration.requirement.clone(),
        path_folder,
        // a member can make an inherited dependency optional and add features to it
        is_optional: declared_dependency.is_optional || crate_declaration.is_optional,
        has_features: declared_dependency.has_features || crate_declaration.has_features || options.has_named_features,
    }
}
