//! Chooses among the selected files that declare one Java, Kotlin or C# name, the way the build would.
//!
//! A workspace is a folder with a Maven or Gradle build file or with a .NET project file. A file sees its own workspace
//! first, then the workspaces that its workspace depends on.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::OnceLock;

use crate::repository_path::{to_folder, to_folder_chain};

/// Names the folder that holds a workspace's source sets.
const SOURCE_SETS_FOLDER: &str = "src";

/// Limits the workspaces that one workspace sees. The nearest dependencies come first.
const MAXIMUM_SEEN_WORKSPACES: usize = 512;

/// Limits the dependencies that one search for the seen workspaces follows. Hundreds of workspaces can all depend on
/// each other.
const MAXIMUM_FOLLOWED_DEPENDENCIES: usize = 8_192;

/// Marks a file that no workspace holds.
pub const NO_WORKSPACE: u32 = u32::MAX;

/// Holds the workspace and the source set of a file.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FileSite {
    /// Marks the file's workspace, or `NO_WORKSPACE`.
    pub workspace_id: u32,
    /// Marks the name of the file's source set. The caller gives each name one mark.
    pub source_set: u32,
    /// Says whether the source set holds tests.
    pub is_test: bool,
}

/// Holds one workspace as its build files declare it.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct BuildWorkspace {
    /// Holds the workspace's folder. The repository's root is the empty folder.
    pub folder: String,
    /// Lists the workspaces that this workspace depends on.
    pub dependencies: Vec<WorkspaceDependency>,
    /// Lists the files and the folders outside the workspace that it compiles, as a .NET project can. A `*` stands for
    /// the files of a folder and `**` for the folders below it.
    pub linked_files: Vec<String>,
}

/// Holds one dependency of a workspace on another workspace.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorkspaceDependency {
    /// Holds the folder of the workspace that is depended on.
    pub folder: String,
    /// Marks a dependency that the workspaces depending on this workspace also see. A Maven compile-scope dependency is
    /// one, and so is a Gradle `api` dependency.
    pub is_exported: bool,
}

/// Holds the workspaces of a snapshot and what each one depends on.
#[derive(Debug, Default)]
pub struct WorkspaceBuilds {
    /// Finds a workspace by its folder.
    workspace_indexes: HashMap<String, u32>,
    /// Lists each workspace's dependencies as the index of the other workspace and whether it is exported.
    workspace_dependencies: Vec<Vec<(u32, bool)>>,
    /// Keeps the workspaces that each workspace sees once a lookup has asked for them.
    seen_workspaces: Vec<OnceLock<HashSet<u32>>>,
    /// Finds the first workspace that compiles a file outside every workspace, by the file's path in lower case. A
    /// folder with `/*` stands for its files, and one with `/**` for the files of the folders below it too.
    linked_workspaces: HashMap<String, u32>,
}

impl WorkspaceBuilds {
    /// Indexes the workspaces. A dependency on a folder with no build file is dropped.
    pub fn new(build_workspaces: &[BuildWorkspace]) -> Self {
        // mark each workspace by its index in the list
        let workspace_indexes: HashMap<String, u32> = (0..)
            .zip(build_workspaces)
            .map(|(workspace_index, build_workspace)| (build_workspace.folder.clone(), workspace_index))
            .collect();

        // list the dependencies of each workspace by the index of the other workspace
        let workspace_dependencies = build_workspaces
            .iter()
            .map(|build_workspace| {
                // drop a dependency on a folder with no build file
                build_workspace
                    .dependencies
                    .iter()
                    .filter_map(|workspace_dependency| {
                        Some((
                            *workspace_indexes.get(&workspace_dependency.folder)?,
                            workspace_dependency.is_exported,
                        ))
                    })
                    .collect()
            })
            .collect();

        // the first workspace that links a file outside every workspace owns it
        let mut linked_workspaces = HashMap::new();
        for (workspace_index, build_workspace) in (0..).zip(build_workspaces) {
            for linked_file in &build_workspace.linked_files {
                linked_workspaces
                    .entry(to_path_pattern(linked_file))
                    .or_insert(workspace_index);
            }
        }

        // join the lists by the index of each workspace
        Self {
            workspace_indexes,
            workspace_dependencies,
            seen_workspaces: build_workspaces.iter().map(|_| OnceLock::new()).collect(),
            linked_workspaces,
        }
    }

    /// Finds the workspace of a file, which is the nearest folder above the file with a build file. A file with no such
    /// folder belongs to the first workspace that links it.
    pub fn find_workspace(&self, file_path: &str) -> u32 {
        to_folder_chain(to_folder(file_path))
            .find_map(|above_folder| self.workspace_indexes.get(above_folder).copied())
            .or_else(|| self.find_linked_workspace(file_path))
            .unwrap_or(NO_WORKSPACE)
    }

    /// Finds the first workspace that links a file by its path, by its folder or by a folder above it.
    fn find_linked_workspace(&self, file_path: &str) -> Option<u32> {
        if self.linked_workspaces.is_empty() {
            return None;
        }
        let lower_path = file_path.to_lowercase();

        // look for the file, for its folder and then for each folder above
        let file_folder = to_folder(&lower_path);
        let find_workspace_id = |path_pattern: &str| self.linked_workspaces.get(path_pattern).copied();
        find_workspace_id(&lower_path)
            .or_else(|| find_workspace_id(&format!("{file_folder}/*")))
            .or_else(|| {
                to_folder_chain(file_folder).find_map(|above_folder| find_workspace_id(&format!("{above_folder}/**")))
            })
    }

    /// Says whether a workspace sees another workspace.
    fn sees_workspace(&self, workspace_id: u32, other_workspace_id: u32) -> bool {
        self.list_seen_workspaces(workspace_id)
            .is_some_and(|seen_workspaces| seen_workspaces.contains(&other_workspace_id))
    }

    /// Lists the other workspaces that a workspace sees.
    pub fn list_seen_workspaces(&self, workspace_id: u32) -> Option<&HashSet<u32>> {
        let seen_workspaces = self.seen_workspaces.get(workspace_id as usize)?;
        Some(seen_workspaces.get_or_init(|| self.find_seen_workspaces(workspace_id)))
    }

    /// Finds the workspaces that a workspace sees. The direct dependencies come first and then the exported
    /// dependencies from there, up to the limit of one workspace.
    fn find_seen_workspaces(&self, workspace_id: u32) -> HashSet<u32> {
        // start with the direct dependencies of the workspace
        let direct_dependencies = self.list_dependencies(workspace_id).iter();
        let mut unread_workspaces: VecDeque<u32> =
            direct_dependencies.map(|(dependency_id, _)| *dependency_id).collect();
        let mut seen_workspaces = HashSet::new();
        let mut followed_count = 0;

        // see each workspace once and go on with the dependencies that it exports
        while let Some(seen_workspace_id) = unread_workspaces.pop_front() {
            followed_count += 1;
            if seen_workspaces.len() == MAXIMUM_SEEN_WORKSPACES || followed_count > MAXIMUM_FOLLOWED_DEPENDENCIES {
                break;
            }
            if !seen_workspaces.insert(seen_workspace_id) {
                continue;
            }

            // read the exported dependencies after every nearer workspace
            let exported_dependencies = self
                .list_dependencies(seen_workspace_id)
                .iter()
                .filter(|(_, is_exported)| *is_exported);
            unread_workspaces.extend(exported_dependencies.map(|(dependency_id, _)| *dependency_id));
        }
        seen_workspaces
    }

    /// Lists the dependencies of a workspace.
    fn list_dependencies(&self, workspace_id: u32) -> &[(u32, bool)] {
        self.workspace_dependencies
            .get(workspace_id as usize)
            .map_or(&[], Vec::as_slice)
    }

    /// Returns the indexes of the candidate files that a file resolves a name to. More than one index means that the
    /// build files do not settle the name. No index means that the file cannot see any candidate.
    pub fn choose_indexes(&self, from_site: FileSite, candidate_sites: &[FileSite]) -> Vec<usize> {
        // list the candidates that the file sees. a file outside the test source sets never sees a test file
        let is_visible = |candidate_site: &FileSite| from_site.is_test || !candidate_site.is_test;
        let visible_indexes: Vec<usize> = (0..candidate_sites.len())
            .filter(|candidate_index| candidate_sites.get(*candidate_index).is_some_and(is_visible))
            .collect();
        if visible_indexes.len() <= 1 {
            return visible_indexes;
        }

        // list the visible candidates that one step of the order chooses
        let list_chosen_indexes = |is_chosen: &dyn Fn(FileSite) -> bool| -> Vec<usize> {
            let is_chosen_index =
                |candidate_index: &usize| candidate_sites.get(*candidate_index).copied().is_some_and(is_chosen);
            visible_indexes.iter().copied().filter(is_chosen_index).collect()
        };

        // take the file's own source set of its own workspace first
        let is_own_workspace = |candidate_site: FileSite| candidate_site.workspace_id == from_site.workspace_id;
        let own_source_set_indexes = list_chosen_indexes(&|candidate_site| {
            is_own_workspace(candidate_site) && candidate_site.source_set == from_site.source_set
        });
        if !own_source_set_indexes.is_empty() {
            return own_source_set_indexes;
        }

        // then take the other source sets of the file's workspace that hold no tests
        let own_workspace_indexes =
            list_chosen_indexes(&|candidate_site| is_own_workspace(candidate_site) && !candidate_site.is_test);
        if !own_workspace_indexes.is_empty() {
            return own_workspace_indexes;
        }

        // then take the workspaces that the file's workspace sees. another workspace shows only its main sources
        let seen_indexes = list_chosen_indexes(&|candidate_site| {
            !candidate_site.is_test && self.sees_workspace(from_site.workspace_id, candidate_site.workspace_id)
        });

        // keep every visible candidate if the build files reach none of them
        if seen_indexes.is_empty() {
            visible_indexes
        } else {
            seen_indexes
        }
    }
}

#[cfg(test)]
impl WorkspaceBuilds {
    /// Returns the indexes of the candidate paths that a file resolves a name to.
    pub fn choose_paths(&self, from_path: &str, candidate_paths: &[&str]) -> Vec<usize> {
        // list the file's path and then the candidate paths
        let every_path: Vec<&str> = std::iter::once(from_path)
            .chain(candidate_paths.iter().copied())
            .collect();
        let to_site = |file_path: &str| {
            // mark the source set by the index of its first path
            let source_set = to_source_set(file_path);
            let source_set_index = every_path
                .iter()
                .position(|listed_path| to_source_set(listed_path) == source_set);
            FileSite {
                workspace_id: self.find_workspace(file_path),
                source_set: u32::try_from(source_set_index.unwrap()).unwrap(),
                is_test: is_test_source_set(source_set),
            }
        };
        let candidate_sites: Vec<FileSite> = candidate_paths.iter().map(|file_path| to_site(file_path)).collect();
        self.choose_indexes(to_site(from_path), &candidate_sites)
    }
}

/// Returns the pattern that a linked path stands for, in lower case. A wildcard in the name of a file stands for each
/// file of the folder, and one in the name of a folder for each file below the folders before it.
fn to_path_pattern(linked_file: &str) -> String {
    let lower_path = linked_file.to_lowercase();
    let folder_count = lower_path
        .split('/')
        .take_while(|path_segment| !path_segment.contains(['*', '?']))
        .count();
    let segment_count = lower_path.split('/').count();

    // a path with no wildcard stands for one file
    if folder_count == segment_count {
        return lower_path;
    }

    // keep the folders before the first wildcard
    let folder_names: Vec<&str> = lower_path.split('/').take(folder_count).collect();
    let wildcard_text = if folder_count + 1 == segment_count {
        "*"
    } else {
        "**"
    };
    format!("{}/{wildcard_text}", folder_names.join("/"))
}

/// Returns the name of a file's source set, which is the folder below `src`. A file outside `src` has no source set.
pub fn to_source_set(path: &str) -> &str {
    let mut path_folders = path.split('/');
    path_folders
        .by_ref()
        .find(|path_folder| *path_folder == SOURCE_SETS_FOLDER)
        .and_then(|_| path_folders.next())
        .unwrap_or_default()
}

/// Says whether a source set holds tests: `test`, `androidTest`, `integrationTest` and the like.
pub fn is_test_source_set(source_set: &str) -> bool {
    source_set.to_ascii_lowercase().contains("test")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a workspace from the folders that it depends on. The mark of a folder says whether it is exported.
    fn to_workspace(workspace_folder: &str, workspace_dependencies: &[(&str, bool)]) -> BuildWorkspace {
        BuildWorkspace {
            folder: workspace_folder.to_owned(),
            dependencies: workspace_dependencies
                .iter()
                .map(|(dependency_folder, is_exported)| WorkspaceDependency {
                    folder: (*dependency_folder).to_owned(),
                    is_exported: *is_exported,
                })
                .collect(),
            linked_files: Vec::new(),
        }
    }

    /// Builds the workspaces of the tests. `web` depends on `core`, `core` exports `api`, and `tools` stands alone.
    fn to_builds() -> WorkspaceBuilds {
        WorkspaceBuilds::new(&[
            to_workspace("", &[]),
            to_workspace("api", &[]),
            to_workspace("core", &[("api", true), ("tools", false)]),
            to_workspace("tools", &[]),
            to_workspace("web", &[("core", false), ("missing", true)]),
        ])
    }

    /// Lists the two files that declare `com.acme.Config`.
    const CONFIG_PATHS: [&str; 2] = [
        "api/src/main/java/com/acme/Config.java",
        "tools/src/main/java/com/acme/Config.java",
    ];

    #[test]
    fn takes_the_file_of_the_own_workspace() {
        let workspace_builds = to_builds();
        assert_eq!(
            workspace_builds.choose_paths("tools/src/main/java/com/acme/Cli.java", &CONFIG_PATHS),
            [1]
        );
        assert_eq!(
            workspace_builds.choose_paths("api/src/main/java/com/acme/Api.java", &CONFIG_PATHS),
            [0]
        );
    }

    #[test]
    fn follows_a_direct_dependency_and_then_the_exported_ones() {
        let workspace_builds = to_builds();

        // `web` sees `api` through `core`, and never `tools`, which `core` keeps to itself
        assert_eq!(
            workspace_builds.choose_paths("web/src/main/java/com/acme/Web.java", &CONFIG_PATHS),
            [0]
        );

        // `core` depends on both workspaces, so the build files do not settle the name
        assert_eq!(
            workspace_builds.choose_paths("core/src/main/java/com/acme/Core.java", &CONFIG_PATHS),
            [0, 1]
        );
    }

    #[test]
    fn follows_a_cycle_of_exports_once_and_stops_at_the_limit() {
        // name the workspaces and the workspace after each one. the first one follows the last one
        let workspace_folders: Vec<String> = (0..600)
            .map(|workspace_index| format!("module-{workspace_index}"))
            .collect();
        let next_folders = workspace_folders.iter().cycle().skip(1);

        // make each workspace export the next one
        let build_workspaces: Vec<BuildWorkspace> = workspace_folders
            .iter()
            .zip(next_folders)
            .map(|(workspace_folder, next_folder)| to_workspace(workspace_folder, &[(next_folder, true)]))
            .collect();

        // see the nearest workspaces up to the limit
        let workspace_builds = WorkspaceBuilds::new(&build_workspaces);
        assert!(workspace_builds.sees_workspace(0, 512));
        assert!(!workspace_builds.sees_workspace(0, 513));

        // see every workspace of a short cycle
        let short_cycle = [
            to_workspace("api", &[("core", true)]),
            to_workspace("core", &[("api", true)]),
        ];
        assert!(WorkspaceBuilds::new(&short_cycle).sees_workspace(0, 1));
    }

    #[test]
    fn follows_a_limited_number_of_dependencies() {
        // the one direct dependency exports the same 400 workspaces many times and then one more
        let shared_folders: Vec<String> = (0..400).map(|folder_index| format!("shared-{folder_index}")).collect();
        let shared_exports: Vec<(&str, bool)> = shared_folders
            .iter()
            .map(|shared_folder| (shared_folder.as_str(), true))
            .collect();

        // repeat the list up to the limit and one time more
        for (repeat_count, is_followed) in [(20, true), (21, false)] {
            let direct_exports = [shared_exports.repeat(repeat_count), vec![("last", true)]].concat();
            let mut build_workspaces = vec![
                to_workspace("app", &[("direct", true)]),
                to_workspace("last", &[]),
                to_workspace("direct", &direct_exports),
            ];
            build_workspaces.extend((shared_folders.iter()).map(|shared_folder| to_workspace(shared_folder, &[])));

            // one more round of the shared workspaces passes the limit
            assert_eq!(
                WorkspaceBuilds::new(&build_workspaces).sees_workspace(0, 1),
                is_followed
            );
        }
    }

    #[test]
    fn keeps_every_candidate_that_no_build_file_reaches() {
        let workspace_builds = to_builds();
        assert_eq!(
            workspace_builds.choose_paths("scripts/Seed.java", &CONFIG_PATHS),
            [0, 1]
        );
        assert_eq!(
            workspace_builds.choose_paths("scripts/Seed.java", &CONFIG_PATHS[..1]),
            [0]
        );
    }

    #[test]
    fn keeps_main_and_test_source_sets_apart() {
        let workspace_builds = WorkspaceBuilds::default();
        let fixture_paths = [
            "src/main/java/com/acme/Fixtures.java",
            "src/test/java/com/acme/Fixtures.java",
        ];
        assert_eq!(
            workspace_builds.choose_paths("src/main/java/com/acme/App.java", &fixture_paths),
            [0]
        );
        assert_eq!(
            workspace_builds.choose_paths("src/test/java/com/acme/AppTest.java", &fixture_paths),
            [1]
        );

        // a test file sees the main sources, and a main file never sees a test file
        assert_eq!(
            workspace_builds.choose_paths("src/test/java/com/acme/AppTest.java", &fixture_paths[..1]),
            [0]
        );
        assert_eq!(
            workspace_builds.choose_paths("src/main/java/com/acme/App.java", &fixture_paths[1..]),
            [0_usize; 0]
        );
        assert_eq!(to_source_set("api/src/androidTest/kotlin/A.kt"), "androidTest");
        assert_eq!(to_source_set("scripts/Seed.java"), "");
    }
}
