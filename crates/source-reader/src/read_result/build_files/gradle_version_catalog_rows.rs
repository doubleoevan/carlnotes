//! Holds the rows of a Gradle version catalog, `gradle/libs.versions.toml`, as the file writes them.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

use serde::Serialize;

/// Holds what a `gradle/libs.versions.toml` declares.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
pub struct GradleVersionCatalog {
    /// Holds the manifest's path.
    pub path: String,
    /// Lists the `[versions]` table in file order.
    pub versions: Vec<CatalogVersion>,
    /// Lists the `[libraries]` table in file order.
    pub libraries: Vec<CatalogLibrary>,
    /// Lists the `[bundles]` table in file order.
    pub bundles: Vec<CatalogBundle>,
    /// Lists the `[plugins]` table in file order.
    pub plugins: Vec<CatalogPlugin>,
}

/// Holds one entry of a catalog's `[versions]` table.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub struct CatalogVersion {
    /// Names the version.
    pub name: String,
    /// Holds the version as written.
    pub version: String,
    /// Holds the entry's line.
    pub line: usize,
}

/// Holds one entry of a catalog's `[libraries]` table.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogLibrary {
    /// Holds the entry's key, such as `jackson-databind`.
    pub alias: String,
    /// Holds the library's group.
    pub group_id: String,
    /// Holds the library's artifact.
    pub artifact_id: String,
    /// Holds a literal version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Names the `[versions]` entry that holds the version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version_ref: Option<String>,
    /// Holds the entry's line.
    pub line: usize,
}

/// Holds one entry of a catalog's `[bundles]` table.
#[derive(Debug, Eq, PartialEq, Serialize)]
pub struct CatalogBundle {
    /// Holds the entry's key.
    pub alias: String,
    /// Lists the keys of the bundle's libraries.
    pub libraries: Vec<String>,
    /// Holds the entry's line.
    pub line: usize,
}

/// Holds one entry of a catalog's `[plugins]` table.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPlugin {
    /// Holds the entry's key.
    pub alias: String,
    /// Holds the plugin's id.
    pub id: String,
    /// Holds a literal version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Names the `[versions]` entry that holds the version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version_ref: Option<String>,
    /// Holds the entry's line.
    pub line: usize,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::read_result::PackageManifest;
    use crate::read_result::build_files::tests::{to_field, to_json};

    #[test]
    fn serializes_a_version_catalog_with_the_keys_of_the_contract() {
        let to_library = |line: usize, library_version: Option<String>, version_ref: Option<String>| CatalogLibrary {
            alias: "guava".to_owned(),
            group_id: "g".to_owned(),
            artifact_id: "a".to_owned(),
            version: library_version,
            version_ref,
            line,
        };
        let to_plugin = |line: usize, plugin_version: Option<String>, version_ref: Option<String>| CatalogPlugin {
            alias: "boot".to_owned(),
            id: "com.acme.boot".to_owned(),
            version: plugin_version,
            version_ref,
            line,
        };
        let version_catalog = GradleVersionCatalog {
            path: "gradle/libs.versions.toml".to_owned(),
            versions: vec![CatalogVersion {
                name: "guava".to_owned(),
                version: "33.4.0".to_owned(),
                line: 2,
            }],
            libraries: vec![
                to_library(4, to_field("1"), None),
                to_library(5, None, to_field("guava")),
            ],
            bundles: vec![CatalogBundle {
                alias: "json".to_owned(),
                libraries: vec!["guava".to_owned()],
                line: 7,
            }],
            plugins: vec![
                to_plugin(9, to_field("3.5.0"), None),
                to_plugin(10, None, to_field("boot")),
            ],
        };
        assert_eq!(
            to_json(PackageManifest::GradleVersionCatalog(Box::new(version_catalog))),
            json!({
                "manifestKind": "gradleVersionCatalog",
                "path": "gradle/libs.versions.toml",
                "versions": [{ "name": "guava", "version": "33.4.0", "line": 2 }],
                "libraries": [
                    { "alias": "guava", "groupId": "g", "artifactId": "a", "version": "1", "line": 4 },
                    { "alias": "guava", "groupId": "g", "artifactId": "a", "versionRef": "guava", "line": 5 },
                ],
                "bundles": [{ "alias": "json", "libraries": ["guava"], "line": 7 }],
                "plugins": [
                    { "alias": "boot", "id": "com.acme.boot", "version": "3.5.0", "line": 9 },
                    { "alias": "boot", "id": "com.acme.boot", "versionRef": "boot", "line": 10 },
                ],
            })
        );
    }
}
