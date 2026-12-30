//! Finds the folder of a target of a Swift package the way the package manager does: the folder that the manifest
//! names, or a folder with the target's name in one of the usual places.

use crate::package_manifests::swift_package::{SwiftPackage, SwiftTarget};
use crate::repository_path::join_path;

/// Lists the folders that hold the folders of the targets, in the order of the search.
const SOURCE_FOLDERS: [&str; 4] = ["Sources", "Source", "src", "srcs"];

/// Names the folder of the tests, which comes before the other ones for a test target.
const TEST_FOLDER: &str = "Tests";

/// Names the folder of the plugins.
const PLUGIN_FOLDER: &str = "Plugins";

/// Finds whether a folder of the repository holds a Swift file.
pub(super) struct SwiftPaths<'paths> {
    /// Lists the paths of the Swift files in the order of their texts.
    pub(super) sorted_paths: Vec<&'paths str>,
}

impl<'paths> SwiftPaths<'paths> {
    /// Sorts the Swift files among the selected paths.
    pub(super) fn new(paths: &'paths [String]) -> Self {
        let swift_paths = paths.iter().map(String::as_str).filter(|path| path.ends_with(".swift"));
        let mut sorted_paths: Vec<&str> = swift_paths.collect();
        sorted_paths.sort_unstable();
        Self { sorted_paths }
    }

    /// Says whether a folder holds a Swift file at any depth.
    fn has_folder(&self, folder: &str) -> bool {
        let folder_start = format!("{folder}/");
        let first_index = self.sorted_paths.partition_point(|path| *path < folder_start.as_str());
        self.sorted_paths
            .get(first_index)
            .is_some_and(|first_path| first_path.starts_with(&folder_start))
    }
}

/// Finds the folder of a target. Returns nothing for one with no Swift file.
pub(super) fn find_target_folder(
    swift_package: &SwiftPackage,
    swift_target: &SwiftTarget,
    package_folder: &str,
    swift_paths: &SwiftPaths<'_>,
) -> Option<String> {
    if matches!(swift_target.kind.as_str(), "binaryTarget" | "systemLibrary") {
        return None;
    }

    // the manifest can name the folder itself
    if let Some(target_path) = &swift_target.path {
        return join_path(package_folder, target_path);
    }

    // look for a folder with the target's name
    let first_folder = find_first_folder(swift_target);
    let find_folder = |relative_path: &str| {
        let full_path = join_path(package_folder, relative_path);
        full_path.filter(|full_path| swift_paths.has_folder(full_path))
    };

    // take the first folder that has Swift files
    let mut outer_folders = first_folder.into_iter().chain(SOURCE_FOLDERS);
    let named_folder =
        outer_folders.find_map(|outer_folder| find_folder(&format!("{outer_folder}/{}", swift_target.name)));
    if named_folder.is_some() {
        return named_folder;
    }

    // the only test target, the only plugin and the only other target can have their files right in the usual folder
    let has_same_folder = |other_target: &&SwiftTarget| find_first_folder(other_target) == first_folder;
    if swift_package.targets.iter().filter(has_same_folder).nth(1).is_some() {
        return None;
    }
    match first_folder {
        Some(first_folder) => find_folder(first_folder),
        None => SOURCE_FOLDERS.into_iter().find_map(find_folder),
    }
}

/// Finds the folder that a target of a kind has before the usual ones.
fn find_first_folder(swift_target: &SwiftTarget) -> Option<&'static str> {
    match swift_target.kind.as_str() {
        "testTarget" => Some(TEST_FOLDER),
        "plugin" => Some(PLUGIN_FOLDER),
        _ => None,
    }
}
