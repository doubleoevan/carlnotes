//! Holds the rows of a `build.gradle` or a `build.gradle.kts` as the file writes them.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

use serde::Serialize;

use crate::read_result::build_files::BuildConstant;

/// Holds what a `build.gradle` or a `build.gradle.kts` declares. Both files give the same rows.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleBuild {
    /// Holds the manifest's path.
    pub path: String,
    /// Lists the dependencies that the file names with a literal.
    pub dependencies: Vec<GradleDependency>,
    /// Lists the dependencies whose coordinate the file computes.
    pub unreadable_dependencies: Vec<UnreadableDependency>,
    /// Lists the versions that the file sets for dependencies that name none.
    pub managed_dependencies: Vec<GradleManagedDependency>,
    /// Lists the plugins of the `plugins` block and of each `apply` statement.
    pub plugins: Vec<GradlePlugin>,
    /// Lists the constants that hold a text.
    pub constants: Vec<BuildConstant>,
    /// Lists the BOMs that the Spring dependency management plugin imports, in file order.
    pub bom_imports: Vec<GradleBomImport>,
    /// Lists the properties that the file sets for the imported BOMs.
    pub bom_properties: Vec<BuildConstant>,
    /// Holds the Java release that the project builds for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub java_release: Option<JavaRelease>,
}

/// Holds one dependency of a Gradle build file. One of the coordinate, the project path, the catalog accessor and
/// the Spring Boot BOM says what the dependency names.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleDependency {
    /// Names the configuration, such as `implementation`.
    pub configuration: String,
    /// Holds the line of what the dependency names.
    pub line: usize,
    /// Says whether the dependency is a platform.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<GradlePlatform>,
    /// Holds a literal coordinate.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coordinate: Option<GradleCoordinate>,
    /// Holds the path of another project of the build, such as `:core`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_path: Option<String>,
    /// Holds a version catalog accessor without `libs.`, such as `jackson.databind`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_accessor: Option<String>,
    /// Says whether the dependency is Spring Boot's BOM at the plugin's version.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_spring_boot_bom: bool,
    /// Names the projects that an `allprojects` or a `subprojects` block declares the dependency for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applies_to: Option<GradleProjectGroup>,
}

/// Names the two kinds of platform dependency.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GradlePlatform {
    /// Recommends the platform's versions.
    Platform,
    /// Forces the platform's versions.
    EnforcedPlatform,
}

/// Names the projects that a block of a root build file declares for.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GradleProjectGroup {
    /// Covers the root project and every project below it.
    Allprojects,
    /// Covers every project below the root project.
    Subprojects,
}

/// Holds a literal coordinate of a Gradle dependency.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleCoordinate {
    /// Holds the group.
    pub group_id: String,
    /// Holds the artifact.
    pub artifact_id: String,
    /// Holds the version as written. A reference such as `$jacksonVersion` stays a reference.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

/// Holds a dependency whose coordinate a Gradle build file computes.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub struct UnreadableDependency {
    /// Names the configuration.
    pub configuration: String,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Holds a version that a Gradle build file sets for a dependency that names none. The coordinate or the catalog
/// accessor says which dependency.
#[derive(Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleManagedDependency {
    /// Names the block that sets the version.
    pub source: ManagedVersionSource,
    /// Names the configuration that a constraint is on. The dependency management plugin sets a version for all of
    /// them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub configuration: Option<String>,
    /// Holds a literal coordinate.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coordinate: Option<GradleCoordinate>,
    /// Holds a version catalog accessor without `libs.`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_accessor: Option<String>,
    /// Names the projects that an `allprojects` or a `subprojects` block sets the version for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applies_to: Option<GradleProjectGroup>,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Names the blocks that set versions for dependencies that name none.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ManagedVersionSource {
    /// Names the `constraints` block of a `dependencies` block.
    Constraint,
    /// Names the `dependencies` block of the Spring dependency management plugin.
    DependencyManagement,
}

/// Holds one plugin that a build file loads or applies.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradlePlugin {
    /// Holds the plugin's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Holds a version catalog accessor without `libs.plugins.`, such as `spring.boot`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_accessor: Option<String>,
    /// Holds the version as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Names the projects that an `allprojects` or a `subprojects` block applies the plugin to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applies_to: Option<GradleProjectGroup>,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Holds one BOM that the Spring dependency management plugin imports. An import with a line alone is computed.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleBomImport {
    /// Holds the BOM's coordinate as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coordinate: Option<String>,
    /// Holds a version catalog accessor without `libs.`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog_accessor: Option<String>,
    /// Says whether the import is Spring Boot's BOM at the plugin's version.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_spring_boot_bom: bool,
    /// Names the projects that an `allprojects` or a `subprojects` block imports the BOM for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applies_to: Option<GradleProjectGroup>,
    /// Holds the declaration's line.
    pub line: usize,
}

/// Holds the Java release that a Gradle project builds for.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub struct JavaRelease {
    /// Holds the release, such as `21` or `8`.
    pub value: String,
    /// Names the setting that the release comes from.
    pub source: JavaReleaseSource,
    /// Holds the setting's line.
    pub line: usize,
}

/// Names the settings that a Java release comes from. The reader prefers an earlier setting to a later setting.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum JavaReleaseSource {
    /// Reads `java.toolchain.languageVersion`.
    JavaToolchain,
    /// Reads `kotlin.jvmToolchain`.
    KotlinToolchain,
    /// Reads `sourceCompatibility`.
    SourceCompatibility,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::read_result::PackageManifest;
    use crate::read_result::build_files::tests::{to_constant, to_field, to_json};

    #[test]
    fn serializes_a_gradle_build_with_the_keys_of_the_contract() {
        let to_dependency = |line: usize, gradle_dependency: GradleDependency| GradleDependency {
            configuration: "api".to_owned(),
            line,
            ..gradle_dependency
        };
        let to_coordinate = || GradleCoordinate {
            group_id: "g".to_owned(),
            artifact_id: "a".to_owned(),
            version: to_field("$v"),
        };
        let gradle_build = GradleBuild {
            path: "build.gradle.kts".to_owned(),
            dependencies: vec![
                to_dependency(
                    1,
                    GradleDependency {
                        platform: Some(GradlePlatform::EnforcedPlatform),
                        coordinate: Some(to_coordinate()),
                        applies_to: Some(GradleProjectGroup::Subprojects),
                        ..GradleDependency::default()
                    },
                ),
                to_dependency(
                    2,
                    GradleDependency {
                        platform: Some(GradlePlatform::Platform),
                        is_spring_boot_bom: true,
                        applies_to: Some(GradleProjectGroup::Allprojects),
                        ..GradleDependency::default()
                    },
                ),
                to_dependency(
                    3,
                    GradleDependency {
                        project_path: to_field(":core"),
                        ..GradleDependency::default()
                    },
                ),
                to_dependency(
                    4,
                    GradleDependency {
                        catalog_accessor: to_field("jackson.databind"),
                        ..GradleDependency::default()
                    },
                ),
            ],
            unreadable_dependencies: vec![UnreadableDependency {
                configuration: "api".to_owned(),
                line: 5,
            }],
            managed_dependencies: vec![
                GradleManagedDependency {
                    source: ManagedVersionSource::Constraint,
                    configuration: to_field("api"),
                    coordinate: Some(to_coordinate()),
                    catalog_accessor: None,
                    applies_to: Some(GradleProjectGroup::Allprojects),
                    line: 14,
                },
                GradleManagedDependency {
                    source: ManagedVersionSource::DependencyManagement,
                    configuration: None,
                    coordinate: None,
                    catalog_accessor: to_field("jackson.databind"),
                    applies_to: None,
                    line: 15,
                },
            ],
            plugins: vec![
                GradlePlugin {
                    id: to_field("x"),
                    version: to_field("1"),
                    applies_to: Some(GradleProjectGroup::Subprojects),
                    line: 6,
                    ..GradlePlugin::default()
                },
                GradlePlugin {
                    catalog_accessor: to_field("spring.boot"),
                    line: 7,
                    ..GradlePlugin::default()
                },
            ],
            constants: vec![to_constant("v", 8)],
            bom_imports: vec![
                GradleBomImport {
                    coordinate: to_field("g:bom:1"),
                    line: 9,
                    ..GradleBomImport::default()
                },
                GradleBomImport {
                    catalog_accessor: to_field("spring.cloud.bom"),
                    line: 10,
                    ..GradleBomImport::default()
                },
                GradleBomImport {
                    is_spring_boot_bom: true,
                    applies_to: Some(GradleProjectGroup::Subprojects),
                    line: 11,
                    ..GradleBomImport::default()
                },
            ],
            bom_properties: vec![to_constant("p", 12)],
            java_release: Some(JavaRelease {
                value: "21".to_owned(),
                source: JavaReleaseSource::JavaToolchain,
                line: 13,
            }),
        };
        let coordinate_json = json!({ "groupId": "g", "artifactId": "a", "version": "$v" });
        assert_eq!(
            to_json(PackageManifest::GradleBuild(Box::new(gradle_build))),
            json!({
                "manifestKind": "gradleBuild",
                "path": "build.gradle.kts",
                "dependencies": [
                    {
                        "configuration": "api",
                        "line": 1,
                        "platform": "enforcedPlatform",
                        "coordinate": coordinate_json,
                        "appliesTo": "subprojects",
                    },
                    {
                        "configuration": "api",
                        "line": 2,
                        "platform": "platform",
                        "isSpringBootBom": true,
                        "appliesTo": "allprojects",
                    },
                    { "configuration": "api", "line": 3, "projectPath": ":core" },
                    { "configuration": "api", "line": 4, "catalogAccessor": "jackson.databind" },
                ],
                "unreadableDependencies": [{ "configuration": "api", "line": 5 }],
                "managedDependencies": [
                    {
                        "source": "constraint",
                        "configuration": "api",
                        "coordinate": coordinate_json,
                        "appliesTo": "allprojects",
                        "line": 14,
                    },
                    { "source": "dependencyManagement", "catalogAccessor": "jackson.databind", "line": 15 },
                ],
                "plugins": [
                    { "id": "x", "version": "1", "appliesTo": "subprojects", "line": 6 },
                    { "catalogAccessor": "spring.boot", "line": 7 },
                ],
                "constants": [{ "name": "v", "value": "1", "line": 8 }],
                "bomImports": [
                    { "coordinate": "g:bom:1", "line": 9 },
                    { "catalogAccessor": "spring.cloud.bom", "line": 10 },
                    { "isSpringBootBom": true, "appliesTo": "subprojects", "line": 11 },
                ],
                "bomProperties": [{ "name": "p", "value": "1", "line": 12 }],
                "javaRelease": { "value": "21", "source": "javaToolchain", "line": 13 },
            })
        );
        assert_eq!(
            json!([
                JavaReleaseSource::KotlinToolchain,
                JavaReleaseSource::SourceCompatibility
            ]),
            json!(["kotlinToolchain", "sourceCompatibility"])
        );
    }
}
