//! Reads an Xcode project file: which Swift files and which folders each target builds, and which packages the project
//! uses. Read both the OpenStep `project.pbxproj` and Xcode 27’s JSON `project.xcproj`.

mod folder_members;
mod json_files;
mod json_project;
#[cfg(test)]
mod json_tests;
mod module_names;
mod project_objects;
mod source_paths;
mod target_reader;
#[cfg(test)]
mod tests;

use std::collections::HashMap;

use crate::package_manifests::property_list::PropertyDictionary;
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::swift_package::{SwiftPackageSource, SwiftRequirement};
use crate::package_manifests::xcode_project::json_project::read_json_project;
use crate::package_manifests::xcode_project::project_objects::ProjectObjects;
use crate::package_manifests::xcode_project::target_reader::TargetReader;
use crate::repository_path::{join_path, to_file_name, to_folder};

/// Names the JSON form of a project file.
const JSON_PROJECT_NAME: &str = "project.xcproj";

/// Ends the name of a Swift file.
const SWIFT_FILE_ENDING: &str = ".swift";

/// Holds what a project file says about its targets and its packages.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XcodeProject {
    /// Lists the targets in the project's order.
    pub targets: Vec<XcodeTarget>,
    /// Lists the packages that the project names.
    pub packages: Vec<XcodePackage>,
}

/// Holds one target.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XcodeTarget {
    /// Holds the name that Xcode shows.
    pub name: String,
    /// Lists the names that an `import` can use. There are several if the configurations name the product differently.
    pub module_names: Vec<String>,
    /// Holds what the target makes, such as `application`, `framework`, `app-extension` or `bundle.unit-test`.
    pub product_type: Option<String>,
    /// Lists the paths of the Swift files that the project names one by one.
    pub swift_files: Vec<String>,
    /// Lists the folders whose Swift files belong to the target at any depth.
    pub source_folders: Vec<XcodeSourceFolder>,
    /// Lists the products of packages that it uses.
    pub package_products: Vec<XcodePackageProduct>,
    /// Lists the names of the project's targets that it builds on.
    pub target_names: Vec<String>,
}

/// Holds a folder that Xcode reads from the disk.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XcodeSourceFolder {
    /// Holds the folder's path.
    pub path: String,
    /// Lists the paths of the files and the folders in it that don't belong to the target.
    pub excluded_paths: Vec<String>,
}

/// Holds a package that the project names.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XcodePackage {
    /// Says where the package comes from. The path of a folder starts at the repository's root.
    pub source: SwiftPackageSource,
    /// Holds the versions that fit.
    pub requirement: SwiftRequirement,
    /// Holds the line that names the package.
    pub line: usize,
}

/// Holds a product of a package that a target uses.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XcodePackageProduct {
    /// Holds the product's name.
    pub name: String,
    /// Holds the index of its package in the project's list. A folder that was only dragged into the project has none.
    pub package_index: Option<usize>,
}

/// Reads the text of a project file. Its paths start at the repository's root. The lists end too early once the budget
/// is used up. Returns nothing if the text is no project file.
pub fn read_xcode_project(project_path: &str, source_text: &str, row_budget: &mut ReadBudget) -> Option<XcodeProject> {
    if to_file_name(project_path) == JSON_PROJECT_NAME {
        return read_json_project(project_path, source_text, row_budget);
    }

    // read the older form, a property list
    let project_objects = ProjectObjects::read(source_text)?;
    let project = project_objects.project()?;

    // start from the folder around `App.xcodeproj`
    let bundle_folder = to_folder(to_folder(project_path));
    let project_folder = join_path(bundle_folder, project.text("projectDirPath").unwrap_or_default())?;

    // number the packages for the targets
    let mut packages = Vec::new();
    let mut package_indexes = HashMap::new();

    // a package that the project no longer names stays in some files, and it doesn't count
    for package_id in project.texts("packageReferences") {
        if !row_budget.spend_steps(1) {
            return None;
        }
        // Read each project object at most once.
        if package_indexes.contains_key(package_id) {
            continue;
        }
        let package = project_objects.object(package_id);
        if let Some(package) = package.and_then(|package| read_package(package, &project_folder)) {
            // Count the source and version before retaining another package.
            if !row_budget.spend_text(package.text_bytes()) {
                return None;
            }
            package_indexes.insert(package_id, packages.len());
            packages.push(package);
        }
    }

    // read the targets
    let mut target_reader = TargetReader::new(&project_objects, project_folder, package_indexes, row_budget);
    let targets = project
        .texts("targets")
        .filter_map(|target_id| target_reader.read_target(target_id))
        .collect();
    Some(XcodeProject { targets, packages })
}

impl XcodePackage {
    /// Charge copied repository paths and constraints against the project budget.
    fn text_bytes(&self) -> usize {
        let source_bytes = match &self.source {
            SwiftPackageSource::Repository(text)
            | SwiftPackageSource::Folder(text)
            | SwiftPackageSource::Registry(text) => text.len(),
        };
        // Include both ends of a range.
        source_bytes
            + match &self.requirement {
                SwiftRequirement::Range(first, last, _) => first.len() + last.len(),
                SwiftRequirement::UpToNextMajor(text)
                | SwiftRequirement::UpToNextMinor(text)
                | SwiftRequirement::Exact(text)
                | SwiftRequirement::Revision(text)
                | SwiftRequirement::Branch(text) => text.len(),
                SwiftRequirement::Unknown => 0,
            }
    }
}

/// Reads a package that the project names. Returns nothing for a folder outside the repository.
fn read_package(package: &PropertyDictionary<'_>, project_folder: &str) -> Option<XcodePackage> {
    if let Some(repository_address) = package.text("repositoryURL") {
        return Some(XcodePackage {
            source: SwiftPackageSource::Repository(repository_address.to_owned()),
            requirement: read_requirement(package.dictionary("requirement")),
            line: package.line("repositoryURL")?,
        });
    }

    // take the folder of a local package
    let folder_path = join_path(project_folder, package.text("relativePath")?)?;
    Some(XcodePackage {
        source: SwiftPackageSource::Folder(folder_path),
        requirement: SwiftRequirement::Unknown,
        line: package.line("relativePath")?,
    })
}

/// Reads which versions of a package fit.
fn read_requirement(requirement: Option<&PropertyDictionary<'_>>) -> SwiftRequirement {
    let version_of = |key: &str| requirement?.text(key).map(str::to_owned);
    let known_requirement = match version_of("kind").as_deref() {
        Some("upToNextMajorVersion") => version_of("minimumVersion").map(SwiftRequirement::UpToNextMajor),
        Some("upToNextMinorVersion") => version_of("minimumVersion").map(SwiftRequirement::UpToNextMinor),
        Some("exactVersion") => version_of("version").map(SwiftRequirement::Exact),
        Some("branch") => version_of("branch").map(SwiftRequirement::Branch),
        Some("revision") => version_of("revision").map(SwiftRequirement::Revision),
        Some("versionRange") => version_of("minimumVersion")
            .zip(version_of("maximumVersion"))
            .map(|(first_version, next_version)| SwiftRequirement::Range(first_version, next_version, false)),
        _ => None,
    };
    known_requirement.unwrap_or(SwiftRequirement::Unknown)
}

/// Sorts the products of a target by their names and keeps one of each name, the one with a package first.
fn sort_package_products(mut package_products: Vec<XcodePackageProduct>) -> Vec<XcodePackageProduct> {
    package_products.sort_by(|first_product, second_product| {
        let has_no_package = |product: &XcodePackageProduct| product.package_index.is_none();
        let first_key = (&first_product.name, has_no_package(first_product));
        first_key.cmp(&(&second_product.name, has_no_package(second_product)))
    });

    // keep the first of two rows with one name
    package_products.dedup_by(|next_product, kept_product| next_product.name == kept_product.name);
    package_products
}
