//! Reads the lists of paths that a folder treats another way for one target. Xcode takes such a folder from the disk.

use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::xcode_project::{SWIFT_FILE_ENDING, XcodeSourceFolder};
use crate::repository_path::{join_path, to_file_name};

/// Writes the listed paths of a folder as paths of the repository. The list ends too early once the budget is used
/// up.
pub fn join_listed_paths<'path>(
    folder_path: &str,
    listed_paths: impl Iterator<Item = &'path str>,
    row_budget: &mut ReadBudget,
) -> Vec<String> {
    let mut joined_paths = Vec::new();
    for listed_path in listed_paths {
        if !row_budget.spend_text(folder_path.len() + listed_path.len()) {
            break;
        }

        // leave out a path that leads outside the repository
        joined_paths.extend(join_path(folder_path, listed_path));
    }
    joined_paths
}

/// Adds the files and the folders that a target takes from a folder of other targets. A name without an ending is a
/// folder.
pub fn add_shared_paths(
    shared_paths: Vec<String>,
    swift_files: &mut Vec<String>,
    source_folders: &mut Vec<XcodeSourceFolder>,
) {
    for shared_path in shared_paths {
        if shared_path.ends_with(SWIFT_FILE_ENDING) {
            swift_files.push(shared_path);
        } else if !to_file_name(&shared_path).contains('.') {
            source_folders.push(XcodeSourceFolder {
                path: shared_path,
                excluded_paths: Vec::new(),
            });
        }
    }
}
