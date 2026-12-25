//! Reads the name, the entry files, the workspaces and the dependencies that a `package.json` declares.

use crate::package_manifests::json_document::{JsonDocument, JsonValue};
use crate::read_result::PackageDependencyDeclaration;

/// Names the groups that declare a dependency.
const DEPENDENCY_GROUPS: [&str; 4] = [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
];

/// Names the fields that point at a package's entry file. The source is first, then the types, then the built file.
const ENTRY_FIELDS: [&str; 5] = ["source", "types", "typings", "module", "main"];

/// Limits how deep the conditions of one export nest.
const MAXIMUM_CONDITION_DEPTH: usize = 8;

/// Holds one parsed `package.json`.
#[derive(Debug, Default)]
pub struct PackageJson {
    /// Holds the package's name.
    pub name: Option<String>,
    /// Lists the entry files in the order that the files are tried.
    pub entry_paths: Vec<String>,
    /// Lists each export with the files that the export can stand for.
    pub package_exports: Vec<PackageExport>,
    /// Lists each private import, such as `#lib/*`, with the files that the import can stand for.
    pub private_imports: Vec<PackageExport>,
    /// Lists the globs that name the workspaces below this folder.
    pub workspace_globs: Vec<String>,
    /// Lists each declared dependency with its line.
    pub requires: Vec<PackageDependencyDeclaration>,
}

/// Holds one export of a package.
#[derive(Debug, Eq, PartialEq)]
pub struct PackageExport {
    /// Holds the exported path, such as `.` or `./icons/*`.
    pub pattern: String,
    /// Lists the files that the export's conditions name, in file order.
    pub file_paths: Vec<String>,
}

impl PackageJson {
    /// Reads a manifest. Returns nothing if the manifest is not a JSON object.
    pub fn parse(text: &str) -> Option<Self> {
        let json_document = JsonDocument::parse(text)?;
        let manifest = json_document.to_value()?;
        if !text.trim_start_matches('\u{feff}').trim_start().starts_with('{') {
            return None;
        }

        // read the workspace globs. npm and bun list the globs. yarn can nest the globs under `packages`
        let workspace_globs = manifest
            .get("workspaces")
            .map(|workspaces| workspaces.get("packages").unwrap_or(workspaces).list_strings());
        Some(Self {
            name: manifest.get("name").and_then(JsonValue::to_string_value),
            entry_paths: ENTRY_FIELDS
                .iter()
                .filter_map(|field_name| manifest.get(field_name)?.to_string_value())
                .collect(),
            package_exports: manifest.get("exports").map(list_package_exports).unwrap_or_default(),
            private_imports: manifest.get("imports").map(list_private_imports).unwrap_or_default(),
            workspace_globs: workspace_globs.unwrap_or_default(),
            requires: list_requires(manifest),
        })
    }
}

/// Lists a manifest's exports.
fn list_package_exports(exports: JsonValue<'_>) -> Vec<PackageExport> {
    // find the exported paths. an object without paths holds the conditions of the package itself
    let path_entries: Vec<_> = exports
        .list_entries()
        .into_iter()
        .filter(|entry| entry.key.starts_with('.'))
        .collect();
    if path_entries.is_empty() {
        return vec![PackageExport {
            pattern: ".".to_owned(),
            file_paths: list_condition_paths(exports),
        }];
    }
    path_entries
        .into_iter()
        .map(|entry| PackageExport {
            pattern: entry.key,
            file_paths: list_condition_paths(entry.value),
        })
        .collect()
}

/// Lists a manifest's private imports. Their names start with `#`.
fn list_private_imports(imports: JsonValue<'_>) -> Vec<PackageExport> {
    imports
        .list_entries()
        .into_iter()
        .filter(|entry| entry.key.starts_with('#'))
        .map(|entry| PackageExport {
            pattern: entry.key,
            file_paths: list_condition_paths(entry.value),
        })
        .collect()
}

/// Lists every file that an export's conditions name, in file order.
fn list_condition_paths(export_value: JsonValue<'_>) -> Vec<String> {
    let mut file_paths = Vec::new();
    let mut unread_values = vec![(export_value, 0)];
    while let Some((value, depth)) = unread_values.pop() {
        // keep a string as a file and stop at the depth limit
        if let Some(file_path) = value.to_string_value() {
            file_paths.push(file_path);
            continue;
        }
        if depth == MAXIMUM_CONDITION_DEPTH {
            continue;
        }

        // push the inner values in reverse. the last value pushed is read first
        let mut inner_values = value.list_array_values();
        inner_values.extend(value.list_entries().into_iter().map(|entry| entry.value));
        unread_values.extend(
            inner_values
                .into_iter()
                .rev()
                .map(|inner_value| (inner_value, depth + 1)),
        );
    }
    file_paths
}

/// Lists each dependency of every group with its line.
fn list_requires(manifest: JsonValue<'_>) -> Vec<PackageDependencyDeclaration> {
    let mut requires: Vec<PackageDependencyDeclaration> = manifest
        .list_entries()
        .into_iter()
        // keep only the dependency groups
        .filter(|group| DEPENDENCY_GROUPS.contains(&group.key.as_str()))
        .flat_map(|group| {
            group
                .value
                .list_entries()
                .into_iter()
                .map(move |dependency| PackageDependencyDeclaration {
                    package_name: dependency.key,
                    group: group.key.clone(),
                    line: dependency.line,
                })
        })
        .collect();
    requires.sort_by_key(|require| require.line);
    requires
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_each_dependency_with_its_group_and_line() {
        let manifest = PackageJson::parse(
            "{\n  \"name\": \"@acme/api\",\n  \"overrides\": { \"hono\": \"1\" },\n  \"dependencies\": {\n    \"hono\": \"4\"\n  \
             },\n  \"devDependencies\": { \"typescript\": \"5\" }\n}",
        )
        .unwrap();
        assert_eq!(manifest.name.as_deref(), Some("@acme/api"));
        assert_eq!(
            manifest
                .requires
                .iter()
                .map(|require| (require.package_name.as_str(), require.group.as_str(), require.line))
                .collect::<Vec<_>>(),
            [("hono", "dependencies", 5), ("typescript", "devDependencies", 7)]
        );
    }

    #[test]
    fn reads_exports_in_every_form() {
        let to_exports = |exports: &str| {
            PackageJson::parse(&format!("{{ \"exports\": {exports} }}"))
                .unwrap()
                // pair each pattern with its files
                .package_exports
                .into_iter()
                .map(|package_export| (package_export.pattern, package_export.file_paths.join(" ")))
                .collect::<Vec<_>>()
        };

        // check a single file, then conditions, then paths
        assert_eq!(
            to_exports("\"./index.ts\""),
            [(".".to_owned(), "./index.ts".to_owned())]
        );
        assert_eq!(
            to_exports(
                "{ \"import\": { \"types\": \"./a.d.ts\", \"default\": \"./a.js\" }, \"require\": \"./a.cjs\" }"
            ),
            [(".".to_owned(), "./a.d.ts ./a.js ./a.cjs".to_owned())]
        );
        assert_eq!(
            to_exports("{ \"./icons/*\": [\"./src/icons/*.tsx\", \"./dist/*.js\"], \"./private\": null }"),
            [
                ("./icons/*".to_owned(), "./src/icons/*.tsx ./dist/*.js".to_owned()),
                ("./private".to_owned(), String::new())
            ]
        );
    }

    #[test]
    fn reads_workspaces_in_both_forms() {
        for workspaces in ["[\"packages/*\"]", "{ \"packages\": [\"packages/*\"] }"] {
            let manifest = PackageJson::parse(&format!("{{ \"workspaces\": {workspaces} }}")).unwrap();
            assert_eq!(manifest.workspace_globs, ["packages/*"]);
        }
    }

    #[test]
    fn refuses_a_manifest_that_is_no_object() {
        assert!(PackageJson::parse("[]").is_none());
        assert!(PackageJson::parse("{").is_none());
    }
}
