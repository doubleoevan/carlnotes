//! Holds the rows of a `pom.xml` as the file writes them.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

use serde::Serialize;

use crate::read_result::build_files::BuildConstant;

/// Holds what a `pom.xml` declares. Nothing is inherited, interpolated or imported.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MavenPom {
    /// Holds the manifest's path.
    pub path: String,
    /// Holds the project's own group.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    /// Holds the project's own artifact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact_id: Option<String>,
    /// Holds the project's own version as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Holds the packaging, such as `pom` or `jar`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub packaging: Option<String>,
    /// Holds the parent POM's coordinate.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<MavenParent>,
    /// Lists the module folders as written.
    pub modules: Vec<String>,
    /// Lists the properties in file order.
    pub properties: Vec<BuildConstant>,
    /// Lists the project's dependencies.
    pub dependencies: Vec<MavenDependency>,
    /// Lists the entries of the project's dependency management.
    pub managed_dependencies: Vec<MavenDependency>,
    /// Says where a published POM moved its artifact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relocation: Option<MavenRelocation>,
    /// Says where the artifact's source lives.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_repository: Option<MavenSourceRepository>,
}

/// Holds the parent that a `pom.xml` names.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MavenParent {
    /// Holds the parent's group.
    pub group_id: String,
    /// Holds the parent's artifact.
    pub artifact_id: String,
    /// Holds the parent's version as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Holds the path to the parent's POM as written. An empty path says that the parent is outside the repository.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub relative_path: Option<String>,
    /// Holds the line of the `<parent>` tag.
    pub line: usize,
}

/// Holds one dependency of a `pom.xml`.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MavenDependency {
    /// Holds the dependency's group.
    pub group_id: String,
    /// Holds the dependency's artifact.
    pub artifact_id: String,
    /// Holds the version as written. A property such as `${jackson.version}` stays a property.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Holds the scope, such as `test` or `import`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    /// Holds the type, such as `pom`.
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub dependency_type: Option<String>,
    /// Holds the classifier.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub classifier: Option<String>,
    /// Says whether the dependency is optional.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_optional: bool,
    /// Holds the line of the `<dependency>` tag.
    pub line: usize,
}

/// Holds the coordinate that a published POM moved its artifact to. A part that the POM leaves out stays the same.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MavenRelocation {
    /// Holds the new group.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    /// Holds the new artifact.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact_id: Option<String>,
    /// Holds the new version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

/// Holds the `<scm>` section of a `pom.xml`.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
pub struct MavenSourceRepository {
    /// Holds the repository's page.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// Holds the repository's read address.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<String>,
    /// Holds the tag of this version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::read_result::PackageManifest;
    use crate::read_result::build_files::tests::{to_constant, to_field, to_json};

    #[test]
    fn serializes_a_pom_with_the_keys_of_the_contract() {
        let to_dependency = |line: usize| MavenDependency {
            group_id: "g".to_owned(),
            artifact_id: "a".to_owned(),
            version: to_field("${v}"),
            scope: to_field("import"),
            dependency_type: to_field("pom"),
            classifier: to_field("tests"),
            is_optional: true,
            line,
        };
        let maven_pom = MavenPom {
            path: "pom.xml".to_owned(),
            group_id: to_field("g"),
            artifact_id: to_field("a"),
            version: to_field("1"),
            packaging: to_field("pom"),
            parent: Some(MavenParent {
                group_id: "pg".to_owned(),
                artifact_id: "pa".to_owned(),
                version: to_field("2"),
                relative_path: to_field("../pom.xml"),
                line: 2,
            }),
            modules: vec!["api".to_owned()],
            properties: vec![to_constant("v", 3)],
            dependencies: vec![to_dependency(5)],
            managed_dependencies: vec![to_dependency(4)],
            relocation: Some(MavenRelocation {
                group_id: to_field("ng"),
                artifact_id: to_field("na"),
                version: to_field("3"),
            }),
            source_repository: Some(MavenSourceRepository {
                url: to_field("u"),
                connection: to_field("c"),
                tag: to_field("t"),
            }),
        };
        let to_dependency_json = |line: usize| {
            json!({
                "groupId": "g",
                "artifactId": "a",
                "version": "${v}",
                "scope": "import",
                "type": "pom",
                "classifier": "tests",
                "isOptional": true,
                "line": line,
            })
        };
        assert_eq!(
            to_json(PackageManifest::MavenPom(Box::new(maven_pom))),
            json!({
                "manifestKind": "mavenPom",
                "path": "pom.xml",
                "groupId": "g",
                "artifactId": "a",
                "version": "1",
                "packaging": "pom",
                "parent": {
                    "groupId": "pg",
                    "artifactId": "pa",
                    "version": "2",
                    "relativePath": "../pom.xml",
                    "line": 2,
                },
                "modules": ["api"],
                "properties": [{ "name": "v", "value": "1", "line": 3 }],
                "dependencies": [to_dependency_json(5)],
                "managedDependencies": [to_dependency_json(4)],
                "relocation": { "groupId": "ng", "artifactId": "na", "version": "3" },
                "sourceRepository": { "url": "u", "connection": "c", "tag": "t" },
            })
        );
    }
}
