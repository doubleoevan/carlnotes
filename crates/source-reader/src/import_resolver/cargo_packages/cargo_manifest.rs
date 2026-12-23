//! Reads one `Cargo.toml` as data: its package, its workspace table, its targets and its dependencies.

use std::collections::BTreeSet;

use toml::Spanned;
use toml::de::{DeTable, DeValue};

use super::{CargoPackage, DeclaredDependency, DeclaredPackage, to_code_name};
use crate::repository_path::{join_path, to_folder};

/// Lists the tables that declare dependencies, in the order that Cargo documents them.
const DEPENDENCY_GROUPS: [&str; 3] = ["dependencies", "dev-dependencies", "build-dependencies"];

/// Lists the target tables that can name a root file with `path`.
const TARGET_TABLES: [&str; 4] = ["bin", "test", "bench", "example"];

/// Reads one manifest's own tables. A manifest that does not parse declares nothing.
pub(super) fn read_manifest(manifest_path: &str, manifest_text: &str) -> CargoPackage {
    let folder = to_folder(manifest_path).to_owned();
    let mut package = CargoPackage {
        manifest_path: manifest_path.to_owned(),
        folder,
        is_2015_edition: true,
        is_publishable: true,
        ..CargoPackage::default()
    };
    let Ok(manifest_table) = DeTable::parse(manifest_text) else {
        return package;
    };
    package.is_parsed = true;
    let manifest_table = manifest_table.get_ref();
    let line_starts = LineStarts::new(manifest_text);

    // read the package table, then the tables that only a workspace root has
    if let Some(package_table) = to_table(manifest_table.get("package")) {
        read_package_table(&mut package, package_table);
    }
    if let Some(workspace_table) = to_table(manifest_table.get("workspace")) {
        read_workspace_table(&mut package.declared_package, workspace_table, &line_starts);
    }
    read_targets(&mut package, manifest_table);

    // read the dependencies of the package and of each target
    let mut dependencies = list_declared_dependencies(manifest_table, &line_starts);
    let targets_table = to_table(manifest_table.get("target"));
    for target_value in targets_table.into_iter().flat_map(DeTable::values) {
        if let Some(target_table) = to_table(Some(target_value)) {
            dependencies.extend(list_declared_dependencies(target_table, &line_starts));
        }
    }

    // keep the dependencies, the crates that the features name and the crates that a patch redirects
    package.declared_package.dependencies = dependencies;
    package.declared_package.feature_dependencies = list_feature_dependencies(manifest_table);
    package.patched_package_names = list_patched_package_names(manifest_table);
    package
}

/// Reads the name, the edition, the Rust version and the publish setting of a package table.
fn read_package_table(package: &mut CargoPackage, package_table: &DeTable<'_>) {
    let package_name = to_text_value(package_table.get("name"));
    package.library_name = package_name.as_deref().map(to_code_name).unwrap_or_default();
    package.name = package_name;
    package.declared_package.workspace_folder = to_text_value(package_table.get("workspace"))
        .and_then(|workspace_folder| join_path(&package.folder, &workspace_folder));

    // a field is its own value or a table that says the workspace root sets it
    let edition_value = package_table.get("edition");
    package.declared_package.is_edition_inherited = is_inherited_field(edition_value);
    package.is_2015_edition = to_text_value(edition_value).is_none_or(|edition| edition == "2015");
    let rust_version_value = package_table.get("rust-version");
    package.declared_package.is_rust_version_inherited = is_inherited_field(rust_version_value);
    package.rust_version = to_text_value(rust_version_value);

    // a package with no publish setting of its own can go to a registry
    let publish_value = package_table.get("publish");
    package.declared_package.is_publish_inherited = is_inherited_field(publish_value);
    package.is_publishable = to_publish_setting(publish_value).unwrap_or(true);
}

/// Returns whether a publish setting lets a registry receive the package, or nothing for no setting.
/// `publish = false` and an empty registry list keep the package off every registry.
fn to_publish_setting(publish_value: Option<&Spanned<DeValue<'_>>>) -> Option<bool> {
    match publish_value.map(Spanned::get_ref) {
        Some(DeValue::Boolean(is_publishable)) => Some(*is_publishable),
        Some(DeValue::Array(registry_names)) => Some(!registry_names.is_empty()),
        _ => None,
    }
}

/// Reads what a workspace table sets for its members.
fn read_workspace_table(
    declared_package: &mut DeclaredPackage,
    workspace_table: &DeTable<'_>,
    line_starts: &LineStarts,
) {
    declared_package.is_workspace_root = true;
    if let Some(member_settings) = to_table(workspace_table.get("package")) {
        declared_package.workspace_edition = to_text_value(member_settings.get("edition"));
        declared_package.workspace_rust_version = to_text_value(member_settings.get("rust-version"));
        declared_package.is_member_publishable = to_publish_setting(member_settings.get("publish"));
    }

    // index the workspace's dependencies by key. a member names one with `workspace = true`
    let workspace_dependencies = to_table(workspace_table.get("dependencies")).into_iter().flatten();
    declared_package.workspace_dependencies = workspace_dependencies
        .map(|(dependency_key, dependency_value)| {
            let dependency = read_dependency(dependency_key, dependency_value.get_ref(), "dependencies", line_starts);
            (dependency.dependency_key.clone(), dependency)
        })
        .collect();
}

/// Reads the library's name and file and the root files that the target tables name.
fn read_targets(package: &mut CargoPackage, manifest_table: &DeTable<'_>) {
    if let Some(library_table) = to_table(manifest_table.get("lib")) {
        if let Some(library_name) = to_text_value(library_table.get("name")) {
            package.library_name = library_name;
        }
        package.declared_package.library_path = to_text_value(library_table.get("path"));
    }

    // a build script named by the package table is a root as well
    let build_script =
        to_table(manifest_table.get("package")).and_then(|package_table| to_text_value(package_table.get("build")));
    package.declared_package.target_paths.extend(build_script);

    // each target table lists targets that can name their root file
    for target_table_name in TARGET_TABLES {
        let Some(DeValue::Array(target_values)) = manifest_table.get(target_table_name).map(Spanned::get_ref) else {
            continue;
        };

        // keep the root file that each target names
        let target_paths = target_values
            .iter()
            .filter_map(|target_value| to_table(Some(target_value)))
            .filter_map(|target_table| to_text_value(target_table.get("path")));
        package.declared_package.target_paths.extend(target_paths);
    }
}

/// Lists the dependencies that one table of groups declares.
fn list_declared_dependencies(groups_table: &DeTable<'_>, line_starts: &LineStarts) -> Vec<DeclaredDependency> {
    let mut dependencies = Vec::new();
    for dependency_group in DEPENDENCY_GROUPS {
        // Cargo still reads the older names with underscores
        let older_group = dependency_group.replace('-', "_");
        let group_table =
            to_table(groups_table.get(dependency_group)).or_else(|| to_table(groups_table.get(older_group.as_str())));

        // read each declaration of the group
        for (dependency_key, dependency_value) in group_table.into_iter().flatten() {
            dependencies.push(read_dependency(
                dependency_key,
                dependency_value.get_ref(),
                dependency_group,
                line_starts,
            ));
        }
    }
    dependencies
}

/// Reads one dependency: a bare requirement or a table of fields.
fn read_dependency(
    dependency_key: &Spanned<toml::de::DeString<'_>>,
    dependency_value: &DeValue<'_>,
    dependency_group: &'static str,
    line_starts: &LineStarts,
) -> DeclaredDependency {
    let mut dependency = DeclaredDependency {
        dependency_key: dependency_key.get_ref().to_string(),
        group: dependency_group,
        line: line_starts.to_line(dependency_key.span().start),
        ..DeclaredDependency::default()
    };
    let dependency_fields = match dependency_value {
        DeValue::String(requirement) => {
            dependency.requirement = Some(requirement.to_string());
            return dependency;
        }
        DeValue::Table(dependency_fields) => dependency_fields,
        _ => return dependency,
    };

    // read a field that has to be `true`
    let is_true = |field_name: &str| {
        matches!(
            dependency_fields.get(field_name).map(Spanned::get_ref),
            Some(DeValue::Boolean(true))
        )
    };

    // read the fields that name the crate and its source
    dependency.is_inherited = is_true("workspace");
    dependency.package_name = to_text_value(dependency_fields.get("package"));
    dependency.requirement = to_text_value(dependency_fields.get("version"));
    dependency.path = to_text_value(dependency_fields.get("path"));
    dependency.has_git = dependency_fields.contains_key("git");
    dependency.has_registry =
        dependency_fields.contains_key("registry") || dependency_fields.contains_key("registry-index");

    // read the fields that say how the crate is used
    dependency.is_optional = is_true("optional");
    let has_default_features = !matches!(
        dependency_fields
            .get("default-features")
            .or_else(|| dependency_fields.get("default_features"))
            .map(Spanned::get_ref),
        Some(DeValue::Boolean(false))
    );
    dependency.has_features = dependency_fields.contains_key("features") || !has_default_features;
    dependency
}

/// Lists the dependencies that a features table names: `dep:name`, `name/feature` and `name?/feature`.
fn list_feature_dependencies(manifest_table: &DeTable<'_>) -> BTreeSet<String> {
    let mut feature_dependencies = BTreeSet::new();
    let features_table = to_table(manifest_table.get("features"));
    for feature_values in features_table.into_iter().flat_map(DeTable::values) {
        let Some(feature_values) = feature_values.get_ref().as_array() else {
            continue;
        };

        // read the texts of the feature's list
        for feature_value in feature_values
            .iter()
            .filter_map(|toml_value| toml_value.get_ref().as_str())
        {
            // a value with no separator can name an optional dependency or another feature. keep it as a name
            let dependency_name = feature_value.strip_prefix("dep:").unwrap_or(feature_value);
            let dependency_name = dependency_name.split('/').next().unwrap_or(dependency_name);
            feature_dependencies.insert(dependency_name.trim_end_matches('?').to_owned());
        }
    }
    feature_dependencies
}

/// Lists the crates that a `[patch]` or `[replace]` table takes from another source.
fn list_patched_package_names(manifest_table: &DeTable<'_>) -> Vec<String> {
    let mut patched_package_names = BTreeSet::new();
    for patched_source in to_table(manifest_table.get("patch"))
        .into_iter()
        .flat_map(DeTable::values)
    {
        for (patch_key, patch_value) in to_table(Some(patched_source)).into_iter().flatten() {
            // a patch can rename its crate with `package`
            let renamed_package_name =
                to_table(Some(patch_value)).and_then(|patch_fields| to_text_value(patch_fields.get("package")));
            patched_package_names.insert(renamed_package_name.unwrap_or_else(|| patch_key.get_ref().to_string()));
        }
    }

    // a replace key is `name:version` or a package id that ends in the name
    let replace_table = to_table(manifest_table.get("replace"));
    for replace_key in replace_table.into_iter().flat_map(DeTable::keys) {
        let package_id = replace_key.get_ref().rsplit(['/', '#']).next().unwrap_or_default();
        let package_name = package_id.split([':', '@']).next().unwrap_or_default();
        patched_package_names.insert(package_name.to_owned());
    }
    patched_package_names.into_iter().collect()
}

/// Checks whether a package field is the table `{ workspace = true }`.
fn is_inherited_field(package_field: Option<&Spanned<DeValue<'_>>>) -> bool {
    to_table(package_field).is_some_and(|field_table| {
        matches!(
            field_table.get("workspace").map(Spanned::get_ref),
            Some(DeValue::Boolean(true))
        )
    })
}

/// Returns a value's table.
fn to_table<'document, 'text>(
    toml_value: Option<&'document Spanned<DeValue<'text>>>,
) -> Option<&'document DeTable<'text>> {
    toml_value.and_then(|toml_value| toml_value.get_ref().as_table())
}

/// Returns a value's text.
fn to_text_value(toml_value: Option<&Spanned<DeValue<'_>>>) -> Option<String> {
    toml_value
        .and_then(|toml_value| toml_value.get_ref().as_str())
        .map(str::to_owned)
}

/// Finds the line of a byte offset.
struct LineStarts(Vec<usize>);

impl LineStarts {
    /// Indexes the offset that each line starts at.
    fn new(manifest_text: &str) -> Self {
        let line_breaks = manifest_text
            .match_indices('\n')
            .map(|(byte_offset, _)| byte_offset + 1);
        Self(std::iter::once(0).chain(line_breaks).collect())
    }

    /// Returns the 1-based line that holds an offset.
    fn to_line(&self, byte_offset: usize) -> usize {
        self.0.partition_point(|line_start| *line_start <= byte_offset)
    }
}
