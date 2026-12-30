//! Finds the Swift files and the folders of each target in the tree of a `project.xcproj`. Each file and each folder
//! of the tree names the targets that it belongs to.

use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

use crate::package_manifests::json_document::JsonValue;
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::xcode_project::folder_members::{add_shared_paths, join_listed_paths};
use crate::package_manifests::xcode_project::source_paths::{GROUP_LIMIT, PATH_LIMIT};
use crate::package_manifests::xcode_project::{SWIFT_FILE_ENDING, XcodeSourceFolder};
use crate::repository_path::join_path;

/// Starts a path that counts from the project's folder and not from the group around it.
const PROJECT_FOLDER_START: &str = "<PROJECT>/";

/// Names the build step that compiles files.
const COMPILING_STEP: &str = "compile-sources";

/// Holds the files and the folders of one target.
#[derive(Debug, Default)]
pub struct TargetFiles {
    /// Lists the paths of the Swift files that the project names one by one.
    pub swift_files: Vec<String>,
    /// Lists the folders whose Swift files belong to the target at any depth.
    pub source_folders: Vec<XcodeSourceFolder>,
}

/// Reads the tree of files and returns what belongs to each target by its name. The lists end too early once the
/// budget is used up.
pub fn read_target_files(
    file_nodes: JsonValue<'_>,
    project_folder: &str,
    row_budget: &mut ReadBudget,
) -> HashMap<String, TargetFiles> {
    let project_folder: Rc<str> = Rc::from(project_folder);
    let mut tree_reader = FileTreeReader {
        target_files: HashMap::new(),
        project_folder: Rc::clone(&project_folder),
        row_budget,
    };
    tree_reader.read_nodes(file_nodes, Some(&project_folder), 0);
    tree_reader.target_files
}

/// Lists the texts of a key.
pub fn list_key_texts(node: JsonValue<'_>, key: &str) -> Vec<String> {
    node.get(key).map(JsonValue::list_strings).unwrap_or_default()
}

/// Reads the tree of files.
struct FileTreeReader<'read> {
    /// Holds what belongs to each target by its name.
    target_files: HashMap<String, TargetFiles>,
    /// Holds the folder that the project's paths start from.
    project_folder: Rc<str>,
    /// Counts what can still be read.
    row_budget: &'read mut ReadBudget,
}

impl FileTreeReader<'_> {
    /// Reads the nodes of one group. A group outside the repository has no path.
    fn read_nodes(&mut self, group_nodes: JsonValue<'_>, group_path: Option<&Rc<str>>, depth: usize) {
        if depth == GROUP_LIMIT {
            return;
        }
        for node in group_nodes.list_array_values() {
            if !self.row_budget.spend_steps(1) {
                return;
            }

            // a node without a kind is a file
            let node_path = self.join_node_path(node, group_path);
            let node_kind = node.get("kind").and_then(JsonValue::to_string_value);
            match (node_kind.as_deref(), node_path) {
                (None | Some("file-reference"), Some(file_path)) => self.add_file(node, &file_path),
                (Some("folder"), Some(folder_path)) => self.add_folder(node, &folder_path),

                // a file below a group outside the repository can still start from the project's folder
                (_, group_path) => {
                    if let Some(child_nodes) = node.get("children") {
                        self.read_nodes(child_nodes, group_path.as_ref(), depth + 1);
                    }
                }
            }
        }
    }

    /// Returns the path of a node. Returns nothing if it stands outside the repository, as a framework of Apple does.
    fn join_node_path(&self, node: JsonValue<'_>, group_path: Option<&Rc<str>>) -> Option<Rc<str>> {
        let Some(written_path) = node.get("path").and_then(JsonValue::to_string_value) else {
            return group_path.cloned();
        };

        // `<PRODUCTS>/`, `<SDK>/` and paths of the disk lead out of the repository
        let (base_path, own_path) = match written_path.strip_prefix(PROJECT_FOLDER_START) {
            Some(project_path) => (&self.project_folder, project_path.to_owned()),
            None if written_path.starts_with(['<', '/', '~']) => return None,
            None => (group_path?, written_path.replace("\\<", "<")),
        };

        // no real path is longer
        if base_path.len() + own_path.len() > PATH_LIMIT {
            return None;
        }
        join_path(base_path, &own_path).map(Rc::from)
    }

    /// Adds a Swift file to the targets that compile it.
    fn add_file(&mut self, file_node: JsonValue<'_>, file_path: &str) {
        if !file_path.ends_with(SWIFT_FILE_ENDING) {
            return;
        }

        // each entry names a target and one of its steps
        let memberships = file_node.get("target-membership");
        for membership in memberships.into_iter().flat_map(JsonValue::list_array_values) {
            let Some(target_name) = to_compiling_target(membership) else {
                continue;
            };
            if !self.row_budget.spend_text(file_path.len()) {
                return;
            }

            // give the file to the target that compiles it
            let target_files = self.target_files.entry(target_name).or_default();
            target_files.swift_files.push(file_path.to_owned());
        }
    }

    /// Adds a folder to its targets, and the listed files of it to other targets. One list of paths says both: what a
    /// target of the folder leaves out and what another target takes.
    fn add_folder(&mut self, folder_node: JsonValue<'_>, folder_path: &str) {
        let mut listed_paths: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let exception_sets = folder_node.get("membership-exceptions");
        for exception_set in exception_sets.into_iter().flat_map(JsonValue::list_array_values) {
            // a list for a single build step names no target
            if let Some(target_name) = exception_set.get("target").and_then(JsonValue::to_string_value) {
                let target_paths = listed_paths.entry(target_name).or_default();
                target_paths.extend(list_key_texts(exception_set, "exclusions"));
                target_paths.extend(list_key_texts(exception_set, "inclusions"));
            }
        }

        // leave out the folders that Xcode copies as they are
        let copied_folders = list_key_texts(folder_node, "opaque-folders");
        for target_name in list_key_texts(folder_node, "target-membership") {
            // Pay for the shared prefix even if the target has no exceptions.
            if !self.row_budget.spend_text(folder_path.len()) {
                return;
            }
            let excluded_paths = listed_paths.remove(&target_name).unwrap_or_default();
            let source_folder = XcodeSourceFolder {
                path: folder_path.to_owned(),
                excluded_paths: self.join_paths(folder_path, excluded_paths.iter().chain(&copied_folders)),
            };
            let target_files = self.target_files.entry(target_name).or_default();
            target_files.source_folders.push(source_folder);
        }

        // give the other targets what they take from the folder
        for (target_name, shared_paths) in listed_paths {
            let shared_paths = self.join_paths(folder_path, shared_paths.iter());
            let target_files = self.target_files.entry(target_name).or_default();
            add_shared_paths(
                shared_paths,
                &mut target_files.swift_files,
                &mut target_files.source_folders,
            );
        }
    }

    /// Writes the listed paths of a folder as paths of the repository.
    fn join_paths<'path>(
        &mut self,
        folder_path: &str,
        listed_paths: impl Iterator<Item = &'path String>,
    ) -> Vec<String> {
        join_listed_paths(folder_path, listed_paths.map(String::as_str), self.row_budget)
    }
}

/// Returns the target that compiles a file, from one entry of the file's list. The entry is `Shop/compile-sources`, a
/// list of the two names if one of them has a slash, or an object that holds either one.
fn to_compiling_target(membership: JsonValue<'_>) -> Option<String> {
    let build_step = match membership.is_object() {
        true => membership.get("build-phase")?,
        false => membership,
    };

    // a step with a name of its own adds that name at the end
    if let Some(step_text) = build_step.to_string_value() {
        let (target_name, step_name) = step_text.split_once('/')?;
        let step_kind = step_name.split('/').next()?;
        return (step_kind == COMPILING_STEP).then(|| target_name.to_owned());
    }

    // read the two names of a list
    let mut step_names = build_step
        .list_array_values()
        .into_iter()
        .map(|name| match name.is_object() {
            true => name.get("name")?.to_string_value(),
            false => name.to_string_value(),
        });
    let target_name = step_names.next()??;
    (step_names.next()?? == COMPILING_STEP).then_some(target_name)
}
