//! Reads what a package manifest or a build file declares.

use super::FileReader;
use crate::package_manifests::composer_json::read_composer_json;
use crate::package_manifests::go_mod::{read_go_mod, read_go_work};
use crate::package_manifests::gradle_build::read_gradle_build;
use crate::package_manifests::gradle_settings::read_gradle_settings;
use crate::package_manifests::gradle_version_catalog::read_gradle_version_catalog;
use crate::package_manifests::maven_pom::read_maven_pom;
use crate::package_manifests::package_json::PackageJson;
use crate::python_syntax::manifests::python_manifest;
use crate::read_result::PackageManifest;
use crate::repository_path::to_file_name;
use crate::ruby_syntax::gem_manifests::read_gem_manifest;
use crate::rust_syntax::manifests::cargo_manifest;

impl FileReader {
    /// Reads what a file declares as a manifest or as a build file, or nothing for any other file.
    pub(super) fn read_manifest(&self, manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
        let package_manifest = self
            .should_read_packages
            .then(|| self.read_package_manifest(manifest_path, source_text));

        // read the rows of a Ruby, PHP, .NET, Maven or Gradle build file only for a kind that uses them
        let build_file = self.should_read_build_files.then(|| {
            let dotnet_projects = &self.import_resolver.dotnet_projects;
            read_jvm_build_file(manifest_path, source_text)
                .or_else(|| read_composer_json(manifest_path, source_text))
                .or_else(|| self.read_bundler_manifest(manifest_path, source_text))
                .or_else(|| dotnet_projects.take_manifest(manifest_path))
        });

        // no file is both a manifest and a build file
        package_manifest.flatten().or(build_file.flatten())
    }

    /// Reads what a manifest declares or nothing if the file is not a manifest.
    fn read_package_manifest(&self, manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
        match to_file_name(manifest_path) {
            "package.json" => PackageJson::parse(source_text).map(|package_json| PackageManifest::PackageJson {
                path: manifest_path.to_owned(),
                requires: package_json.requires,
            }),
            "go.mod" => Some(read_go_mod(manifest_path, source_text)),
            "go.work" => Some(read_go_work(manifest_path, source_text)),
            // the resolver already read every `Cargo.toml` with its workspace root
            "Cargo.toml" => cargo_manifest(manifest_path, &self.import_resolver),
            _ => python_manifest(manifest_path, source_text),
        }
    }

    /// Reads the gems that a file declares or nothing if Bundler does not read the file or the file is past a limit.
    fn read_bundler_manifest(&self, manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
        let ruby_projects = &self.import_resolver.ruby_projects;
        let has_gem_rows = ruby_projects.is_gem_list(manifest_path) && !ruby_projects.is_unread_manifest(manifest_path);
        has_gem_rows.then(|| PackageManifest::Bundler(Box::new(read_gem_manifest(manifest_path, source_text))))
    }
}

/// Reads what a Maven or Gradle build file declares or nothing if the file is no build file.
fn read_jvm_build_file(manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
    match to_file_name(manifest_path) {
        "pom.xml" => read_maven_pom(manifest_path, source_text),
        "build.gradle" | "build.gradle.kts" => read_gradle_build(manifest_path, source_text),
        "settings.gradle" | "settings.gradle.kts" => read_gradle_settings(manifest_path, source_text),
        "libs.versions.toml" => read_gradle_version_catalog(manifest_path, source_text),
        _ => None,
    }
}
