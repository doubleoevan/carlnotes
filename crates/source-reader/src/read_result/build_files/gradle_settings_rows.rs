//! Holds the rows of a `settings.gradle` or a `settings.gradle.kts` as the file writes them.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

use serde::Serialize;

/// Holds what a `settings.gradle` or a `settings.gradle.kts` declares.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GradleSettings {
    /// Holds the manifest's path.
    pub path: String,
    /// Holds the root project's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root_project_name: Option<String>,
    /// Lists the included projects in file order.
    pub projects: Vec<GradleProject>,
}

/// Holds one project that a settings file includes.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
pub struct GradleProject {
    /// Holds the project's path, such as `:services:worker`.
    pub path: String,
    /// Holds the project's folder as written, relative to the settings file, if the file sets one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// Holds the line of the include.
    pub line: usize,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::read_result::PackageManifest;
    use crate::read_result::build_files::tests::{to_field, to_json};

    #[test]
    fn serializes_gradle_settings_with_the_keys_of_the_contract() {
        let gradle_settings = GradleSettings {
            path: "settings.gradle".to_owned(),
            root_project_name: to_field("acme"),
            projects: vec![
                GradleProject {
                    path: ":api".to_owned(),
                    folder: to_field("services/api"),
                    line: 2,
                },
                GradleProject {
                    path: ":core".to_owned(),
                    folder: None,
                    line: 3,
                },
            ],
        };
        assert_eq!(
            to_json(PackageManifest::GradleSettings(Box::new(gradle_settings))),
            json!({
                "manifestKind": "gradleSettings",
                "path": "settings.gradle",
                "rootProjectName": "acme",
                "projects": [{ "path": ":api", "folder": "services/api", "line": 2 }, { "path": ":core", "line": 3 }],
            })
        );
    }
}
