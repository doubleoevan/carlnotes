//! Reads `project.xcproj`, the JSON file that Xcode 27 and later write in place of `project.pbxproj`. Targets,
//! packages and build steps go by their names there, so no identifier has to be looked up.

use std::collections::{HashMap, HashSet};

use crate::package_manifests::json_document::{JsonDocument, JsonValue};
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::swift_package::{SwiftPackageSource, SwiftRequirement};
use crate::package_manifests::xcode_project::json_files::{TargetFiles, list_key_texts, read_target_files};
use crate::package_manifests::xcode_project::module_names::{
    BuildSettings, CONFIGURATION_LIMIT, NAME_LIMIT, find_module_name,
};
use crate::package_manifests::xcode_project::{
    XcodePackage, XcodePackageProduct, XcodeProject, XcodeTarget, sort_package_products,
};
use crate::repository_path::{join_path, to_file_name, to_folder};

/// Reads the text of a `project.xcproj`. Its paths start at the repository's root. The lists end too early once the
/// budget is used up. Returns nothing if the text is no project file.
pub fn read_json_project(project_path: &str, source_text: &str, row_budget: &mut ReadBudget) -> Option<XcodeProject> {
    let document = JsonDocument::parse(source_text)?;
    let project = document.to_value()?;

    // start from the folder around `App.xcodeproj`
    let project_folder = to_folder(to_folder(project_path));
    let mut target_files = read_target_files(project.get("files")?, project_folder, row_budget);
    let packages = read_packages(project, project_folder);

    // read what the targets share
    let project_entries = ProjectEntries {
        settings: SettingTexts::read(project),
        configuration_names: list_configuration_names(project),
        package_indexes: index_packages(&packages),
    };

    // read the targets
    let mut targets: Vec<XcodeTarget> = Vec::new();
    let target_nodes = project.get("targets").into_iter();
    for target in target_nodes.flat_map(JsonValue::list_array_values) {
        let Some(target_name) = to_target_name(target) else {
            continue;
        };

        // stop at the end of the budget
        if !row_budget.spend_text(target_name.len()) {
            break;
        }

        // join the target with the files that name it
        let own_files = target_files.remove(&target_name).unwrap_or_default();
        targets.push(project_entries.read_target(target, target_name, own_files, row_budget));
    }

    // a target can wait for one that only runs a script, which holds no module
    let module_targets: HashSet<String> = targets.iter().map(|target| target.name.clone()).collect();
    for target in &mut targets {
        target
            .target_names
            .retain(|target_name| module_targets.contains(target_name));
    }

    let packages = packages
        .into_iter()
        .map(|named_package| named_package.package)
        .collect();
    Some(XcodeProject { targets, packages })
}

/// Holds what all targets of a project share.
struct ProjectEntries {
    /// Holds the settings that the project gives all its targets.
    settings: SettingTexts,
    /// Lists the names of the project's configurations, such as `Debug`.
    configuration_names: Vec<String>,
    /// Holds the index of each package by the names that a target can give it.
    package_indexes: HashMap<String, usize>,
}

impl ProjectEntries {
    /// Reads one target.
    fn read_target(
        &self,
        target: JsonValue<'_>,
        target_name: String,
        own_files: TargetFiles,
        row_budget: &mut ReadBudget,
    ) -> XcodeTarget {
        let target_settings = SettingTexts::read(target);
        let mut module_names: Vec<String> = Vec::new();

        // name the module once for each different name that the configurations give it
        for configuration_name in &self.configuration_names {
            let module_name = find_module_name(
                Some(&target_settings.for_configuration(configuration_name)),
                Some(&self.settings.for_configuration(configuration_name)),
                &target_name,
                row_budget,
            );
            if !module_names.contains(&module_name) {
                module_names.push(module_name);
            }
        }

        // read the target's dependencies. an entry without a kind names a target
        let dependencies = target.get("dependencies");
        let dependencies = dependencies.map(JsonValue::list_array_values).unwrap_or_default();
        let target_names = dependencies.iter().filter_map(|dependency| {
            dependency
                .to_string_value()
                .or_else(|| dependency.get("target")?.to_string_value())
        });

        // a package counts from the list of dependencies and from the step that links it
        let linked_products = target.get("package-product-members");
        let linked_products = linked_products.map(JsonValue::list_array_values).unwrap_or_default();
        let package_products = dependencies.iter().chain(&linked_products).filter_map(|product| {
            let package_name = product.get("package").and_then(JsonValue::to_string_value);
            Some(XcodePackageProduct {
                name: product.get("product-name")?.to_string_value()?,
                package_index: package_name.and_then(|package_name| self.package_indexes.get(&package_name).copied()),
            })
        });

        XcodeTarget {
            module_names,
            product_type: target.get("product-type").and_then(JsonValue::to_string_value),
            swift_files: own_files.swift_files,
            source_folders: own_files.source_folders,
            package_products: sort_package_products(package_products.collect()),
            target_names: target_names.collect(),
            name: target_name,
        }
    }
}

/// Returns the name of a target that builds something. Returns nothing for one that only runs a script.
fn to_target_name(target: JsonValue<'_>) -> Option<String> {
    let target_kind = target.get("kind").and_then(JsonValue::to_string_value);
    if target_kind.is_some_and(|target_kind| target_kind != "native") {
        return None;
    }
    let target_name = target.get("name")?.to_string_value()?;
    (target_name.len() <= NAME_LIMIT).then_some(target_name)
}

/// Lists the names of the project's configurations. An entry is a name, or an object that also names a file with
/// settings.
fn list_configuration_names(project: JsonValue<'_>) -> Vec<String> {
    // read a configuration as a plain name or as an object with one
    let to_name = |configuration: JsonValue<'_>| {
        configuration
            .to_string_value()
            .or_else(|| configuration.get("name")?.to_string_value())
    };

    // list the names
    let configurations = project.get("configurations").into_iter();
    let configuration_names = configurations
        .flat_map(JsonValue::list_array_values)
        .filter_map(to_name);

    // a project without a list has the one that it names as its default
    let mut configuration_names: Vec<String> = configuration_names.take(CONFIGURATION_LIMIT).collect();
    if configuration_names.is_empty() {
        configuration_names.push(list_key_texts(project, "default-configuration").concat());
    }
    configuration_names
}

/// Holds the build settings of a target or of the project.
struct SettingTexts {
    /// Holds each text by its key, such as `PRODUCT_NAME` or `PRODUCT_NAME[config=Debug]`.
    texts: HashMap<String, String>,
}

impl SettingTexts {
    /// Reads the settings of a target or of the project.
    fn read(settings_holder: JsonValue<'_>) -> Self {
        let settings = settings_holder.get("build-settings");
        let texts = settings
            .into_iter()
            .flat_map(JsonValue::list_entries)
            .filter_map(|entry| Some((entry.key, entry.value.to_string_value()?)));
        Self { texts: texts.collect() }
    }

    /// Returns the settings as one configuration sees them.
    fn for_configuration(&self, configuration_name: &str) -> ConfigurationSettings<'_> {
        ConfigurationSettings {
            texts: &self.texts,
            key_ending: format!("[config={configuration_name}]"),
        }
    }
}

/// Holds the build settings that one configuration sees.
struct ConfigurationSettings<'setting> {
    /// Holds each text by its key.
    texts: &'setting HashMap<String, String>,
    /// Ends the key of a setting that counts for this configuration only.
    key_ending: String,
}

impl BuildSettings for ConfigurationSettings<'_> {
    fn find_text(&self, setting_name: &str) -> Option<&str> {
        // the configuration's own text hides the one for all configurations
        let own_text = self.texts.get(&format!("{setting_name}{}", self.key_ending));
        own_text.or_else(|| self.texts.get(setting_name)).map(String::as_str)
    }
}

/// Holds a package with the name of its folder.
struct NamedPackage {
    /// Holds the last name of its address or of its path, without `.git`.
    folder_name: String,
    /// Holds the package.
    package: XcodePackage,
}

/// Reads the packages that the project names. A folder outside the repository is left out.
fn read_packages(project: JsonValue<'_>, project_folder: &str) -> Vec<NamedPackage> {
    let packages = project.get("packages");
    let packages = packages.into_iter().flat_map(JsonValue::list_array_values);
    packages
        .filter_map(|package| {
            // a remote package has an address, and a local one has a path
            let location = package
                .list_entries()
                .into_iter()
                .find(|entry| matches!(entry.key.as_str(), "repository" | "path"))?;
            let location_text = location.value.to_string_value()?;
            let folder_name = to_file_name(location_text.trim_end_matches('/'));
            let folder_name = folder_name.strip_suffix(".git").unwrap_or(folder_name).to_owned();

            // the path of a local package counts from the project's folder
            let package = match location.key.as_str() {
                "repository" => XcodePackage {
                    source: SwiftPackageSource::Repository(location_text),
                    requirement: read_requirement(package.get("version")),
                    line: location.line,
                },
                _ => XcodePackage {
                    source: SwiftPackageSource::Folder(join_path(project_folder, &location_text)?),
                    requirement: SwiftRequirement::Unknown,
                    line: location.line,
                },
            };
            Some(NamedPackage { folder_name, package })
        })
        .collect()
}

/// Numbers the packages by the names that a target can give them. Xcode names `…/GRDB.swift` as `GRDB`. The first
/// package with a name keeps it.
fn index_packages(packages: &[NamedPackage]) -> HashMap<String, usize> {
    let mut package_indexes = HashMap::new();
    let folder_names = || packages.iter().map(|package| package.folder_name.as_str()).enumerate();

    // a whole name counts more than one without its ending
    let short_names = folder_names().filter_map(|(index, name)| Some((index, name.rsplit_once('.')?.0)));
    for (package_index, package_name) in folder_names().chain(short_names) {
        package_indexes.entry(package_name.to_owned()).or_insert(package_index);
    }
    package_indexes
}

/// Reads which versions of a package fit.
fn read_requirement(version: Option<JsonValue<'_>>) -> SwiftRequirement {
    let text_of = |key: &str| version?.get(key)?.to_string_value();
    let one_version = [
        (
            "up-to-next-major-version",
            SwiftRequirement::UpToNextMajor as fn(String) -> SwiftRequirement,
        ),
        ("up-to-next-minor-version", SwiftRequirement::UpToNextMinor),
        ("version", SwiftRequirement::Exact),
        ("branch", SwiftRequirement::Branch),
        ("revision", SwiftRequirement::Revision),
    ];
    let one_version = one_version
        .into_iter()
        .find_map(|(key, to_requirement)| text_of(key).map(to_requirement));

    // a range is one text, or two texts if a version holds other signs than digits and dots
    let range = || {
        let written_range = text_of("version-range");
        let versions = match written_range.as_deref().and_then(|range| range.split_once("..<")) {
            Some((first_version, next_version)) => (first_version.to_owned(), next_version.to_owned()),
            None => (text_of("version-range-min")?, text_of("version-range-max")?),
        };
        Some(SwiftRequirement::Range(versions.0, versions.1, false))
    };
    one_version.or_else(range).unwrap_or(SwiftRequirement::Unknown)
}
