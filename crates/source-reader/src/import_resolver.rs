//! Resolves each import against the selected files.
//! Follows relative paths, workspace packages, `tsconfig` aliases, Go modules, Cargo packages, the Maven and Gradle
//! builds, the autoload rules of Composer and the projects of .NET.

// read the modules, the builds and the autoload rules of the languages with manifests of their own
pub mod cargo_packages;
pub mod composer_projects;
pub mod dotnet_projects;
pub mod go_modules;
pub mod jvm_workspaces;
pub mod rust_modules;
pub mod workspace_builds;

// resolve the paths, the aliases and the workspaces of a script
pub mod glob_pattern;
pub mod node_builtins;
pub mod path_aliases;
pub mod selected_paths;
pub mod workspaces;

use crate::import_resolver::cargo_packages::CargoPackages;
use crate::import_resolver::composer_projects::ComposerProjects;
use crate::import_resolver::dotnet_projects::{DotnetProjects, is_dotnet_manifest};
pub use crate::import_resolver::go_modules::GoImport;
use crate::import_resolver::go_modules::GoModules;
use crate::import_resolver::jvm_workspaces::list_jvm_workspaces;
use crate::import_resolver::node_builtins::is_platform_module;
use crate::import_resolver::path_aliases::PathAliases;
use crate::import_resolver::selected_paths::SelectedPaths;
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
}

impl ImportResolver {
    /// Builds the resolver from the selected paths and the manifests among them.
    pub fn new(paths: &[String], manifest_texts: &[(String, String)]) -> Self {
        let selected_paths = SelectedPaths::new(paths);
        let workspaces = Workspaces::read(manifest_texts);
        Self {
            path_aliases: PathAliases::read(manifest_texts, &workspaces, &selected_paths),
            python: PythonProjects::read(manifest_texts),
            go_modules: GoModules::read(manifest_texts, paths),
            cargo_packages: CargoPackages::read(manifest_texts, paths, &selected_paths),
            dotnet_projects: DotnetProjects::read(manifest_texts),
            jvm_workspace_builds: WorkspaceBuilds::new(&list_jvm_workspaces(manifest_texts)),
            composer_projects: ComposerProjects::read(manifest_texts),
            selected_paths,
            workspaces,
        }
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
                self.workspaces
                    .resolve(importer_folder, specifier, &self.selected_paths)
            });
        match file_path {
            Some(file_path) => ImportResolution::File(file_path),
            None if is_platform_module(specifier) || self.workspaces.declares(importer_folder, specifier) => {
                ImportResolution::Package
            }
            None => ImportResolution::Unresolved,
        }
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

/// Says whether a file tells the resolver about packages.
pub fn is_resolver_manifest(path: &str) -> bool {
    let file_name = to_file_name(path);
    matches!(
        file_name,
        "package.json"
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
mod tests {
    use super::*;

    /// Builds a resolver from files with their texts. A file that is not a manifest needs no text.
    fn to_resolver(files: &[(&str, &str)]) -> ImportResolver {
        let (paths, manifest_texts) = to_selection(files, is_resolver_manifest);
        ImportResolver::new(&paths, &manifest_texts)
    }

    /// Checks what each import of a file stands for. An empty path expects a package and `?` expects nothing.
    fn assert_imports(resolver: &ImportResolver, importer_path: &str, imports: &[(&str, &str)]) {
        for (specifier, expected_path) in imports {
            let expected_resolution = match *expected_path {
                "" => ImportResolution::Package,
                "?" => ImportResolution::Unresolved,
                file_path => ImportResolution::File(file_path.to_owned()),
            };
            assert_eq!(
                resolver.resolve(importer_path, specifier),
                expected_resolution,
                "{specifier}"
            );
        }
    }

    #[test]
    fn resolves_relative_paths() {
        let resolver = to_resolver(&[
            ("src/index.ts", ""),
            ("src/store.ts", ""),
            ("src/View.tsx", ""),
            ("src/orders/index.ts", ""),
            ("src/legacy.mjs", ""),
            ("jobs/worker.py", ""),
        ]);
        assert_imports(
            &resolver,
            "src/index.ts",
            &[
                ("./store", "src/store.ts"),
                ("./store.js", "src/store.ts"),
                ("./View.js", "src/View.tsx"),
                ("./orders", "src/orders/index.ts"),
                ("./legacy.mjs", "src/legacy.mjs"),
                ("../jobs/worker", "jobs/worker.py"),
                ("./missing", "?"),
                ("../../outside", "?"),
            ],
        );
    }

    #[test]
    fn resolves_workspace_packages() {
        let resolver = to_resolver(&[
            (
                "package.json",
                r#"{ "workspaces": ["apps/*", "packages/*", "!packages/old"] }"#,
            ),
            (
                "apps/api/package.json",
                r#"{ "name": "@acme/api", "dependencies": { "hono": "4", "@acme/ui": "workspace:*" } }"#,
            ),
            ("apps/api/index.ts", ""),
            (
                "packages/contracts/package.json",
                r#"{ "name": "@acme/contracts", "main": "./dist/index.js" }"#,
            ),
            ("packages/contracts/src/index.ts", ""),
            ("packages/contracts/src/orders.ts", ""),
            (
                "packages/ui/package.json",
                r#"{ "name": "@acme/ui", "exports": { ".": { "import": "./dist/ui.js", "source": "./lib/ui.ts" }, "./icons/*": "./lib/icons/*.tsx" } }"#,
            ),
            ("packages/ui/lib/ui.ts", ""),
            ("packages/ui/lib/icons/mug.tsx", ""),
            ("packages/old/package.json", r#"{ "name": "@acme/old" }"#),
            ("packages/old/index.ts", ""),
        ]);
        assert_imports(
            &resolver,
            "apps/api/index.ts",
            &[
                ("@acme/contracts", "packages/contracts/src/index.ts"),
                ("@acme/contracts/orders", "packages/contracts/src/orders.ts"),
                ("@acme/ui", "packages/ui/lib/ui.ts"),
                ("@acme/ui/icons/mug", "packages/ui/lib/icons/mug.tsx"),
                // an import of a declared package with no selected file stands for a package
                ("@acme/ui/icons/cup", ""),
                ("@acme/old", "?"),
                ("hono", ""),
                ("hono/jsx", ""),
                ("node:fs", ""),
                ("fs/promises", ""),
                ("bun:test", ""),
                ("left-pad", "?"),
            ],
        );
    }

    #[test]
    fn resolves_the_packages_of_a_pnpm_workspace() {
        let resolver = to_resolver(&[
            (
                "pnpm-workspace.yaml",
                "packages:\n  - 'libs/**'\n  - \"!**/fixtures/**\"\n",
            ),
            ("libs/data/store/package.json", r#"{ "name": "store" }"#),
            ("libs/data/store/index.js", ""),
            ("libs/data/fixtures/shop/package.json", r#"{ "name": "shop" }"#),
            ("libs/data/fixtures/shop/index.js", ""),
            ("libs/web/package.json", r#"{ "name": "web" }"#),
            ("libs/web/index.js", ""),
        ]);
        assert_imports(
            &resolver,
            "libs/web/index.js",
            &[("store", "libs/data/store/index.js"), ("shop", "?")],
        );
    }

    #[test]
    fn keeps_two_workspaces_apart() {
        let resolver = to_resolver(&[
            ("first/package.json", r#"{ "workspaces": ["*"] }"#),
            ("first/store/package.json", r#"{ "name": "store" }"#),
            ("first/store/index.ts", ""),
            ("second/package.json", r#"{ "workspaces": ["*"] }"#),
            ("second/store/package.json", r#"{ "name": "store" }"#),
            ("second/store/index.ts", ""),
            ("second/web/package.json", r#"{ "name": "web" }"#),
            ("second/web/index.ts", ""),
        ]);
        assert_imports(&resolver, "second/web/index.ts", &[("store", "second/store/index.ts")]);
        assert_imports(&resolver, "other/index.ts", &[("store", "?")]);
    }

    #[test]
    fn resolves_path_aliases() {
        let resolver = to_resolver(&[
            (
                "tsconfig.base.json",
                "{\n  // shared by every app\n  \"compilerOptions\": { \"baseUrl\": \".\", \"paths\": { \"@shared/*\": [\"libs/shared/*\"], },\n  },\n}",
            ),
            (
                "apps/web/tsconfig.json",
                r#"{ "extends": "../../tsconfig.base", "compilerOptions": { "strict": true } }"#,
            ),
            (
                "apps/admin/tsconfig.json",
                r#"{ "compilerOptions": { "paths": { "@/*": ["./missing/*", "./src/*"], "config": ["./src/config.ts"] } } }"#,
            ),
            (
                "apps/old/tsconfig.json",
                r#"{ "compilerOptions": { "baseUrl": "./src" } }"#,
            ),
            ("apps/web/index.ts", ""),
            ("apps/admin/src/orders/store.ts", ""),
            ("apps/admin/src/config.ts", ""),
            ("apps/old/src/orders.ts", ""),
            ("libs/shared/money.ts", ""),
        ]);
        assert_imports(
            &resolver,
            "apps/web/index.ts",
            &[("@shared/money", "libs/shared/money.ts")],
        );
        assert_imports(
            &resolver,
            "apps/admin/src/index.ts",
            &[
                ("@/orders/store", "apps/admin/src/orders/store.ts"),
                ("config", "apps/admin/src/config.ts"),
                ("@/orders/missing", "?"),
            ],
        );
        assert_imports(
            &resolver,
            "apps/old/src/index.ts",
            &[("orders", "apps/old/src/orders.ts")],
        );
    }

    #[test]
    fn expands_inherited_aliases_against_the_base_folder_that_wins() {
        // the app sets the base folder and inherits the aliases. the aliases start at the app's base folder
        let resolver = to_resolver(&[
            (
                "tsconfig.json",
                r#"{ "compilerOptions": { "paths": { "@/*": ["./shared/*"] } } }"#,
            ),
            (
                "app/tsconfig.json",
                r#"{ "extends": "../tsconfig.json", "compilerOptions": { "baseUrl": "./src" } }"#,
            ),
            ("shared/item.ts", ""),
            ("app/src/shared/item.ts", ""),
        ]);
        assert_imports(&resolver, "app/src/index.ts", &[("@/item", "app/src/shared/item.ts")]);
    }

    #[test]
    fn lets_the_importing_project_clear_the_aliases_it_inherits() {
        // the app empties `paths`. the root's alias resolves nothing in the app
        let resolver = to_resolver(&[
            (
                "tsconfig.json",
                r#"{ "compilerOptions": { "paths": { "@/*": ["./shared/*"] } } }"#,
            ),
            (
                "app/tsconfig.json",
                r#"{ "extends": "../tsconfig.json", "compilerOptions": { "paths": {} } }"#,
            ),
            ("shared/item.ts", ""),
        ]);
        assert_imports(&resolver, "app/index.ts", &[("@/item", "?")]);
        assert_imports(&resolver, "index.ts", &[("@/item", "shared/item.ts")]);
    }

    #[test]
    fn reads_a_limited_number_of_aliases_and_of_their_paths() {
        // the last alias of the first file and the last path of the second one are past the limits
        let alias_texts: Vec<String> = (0..4096)
            .map(|alias_index| format!(r#""alias{alias_index}": []"#))
            .collect();
        let many_aliases = format!(
            r#"{{ "compilerOptions": {{ "paths": {{ {}, "@/*": ["src/*"] }} }} }}"#,
            alias_texts.join(", ")
        );
        let many_paths = format!(
            r#"{{ "compilerOptions": {{ "paths": {{ "@/*": [{}"src/*"] }} }} }}"#,
            r#""missing/*", "#.repeat(64)
        );
        let import_resolver = to_resolver(&[
            (
                "tsconfig.json",
                r#"{ "compilerOptions": { "paths": { "@/*": ["missing/*", "src/*"] } } }"#,
            ),
            ("many-aliases/tsconfig.json", &many_aliases),
            ("many-aliases/src/store.ts", ""),
            ("many-paths/tsconfig.json", &many_paths),
            ("many-paths/src/store.ts", ""),
            ("src/store.ts", ""),
        ]);
        assert_imports(&import_resolver, "index.ts", &[("@/store", "src/store.ts")]);
        assert_imports(&import_resolver, "many-aliases/index.ts", &[("@/store", "?")]);
        assert_imports(&import_resolver, "many-paths/index.ts", &[("@/store", "?")]);
    }

    #[test]
    fn survives_settings_that_extend_each_other() {
        let resolver = to_resolver(&[
            ("tsconfig.json", r#"{ "extends": "./tsconfig.web.json" }"#),
            (
                "tsconfig.web.json",
                r#"{ "extends": ["./tsconfig.json"], "compilerOptions": { "paths": { "@/*": ["src/*"] } } }"#,
            ),
            ("src/store.ts", ""),
        ]);
        assert_imports(&resolver, "src/index.ts", &[("@/store", "src/store.ts")]);
    }

    #[test]
    fn reads_many_settings_files_that_all_extend_each_other() {
        // each settings file extends every other settings file. without the limits the lookups grow as a cube
        let settings_paths: Vec<String> = (0..300).map(|index| format!("tsconfig.{index}.json")).collect();
        let extended_files: Vec<String> = settings_paths.iter().map(|path| format!("\"./{path}\"")).collect();
        let settings_text = format!(
            r#"{{ "extends": [{}], "compilerOptions": {{ "paths": {{ "@/*": ["src/*"] }} }} }}"#,
            extended_files.join(",")
        );
        let mut files: Vec<(&str, &str)> = settings_paths
            .iter()
            .map(|path| (path.as_str(), settings_text.as_str()))
            .collect();

        // add the imported file and check that the aliases still resolve
        files.push(("src/store.ts", ""));
        let resolver = to_resolver(&files);
        assert_imports(&resolver, "src/index.ts", &[("@/store", "src/store.ts")]);
    }
}
