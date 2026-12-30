//! Holds the declarations of one package manifest as the source reader writes them.

use serde::Serialize;

use crate::import_resolver::cargo_packages::CargoDependency;
use crate::read_result::build_files::dotnet_build_file_rows::{DotnetBuildFile, DotnetSolution};
use crate::read_result::build_files::gradle_build_rows::GradleBuild;
use crate::read_result::build_files::gradle_settings_rows::GradleSettings;
use crate::read_result::build_files::gradle_version_catalog_rows::GradleVersionCatalog;
use crate::read_result::build_files::maven_pom_rows::MavenPom;
use crate::read_result::gem_manifest::GemManifest;

/// Holds one manifest's declarations with their lines.
#[derive(Debug, Serialize)]
#[serde(tag = "manifestKind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum PackageManifest {
    /// Read Podfile calls without evaluating Ruby.
    Podfile {
        /// Locate the original Ruby declarations.
        path: String,
        /// Retain literal dependencies from public sources.
        pods: Vec<crate::ruby_syntax::gem_manifests::podfile::PodDeclaration>,
        /// Signal unsupported sources and computed declarations.
        is_incomplete: bool,
    },
    /// Preserve declarations without executing any SwiftPM or Xcode code.
    Swift {
        /// Identify the governing manifest.
        path: String,
        /// Retain exact source lines, constraints, products and target paths.
        package: Box<crate::package_manifests::swift_package::SwiftPackage>,
    },
    /// Preserve target membership and package product assignments for both project formats.
    Xcode {
        /// Identify the project.
        path: String,
        /// Keep file paths relative to the repository.
        project: Box<crate::package_manifests::xcode_project::XcodeProject>,
    },
    /// Holds direct dependencies from Python manifests and requirements files.
    Python {
        /// Locate declarations in the selected file.
        path: String,
        /// List dependency names and their original lines.
        requires: Vec<PackageDependencyDeclaration>,
    },
    /// Record JavaScript dependencies.
    PackageJson {
        /// Holds the manifest's path.
        path: String,
        /// Lists the declared dependencies.
        requires: Vec<PackageDependencyDeclaration>,
    },
    /// Holds a `go.mod`.
    GoMod {
        /// Holds the manifest's path.
        path: String,
        /// Holds the module's own path.
        #[serde(skip_serializing_if = "Option::is_none")]
        module_path: Option<String>,
        /// Holds the `go` line's version.
        #[serde(skip_serializing_if = "Option::is_none")]
        go_version: Option<String>,
        /// Holds the `toolchain` line's name.
        #[serde(skip_serializing_if = "Option::is_none")]
        toolchain: Option<String>,
        /// Lists the required modules.
        requires: Vec<GoRequire>,
        /// Lists the replaced modules.
        replaces: Vec<GoReplace>,
    },
    /// Holds a `go.work`.
    GoWork {
        /// Holds the manifest's path.
        path: String,
        /// Holds the `go` line's version.
        #[serde(skip_serializing_if = "Option::is_none")]
        go_version: Option<String>,
        /// Holds the `toolchain` line's name.
        #[serde(skip_serializing_if = "Option::is_none")]
        toolchain: Option<String>,
        /// Lists the module folders relative to the repository.
        uses: Vec<String>,
    },
    /// Holds a `Cargo.toml` with what its workspace root adds to it.
    Cargo {
        /// Holds the manifest's path.
        path: String,
        /// Holds the package's name. A virtual workspace root names no package.
        #[serde(skip_serializing_if = "Option::is_none")]
        package_name: Option<String>,
        /// Holds the manifest of the workspace root that the package belongs to.
        #[serde(skip_serializing_if = "Option::is_none")]
        workspace_path: Option<String>,
        /// Holds the earliest Rust version that the package promises to build on.
        #[serde(skip_serializing_if = "Option::is_none")]
        rust_version: Option<String>,
        /// Lists the selected files that the package's targets start from.
        root_paths: Vec<String>,
        /// Counts the selected Rust files that the package owns.
        source_file_count: usize,
        /// Marks a package with a selected library root.
        has_library: bool,
        /// Marks a package that a registry can receive.
        is_publishable: bool,
        /// Lists the crates that a patch or replace table takes from another source.
        patched_package_names: Vec<String>,
        /// Lists the dependency declarations in line order, each resolved through the workspace root.
        requires: Vec<CargoDependency>,
    },
    /// Holds a `composer.json`. The larger rows are in a box, so a manifest stays small for every other file.
    Composer(Box<ComposerManifest>),
    /// Holds a `Gemfile`, a `gems.rb` or a gemspec.
    Bundler(Box<GemManifest>),
    /// Holds a `.csproj`, a file that projects import or a `packages.config`.
    DotnetBuildFile(Box<DotnetBuildFile>),
    /// Holds a `.sln` or a `.slnx`.
    DotnetSolution(Box<DotnetSolution>),
    /// Holds a `pom.xml`.
    MavenPom(Box<MavenPom>),
    /// Holds a `build.gradle` or a `build.gradle.kts`.
    GradleBuild(Box<GradleBuild>),
    /// Holds a `settings.gradle` or a `settings.gradle.kts`.
    GradleSettings(Box<GradleSettings>),
    /// Holds a `gradle/libs.versions.toml`.
    GradleVersionCatalog(Box<GradleVersionCatalog>),
}

/// Identify a dependency in a Python or JavaScript manifest.
#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageDependencyDeclaration {
    /// Names the package.
    pub package_name: String,
    /// Names the dependency group.
    pub group: String,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Holds what a `composer.json` declares for Tech Stack.
#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerManifest {
    /// Holds the manifest's path.
    pub path: String,
    /// Holds the project's own name as the file writes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package_name: Option<String>,
    /// Holds the PHP version that the file tells Composer to choose releases for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform_php_version: Option<String>,
    /// Says whether the file lists repositories. Packagist is then not the only source of a package.
    pub has_repositories: bool,
    /// Says whether the file has a `test` script.
    pub has_test_script: bool,
    /// Lists the requirements in line order. PHP and its extensions are among them.
    pub requires: Vec<ComposerRequirement>,
}

/// Holds one requirement of a `composer.json`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposerRequirement {
    /// Names the package, PHP or an extension as the file writes it.
    pub package_name: String,
    /// Holds the constraint for the version.
    pub version_constraint: String,
    /// Names the group: `require` or `require-dev`.
    pub group: String,
    /// Holds the requirement's line.
    pub line: usize,
}

/// Holds one required module of a `go.mod`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoRequire {
    /// Holds the module path.
    pub package_name: String,
    /// Holds the required version.
    pub version: String,
    /// Marks a module that only other modules need.
    pub indirect: bool,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Holds one replaced module of a `go.mod`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoReplace {
    /// Holds the replaced module path.
    pub package_name: String,
    /// Holds the replaced version. Holds nothing if every version is replaced.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Holds the module path or the local folder that replaces the module.
    pub replacement: String,
    /// Holds the replacement's version. A local folder has no version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replacement_version: Option<String>,
    /// Holds the declaration's line.
    pub line: usize,
}
