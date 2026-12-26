//! Holds the rows of .NET, Maven and Gradle build files as the files write them. Each kind of build file has a module.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

pub mod dotnet_build_file_rows;
pub mod gradle_build_rows;
pub mod gradle_settings_rows;
pub mod gradle_version_catalog_rows;
pub mod maven_pom_rows;

use serde::Serialize;

/// Holds a Maven property, a Gradle constant or a property that a build sets for a BOM, with its line.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub struct BuildConstant {
    /// Names the value.
    pub name: String,
    /// Holds the value as written.
    pub value: String,
    /// Holds the declaration's line.
    pub line: usize,
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::read_result::PackageManifest;
    use crate::read_result::build_files::dotnet_build_file_rows::{DotnetPackage, DotnetProperty};
    use crate::read_result::build_files::gradle_build_rows::{
        GradleBomImport, GradleCoordinate, GradleDependency, GradlePlugin,
    };
    use crate::read_result::build_files::gradle_settings_rows::GradleProject;
    use crate::read_result::build_files::gradle_version_catalog_rows::{CatalogLibrary, CatalogPlugin};
    use crate::read_result::build_files::maven_pom_rows::{
        MavenDependency, MavenParent, MavenRelocation, MavenSourceRepository,
    };

    /// Serializes a manifest the way the reader writes it in its result.
    pub(super) fn to_json(package_manifest: PackageManifest) -> Value {
        serde_json::to_value(package_manifest).unwrap()
    }

    /// Returns a field that a build file sets.
    pub(super) fn to_field(field_text: &str) -> Option<String> {
        Some(field_text.to_owned())
    }

    /// Returns a constant on a line.
    pub(super) fn to_constant(constant_name: &str, line: usize) -> BuildConstant {
        BuildConstant {
            name: constant_name.to_owned(),
            value: "1".to_owned(),
            line,
        }
    }

    #[test]
    fn leaves_out_every_field_that_a_build_file_does_not_set() {
        // serialize each kind of manifest with no row and no field
        assert_eq!(
            to_json(PackageManifest::DotnetBuildFile(Box::default())),
            json!({
                "manifestKind": "dotnetBuildFile",
                "path": "",
                "properties": [],
                "packages": [],
                "buildFileParts": [],
                "projectPaths": [],
            })
        );
        assert_eq!(
            to_json(PackageManifest::DotnetSolution(Box::default())),
            json!({ "manifestKind": "dotnetSolution", "path": "", "projectPaths": [] })
        );
        assert_eq!(
            to_json(PackageManifest::MavenPom(Box::default())),
            json!({
                "manifestKind": "mavenPom",
                "path": "",
                "modules": [],
                "properties": [],
                "dependencies": [],
                "managedDependencies": [],
            })
        );
        assert_eq!(
            to_json(PackageManifest::GradleBuild(Box::default())),
            json!({
                "manifestKind": "gradleBuild",
                "path": "",
                "dependencies": [],
                "unreadableDependencies": [],
                "managedDependencies": [],
                "plugins": [],
                "constants": [],
                "bomImports": [],
                "bomProperties": [],
            })
        );
        assert_eq!(
            to_json(PackageManifest::GradleSettings(Box::default())),
            json!({ "manifestKind": "gradleSettings", "path": "", "projects": [] })
        );
        assert_eq!(
            to_json(PackageManifest::GradleVersionCatalog(Box::default())),
            json!({
                "manifestKind": "gradleVersionCatalog",
                "path": "",
                "versions": [],
                "libraries": [],
                "bundles": [],
                "plugins": [],
            })
        );

        // serialize each row with the fields alone that every row holds
        assert_eq!(
            json!(DotnetProperty::default()),
            json!({ "name": "", "value": "", "line": 0 })
        );
        assert_eq!(
            json!(DotnetPackage::default()),
            json!({ "itemKind": "packageReference", "action": "include", "packageName": "", "line": 0 })
        );
        assert_eq!(
            json!(MavenParent::default()),
            json!({ "groupId": "", "artifactId": "", "line": 0 })
        );
        assert_eq!(
            json!(MavenDependency::default()),
            json!({ "groupId": "", "artifactId": "", "line": 0 })
        );
        assert_eq!(json!([MavenRelocation::default()]), json!([{}]));
        assert_eq!(json!([MavenSourceRepository::default()]), json!([{}]));
        assert_eq!(
            json!(GradleDependency::default()),
            json!({ "configuration": "", "line": 0 })
        );
        assert_eq!(
            json!(GradleCoordinate::default()),
            json!({ "groupId": "", "artifactId": "" })
        );
        assert_eq!(json!([GradlePlugin::default()]), json!([{ "line": 0 }]));
        assert_eq!(json!([GradleBomImport::default()]), json!([{ "line": 0 }]));
        assert_eq!(json!(GradleProject::default()), json!({ "path": "", "line": 0 }));
        assert_eq!(
            json!(CatalogLibrary::default()),
            json!({ "alias": "", "groupId": "", "artifactId": "", "line": 0 })
        );
        assert_eq!(
            json!(CatalogPlugin::default()),
            json!({ "alias": "", "id": "", "line": 0 })
        );
    }
}
