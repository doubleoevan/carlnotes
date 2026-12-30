//! Resolves each import against the selected files.
//! Follows relative paths, workspace packages, `tsconfig` aliases, Go modules, Cargo packages, the Maven and Gradle
//! builds, the autoload rules of Composer, the projects of .NET and of Ruby, and the packages and Xcode projects of
//! Swift.

// read the modules, the builds and the autoload rules of the languages with manifests of their own
pub mod cargo_packages;
pub mod composer_projects;
pub mod dotnet_projects;
pub mod go_modules;
pub mod jvm_workspaces;
pub mod ruby_projects;
pub mod rust_modules;
pub mod swift_modules;

// hold the projects and the builds of several languages, and find which of them a file sees
pub mod linked_projects;
pub mod workspace_builds;

// resolve the paths, the aliases and the workspaces of a script
pub mod bundler_aliases;
pub mod glob_pattern;
pub mod node_builtins;
pub mod nuxt_components;
pub mod path_aliases;
pub mod selected_paths;
pub mod workspaces;

use crate::import_resolver::bundler_aliases::{BundlerAliases, is_bundler_settings};
use crate::import_resolver::cargo_packages::CargoPackages;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::import_resolver::dotnet_projects::{DotnetProjects, is_dotnet_manifest};
pub use crate::import_resolver::go_modules::GoImport;
use crate::import_resolver::go_modules::GoModules;
use crate::import_resolver::jvm_workspaces::list_jvm_workspaces;
use crate::import_resolver::node_builtins::is_platform_module;
use crate::import_resolver::nuxt_components::NuxtComponents;
use crate::import_resolver::path_aliases::PathAliases;
use crate::import_resolver::ruby_projects::{RubyProjects, is_ruby_project_file};
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::import_resolver::swift_modules::{SwiftModules, is_swift_manifest};
use crate::import_resolver::workspace_builds::WorkspaceBuilds;
use crate::import_resolver::workspaces::Workspaces;
use crate::python_syntax::projects::PythonProjects;
use crate::repository_path::{join_path, to_file_name, to_folder};

/// Says what an import stands for in a script or in a file that is read as lines.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ImportResolution {
    /// Stands for a selected file.
    File(String),
    /// Stands for a package that a manifest declares or the platform ships.
    Package,
    /// Stands for nothing that the selection accounts for.
    Unresolved,
}

/// Holds what the manifests and the selected paths say about imports.
#[derive(Default)]
pub struct ImportResolver {
    /// Holds every selected path.
    selected_paths: SelectedPaths,
    /// Holds the `package.json` files and their workspaces.
    workspaces: Workspaces,
    /// Holds the path aliases of each `tsconfig`.
    path_aliases: PathAliases,
    /// Holds the aliases of each bundler's settings file.
    bundler_aliases: BundlerAliases,
    /// Holds the components that a Nuxt app uses without an import.
    nuxt_components: NuxtComponents,
    /// Index framework roots for name discovery.
    pub framework_projects: crate::component_syntax::framework_projects::FrameworkProjects,
    /// Holds the Go modules.
    go_modules: GoModules,
    /// Index only the layouts and export aliases needed by Python.
    pub python: PythonProjects,
    /// Holds the Cargo packages with their roots and their dependencies.
    pub cargo_packages: CargoPackages,
    /// Holds the projects of .NET with what each one references and which usings it has.
    pub dotnet_projects: DotnetProjects,
    /// Holds the Maven modules and Gradle projects with what each one depends on.
    pub jvm_workspace_builds: WorkspaceBuilds,
    /// Holds the Composer projects with their autoload rules.
    pub composer_projects: ComposerProjects,
    /// Holds the Ruby projects with their gems.
    pub ruby_projects: RubyProjects,
    /// Holds the modules of the Swift packages and the Xcode projects with their files.
    pub swift_modules: SwiftModules,
}

impl ImportResolver {
    /// Builds the resolver from the selected paths and the manifests among them.
    pub fn new(paths: &[String], manifest_texts: &[(String, String)]) -> Self {
        let selected_paths = SelectedPaths::new(paths);
        let workspaces = Workspaces::read(manifest_texts);
        let mut bundler_aliases = BundlerAliases::read(manifest_texts, &workspaces);
        let framework_projects = crate::component_syntax::framework_projects::FrameworkProjects::read(
            paths,
            manifest_texts,
            &workspaces,
            &mut bundler_aliases.nuxt_source_folders,
        );
        // Release the folder index once each tag has an owner.
        let nuxt_components = NuxtComponents::read(paths, &std::mem::take(&mut bundler_aliases.nuxt_source_folders));
        Self {
            path_aliases: PathAliases::read(manifest_texts, &workspaces, &selected_paths),
            nuxt_components,
            framework_projects,
            bundler_aliases,
            python: PythonProjects::read(manifest_texts),
            go_modules: GoModules::read(manifest_texts, paths),
            cargo_packages: CargoPackages::read(manifest_texts, paths, &selected_paths),
            dotnet_projects: DotnetProjects::read(manifest_texts),
            jvm_workspace_builds: WorkspaceBuilds::new(&list_jvm_workspaces(manifest_texts)),
            composer_projects: ComposerProjects::read(manifest_texts),
            ruby_projects: RubyProjects::read(paths, manifest_texts),
            swift_modules: SwiftModules::read(manifest_texts, paths),
            selected_paths,
            workspaces,
        }
    }

    /// Check a route or layout against the selected snapshot.
    pub fn contains_file(&self, path: &str) -> bool {
        self.selected_paths.contains(path)
    }

    /// Resolves one file's quoted import.
    pub fn resolve(&self, importer_path: &str, specifier: &str) -> ImportResolution {
        let importer_folder = to_folder(importer_path);
        if specifier.starts_with('.') {
            return join_path(importer_folder, specifier)
                .and_then(|base_path| self.selected_paths.find_module(&base_path))
                .map_or(ImportResolution::Unresolved, ImportResolution::File);
        }

        // an alias can shadow a package. a workspace package can shadow an installed package
        let file_path = self
            .path_aliases
            .resolve(importer_folder, specifier, &self.selected_paths)
            .or_else(|| {
                specifier.strip_prefix('#')?;
                self.workspaces
                    .resolve_private_import(importer_folder, specifier, &self.selected_paths)
            })
            // a bundler and a framework bring aliases that TypeScript does not know
            .or_else(|| {
                self.bundler_aliases
                    .resolve(importer_folder, specifier, &self.selected_paths)
            })
            .or_else(|| {
                self.workspaces
                    .resolve(importer_folder, specifier, &self.selected_paths)
            });

        // without a file, tell a module that somebody else ships from an import that leads nowhere
        match file_path {
            Some(file_path) => ImportResolution::File(file_path),
            None if is_platform_module(specifier)
                || (is_framework_module(specifier)
                    && self.framework_projects.find(importer_path).is_some_and(|(_, project)| {
                        match specifier.as_bytes().first() {
                            Some(b'$') => project.is_sveltekit,
                            Some(b'#') => project.is_nuxt,
                            _ => true,
                        }
                    }))
                || self.workspaces.declares(importer_folder, specifier) =>
            {
                ImportResolution::Package
            }
            None => ImportResolution::Unresolved,
        }
    }

    /// Finds the components that a tag of a template stands for when no import names it.
    pub fn find_tag_components(&self, importer_path: &str, tag_name: &str) -> &[String] {
        self.nuxt_components.find(to_folder(importer_path), tag_name)
    }

    /// Resolve the original Python member behind a re-export.
    pub fn original_python_member_name(&self, path: &str, name: &str) -> String {
        self.python.original_member_name(&self.selected_paths, path, name)
    }

    /// Resolve one static Python import.
    pub fn resolve_python(&self, importer: &str, module: &str) -> Option<String> {
        self.python.resolve(&self.selected_paths, importer, module)
    }

    /// Resolve a Go package.
    pub fn resolve_go(&self, importer_path: &str, import_path: &str) -> GoImport {
        self.go_modules.resolve(to_folder(importer_path), import_path)
    }
}

/// Says whether an import stands for a module that a framework writes itself, such as `$app/navigation` of SvelteKit
/// or `#imports` of Nuxt.
fn is_framework_module(specifier: &str) -> bool {
    let first_segment = specifier.split('/').next().unwrap_or_default();
    matches!(
        first_segment,
        "$app" | "$env" | "$service-worker" | "#app" | "#imports" | "#components" | "#build" | "#head" | "~icons"
    )
}

/// Says whether a file tells the resolver about packages.
pub fn is_resolver_manifest(path: &str) -> bool {
    let file_name = to_file_name(path);
    matches!(
        file_name,
        "package.json"
            | "components.d.ts"
            | "auto-imports.d.ts"
            | "pnpm-workspace.yaml"
            | "jsconfig.json"
            | "go.mod"
            | "go.work"
            | "pyproject.toml"
            | "__init__.py"
            | "Cargo.toml"
            | "composer.json"
            | "pom.xml"
            | "settings.gradle"
            | "settings.gradle.kts"
            | "build.gradle"
            | "build.gradle.kts"
    ) || is_typescript_settings(file_name)
        || is_dotnet_manifest(file_name)
        || is_bundler_settings(file_name)
        || is_ruby_project_file(path)
        || is_swift_manifest(file_name)
}

/// Says whether a file holds TypeScript's path aliases.
pub fn is_typescript_settings(file_name: &str) -> bool {
    file_name.starts_with("tsconfig") && file_name.ends_with(".json")
}

/// Returns every path of a test's files and the texts of the files that a test takes as manifests.
#[cfg(test)]
pub(crate) fn to_selection(
    test_files: &[(&str, &str)],
    is_manifest: fn(&str) -> bool,
) -> (Vec<String>, Vec<(String, String)>) {
    let paths = test_files.iter().map(|(path, _)| (*path).to_owned()).collect();
    let manifest_files = test_files.iter().filter(|(path, _)| is_manifest(path));
    let manifest_texts = manifest_files
        .map(|(path, file_text)| ((*path).to_owned(), (*file_text).to_owned()))
        .collect();
    (paths, manifest_texts)
}

#[cfg(test)]
mod tests;
