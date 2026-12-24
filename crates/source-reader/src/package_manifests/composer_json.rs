//! Reads what a `composer.json` declares for Tech Stack: the project's requirements and the settings that decide which
//! releases fit it.

use std::collections::HashSet;

use crate::package_manifests::json_document::{JsonDocument, JsonValue};
use crate::read_result::{ComposerManifest, ComposerRequirement, PackageManifest};
use crate::repository_path::to_file_name;

/// Names the groups that declare a requirement.
pub const REQUIREMENT_GROUPS: [&str; 2] = ["require", "require-dev"];

/// Reads a `composer.json`. Returns nothing for another file and for a text that is no JSON object.
pub fn read_composer_json(manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
    if to_file_name(manifest_path) != "composer.json" {
        return None;
    }
    let json_document = JsonDocument::parse(source_text)?;
    let manifest_value = json_document.to_value().filter(|json_value| json_value.is_object())?;

    // list the requirements of both groups in line order
    let mut composer_requirements: Vec<ComposerRequirement> = REQUIREMENT_GROUPS
        .iter()
        .flat_map(|group_name| list_requirements(manifest_value, group_name))
        .collect();
    composer_requirements.sort_by_key(|composer_requirement| composer_requirement.line);

    // read the version of the platform section, which can turn PHP off with `false` and then names none
    let platform_versions = manifest_value
        .get("config")
        .and_then(|config_value| config_value.get("platform"));
    let platform_php_version =
        platform_versions.and_then(|platform_value| platform_value.get("php")?.to_string_value());
    Some(PackageManifest::Composer(Box::new(ComposerManifest {
        path: manifest_path.to_owned(),
        package_name: manifest_value.get("name").and_then(JsonValue::to_string_value),
        platform_php_version,
        has_repositories: manifest_value.get("repositories").is_some_and(has_items),
        has_test_script: manifest_value
            .get("scripts")
            .is_some_and(|scripts_value| scripts_value.get("test").is_some()),
        requires: composer_requirements,
    })))
}

/// Lists the requirements of one group in file order. Composer compares names in lower case, and the last of several
/// equal names wins. A version constraint that is no text reads as an empty one.
fn list_requirements(manifest_value: JsonValue<'_>, group_name: &str) -> Vec<ComposerRequirement> {
    let requirement_entries = manifest_value
        .get(group_name)
        .map(JsonValue::list_entries)
        .unwrap_or_default();

    // read the last entry first, so it is the one that stays
    let mut seen_names = HashSet::new();
    let mut group_requirements: Vec<ComposerRequirement> = requirement_entries
        .into_iter()
        .rev()
        .filter(|requirement_entry| seen_names.insert(requirement_entry.key.to_ascii_lowercase()))
        .map(|requirement_entry| ComposerRequirement {
            version_constraint: requirement_entry.value.to_string_value().unwrap_or_default(),
            package_name: requirement_entry.key,
            group: group_name.to_owned(),
            line: requirement_entry.line,
        })
        .collect();

    // return them in file order
    group_requirements.reverse();
    group_requirements
}

/// Says whether a list or an object has an item. The repositories of a project are either one.
fn has_items(json_value: JsonValue<'_>) -> bool {
    !json_value.list_array_values().is_empty() || !json_value.list_entries().is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads the text of a `composer.json` at the root.
    fn read_manifest(source_text: &str) -> ComposerManifest {
        match read_composer_json("composer.json", source_text) {
            Some(PackageManifest::Composer(composer_manifest)) => *composer_manifest,
            _ => panic!("no Composer manifest"),
        }
    }

    /// Writes each requirement as its name, its version constraint, its group and its line.
    fn list_requirement_texts(composer_manifest: &ComposerManifest) -> Vec<String> {
        let composer_requirements = composer_manifest.requires.iter();
        composer_requirements
            .map(|composer_requirement| {
                let ComposerRequirement {
                    package_name,
                    version_constraint,
                    group: group_name,
                    line: requirement_line,
                } = composer_requirement;
                format!("{package_name} {version_constraint} {group_name}:{requirement_line}")
            })
            .collect()
    }

    #[test]
    fn lists_each_requirement_with_its_constraint_group_and_line() {
        let composer_manifest = read_manifest(
            r#"{
  "name": "acme/shop",
  "require-dev": {
    "phpunit/phpunit": "^11.0"
  },
  "require": {
    "php": "^8.2",
    "ext-intl": "*",
    "guzzlehttp/guzzle": "^7.8 || ^8.0"
  },
  "suggest": { "acme/extra": "For more" }
}"#,
        );
        assert_eq!(composer_manifest.package_name.as_deref(), Some("acme/shop"));
        assert_eq!(
            list_requirement_texts(&composer_manifest),
            [
                "phpunit/phpunit ^11.0 require-dev:4",
                "php ^8.2 require:7",
                "ext-intl * require:8",
                "guzzlehttp/guzzle ^7.8 || ^8.0 require:9",
            ]
        );

        // expect no setting that the file leaves out
        assert_eq!(composer_manifest.platform_php_version, None);
        assert!(!composer_manifest.has_repositories && !composer_manifest.has_test_script);
    }

    #[test]
    fn reads_the_settings_that_decide_which_releases_fit() {
        let composer_manifest = read_manifest(
            r#"{
  "config": { "platform": { "php": "8.2.12", "ext-redis": "6.0" } },
  "repositories": [{ "type": "path", "url": "../kit" }],
  "scripts": { "test": ["@php artisan test"], "lint": "pint" }
}"#,
        );
        assert_eq!(composer_manifest.platform_php_version.as_deref(), Some("8.2.12"));
        assert!(composer_manifest.has_repositories && composer_manifest.has_test_script);

        // read the other forms of a setting. an empty list names no repository
        for (source_text, has_repositories) in [
            (r#"{ "repositories": { "packagist.org": false } }"#, true),
            (
                r#"{ "repositories": {}, "config": { "platform": { "php": false } } }"#,
                false,
            ),
            (r#"{ "repositories": [], "config": { "platform": [] } }"#, false),
        ] {
            let composer_manifest = read_manifest(source_text);
            assert_eq!(composer_manifest.has_repositories, has_repositories, "{source_text}");
            assert_eq!(composer_manifest.platform_php_version, None, "{source_text}");
        }
    }

    #[test]
    fn keeps_the_last_of_equal_names() {
        let composer_manifest = read_manifest(
            r#"{
  "require": { "monolog/monolog": "^1.0" },
  "require": {
    "Monolog/Monolog": "^2.0",
    "psr/log": "^3.0",
    "monolog/monolog": "^3.0",
    "acme/broken": 7
  }
}"#,
        );
        assert_eq!(
            list_requirement_texts(&composer_manifest),
            [
                "psr/log ^3.0 require:5",
                "monolog/monolog ^3.0 require:6",
                "acme/broken  require:7",
            ]
        );
    }

    #[test]
    fn refuses_another_file_and_a_text_that_is_no_object() {
        assert!(read_composer_json("composer.lock", "{}").is_none());
        for source_text in ["", "[]", "\"acme/shop\"", "{ \"require\": "] {
            assert!(
                read_composer_json("app/composer.json", source_text).is_none(),
                "{source_text}"
            );
        }
        assert!(list_requirement_texts(&read_manifest("{}")).is_empty());
        assert!(list_requirement_texts(&read_manifest(r#"{ "require": ["php"] }"#)).is_empty());
    }
}
