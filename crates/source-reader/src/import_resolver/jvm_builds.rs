//! Chooses among the selected files that declare one Java or Kotlin name, the way the build would.
//!
//! A workspace is a folder with a Maven or Gradle build file. A file sees its own workspace first, then the
//! workspaces that its workspace depends on.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::OnceLock;

use crate::repository_path::{to_folder, to_folder_chain};

/// Names the folder that holds a workspace's source sets.
const SOURCE_SETS_FOLDER: &str = "src";

/// Limits the workspaces that one workspace sees. The nearest dependencies come first.
const MAXIMUM_SEEN_WORKSPACES: usize = 512;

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
pub struct JvmWorkspace {
    /// Holds the workspace's folder. The repository's root is the empty folder.
    pub folder: String,
    /// Lists the workspaces that this workspace depends on.
    pub dependencies: Vec<WorkspaceDependency>,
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
pub struct JvmBuilds {
    /// Finds a workspace by its folder.
    workspace_places: HashMap<String, u32>,
    /// Lists each workspace's dependencies as the place of the other workspace and whether it is exported.
    workspace_dependencies: Vec<Vec<(u32, bool)>>,
    /// Keeps the workspaces that each workspace sees once a lookup has asked for them.
    seen_workspaces: Vec<OnceLock<HashSet<u32>>>,
}

impl JvmBuilds {
    /// Indexes the workspaces. A dependency on a folder with no build file is dropped.
    pub fn new(jvm_workspaces: &[JvmWorkspace]) -> Self {
        // mark each workspace by its place in the list
        let workspace_places: HashMap<String, u32> = (0..)
            .zip(jvm_workspaces)
            .map(|(workspace_place, jvm_workspace)| (jvm_workspace.folder.clone(), workspace_place))
            .collect();

        // list the dependencies of each workspace by the place of the other workspace
        let workspace_dependencies = jvm_workspaces
            .iter()
            .map(|jvm_workspace| {
                // drop a dependency on a folder with no build file
                jvm_workspace
                    .dependencies
                    .iter()
                    .filter_map(|workspace_dependency| {
                        Some((
                            *workspace_places.get(&workspace_dependency.folder)?,
                            workspace_dependency.is_exported,
                        ))
                    })
                    .collect()
            })
            .collect();
        Self {
            workspace_places,
            workspace_dependencies,
            seen_workspaces: jvm_workspaces.iter().map(|_| OnceLock::new()).collect(),
        }
    }

    /// Finds the workspace of a file, which is the nearest folder above the file with a build file.
    pub fn find_workspace(&self, path: &str) -> u32 {
        to_folder_chain(to_folder(path))
            .find_map(|above_folder| self.workspace_places.get(above_folder).copied())
            .unwrap_or(NO_WORKSPACE)
    }

    /// Says whether a workspace sees another workspace.
    fn sees_workspace(&self, workspace_id: u32, other_workspace_id: u32) -> bool {
        let Some(seen_workspaces) = self.seen_workspaces.get(workspace_id as usize) else {
            return false;
        };
        seen_workspaces
            .get_or_init(|| self.find_seen_workspaces(workspace_id))
            .contains(&other_workspace_id)
    }

    /// Finds the workspaces that a workspace sees. The direct dependencies come first and then the exported
    /// dependencies from there, up to the limit of one workspace.
    fn find_seen_workspaces(&self, workspace_id: u32) -> HashSet<u32> {
        // start with the direct dependencies of the workspace
        let direct_dependencies = self.list_dependencies(workspace_id).iter();
        let mut unread_workspaces: VecDeque<u32> =
            direct_dependencies.map(|(dependency_id, _)| *dependency_id).collect();
        let mut seen_workspaces = HashSet::new();

        // see each workspace once and go on with the dependencies that it exports
        while let Some(seen_workspace_id) = unread_workspaces.pop_front() {
            if seen_workspaces.len() == MAXIMUM_SEEN_WORKSPACES {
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

    /// Returns the places of the candidate files that a file resolves a name to. More than one place means that the
    /// build files do not settle the name. No place means that the file cannot see any candidate.
    pub fn choose_places(&self, from_site: FileSite, candidate_sites: &[FileSite]) -> Vec<usize> {
        // list the candidates that the file sees. a file outside the test source sets never sees a test file
        let is_visible = |candidate_site: &FileSite| from_site.is_test || !candidate_site.is_test;
        let visible_places: Vec<usize> = (0..candidate_sites.len())
            .filter(|candidate_place| candidate_sites.get(*candidate_place).is_some_and(is_visible))
            .collect();
        if visible_places.len() <= 1 {
            return visible_places;
        }

        // list the visible candidates that one step of the order chooses
        let list_places = |is_chosen: &dyn Fn(FileSite) -> bool| -> Vec<usize> {
            let is_chosen_place =
                |candidate_place: &usize| candidate_sites.get(*candidate_place).copied().is_some_and(is_chosen);
            visible_places.iter().copied().filter(is_chosen_place).collect()
        };

        // take the file's own source set of its own workspace first
        let is_own_workspace = |candidate_site: FileSite| candidate_site.workspace_id == from_site.workspace_id;
        let own_set_places = list_places(&|candidate_site| {
            is_own_workspace(candidate_site) && candidate_site.source_set == from_site.source_set
        });
        if !own_set_places.is_empty() {
            return own_set_places;
        }

        // then take the other source sets of the file's workspace that hold no tests
        let own_places = list_places(&|candidate_site| is_own_workspace(candidate_site) && !candidate_site.is_test);
        if !own_places.is_empty() {
            return own_places;
        }

        // then take the workspaces that the file's workspace sees. another workspace shows only its main sources
        let seen_places = list_places(&|candidate_site| {
            !candidate_site.is_test && self.sees_workspace(from_site.workspace_id, candidate_site.workspace_id)
        });

        // keep every visible candidate if the build files reach none of them
        if seen_places.is_empty() {
            visible_places
        } else {
            seen_places
        }
    }
}

#[cfg(test)]
impl JvmBuilds {
    /// Returns the places of the candidate paths that a file resolves a name to.
    pub fn choose_paths(&self, from_path: &str, candidate_paths: &[&str]) -> Vec<usize> {
        // list the file's path and then the candidate paths
        let every_path: Vec<&str> = std::iter::once(from_path)
            .chain(candidate_paths.iter().copied())
            .collect();
        let to_site = |path: &str| {
            // mark the source set by the place of its first path
            let source_set = to_source_set(path);
            let source_set_place = every_path
                .iter()
                .position(|listed_path| to_source_set(listed_path) == source_set);
            FileSite {
                workspace_id: self.find_workspace(path),
                source_set: u32::try_from(source_set_place.unwrap()).unwrap(),
                is_test: is_test_source_set(source_set),
            }
        };
        let candidate_sites: Vec<FileSite> = candidate_paths.iter().map(|path| to_site(path)).collect();
        self.choose_places(to_site(from_path), &candidate_sites)
    }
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
    fn to_workspace(workspace_folder: &str, workspace_dependencies: &[(&str, bool)]) -> JvmWorkspace {
        JvmWorkspace {
            folder: workspace_folder.to_owned(),
            dependencies: workspace_dependencies
                .iter()
                .map(|(dependency_folder, is_exported)| WorkspaceDependency {
                    folder: (*dependency_folder).to_owned(),
                    is_exported: *is_exported,
                })
                .collect(),
        }
    }

    /// Builds the workspaces of the tests. `web` depends on `core`, `core` exports `api`, and `tools` stands alone.
    fn to_builds() -> JvmBuilds {
        JvmBuilds::new(&[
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
        let jvm_builds = to_builds();
        assert_eq!(
            jvm_builds.choose_paths("tools/src/main/java/com/acme/Cli.java", &CONFIG_PATHS),
            [1]
        );
        assert_eq!(
            jvm_builds.choose_paths("api/src/main/java/com/acme/Api.java", &CONFIG_PATHS),
            [0]
        );
    }

    #[test]
    fn follows_a_direct_dependency_and_then_the_exported_ones() {
        let jvm_builds = to_builds();

        // `web` sees `api` through `core`, and never `tools`, which `core` keeps to itself
        assert_eq!(
            jvm_builds.choose_paths("web/src/main/java/com/acme/Web.java", &CONFIG_PATHS),
            [0]
        );

        // `core` depends on both workspaces, so the build files do not settle the name
        assert_eq!(
            jvm_builds.choose_paths("core/src/main/java/com/acme/Core.java", &CONFIG_PATHS),
            [0, 1]
        );
    }

    #[test]
    fn follows_a_cycle_of_exports_once_and_stops_at_the_limit() {
        // name the workspaces and the workspace after each one. the first one follows the last one
        let workspace_folders: Vec<String> = (0..600)
            .map(|workspace_place| format!("module-{workspace_place}"))
            .collect();
        let next_folders = workspace_folders.iter().cycle().skip(1);

        // make each workspace export the next one
        let jvm_workspaces: Vec<JvmWorkspace> = workspace_folders
            .iter()
            .zip(next_folders)
            .map(|(workspace_folder, next_folder)| to_workspace(workspace_folder, &[(next_folder, true)]))
            .collect();

        // see the nearest workspaces up to the limit
        let jvm_builds = JvmBuilds::new(&jvm_workspaces);
        assert!(jvm_builds.sees_workspace(0, 512));
        assert!(!jvm_builds.sees_workspace(0, 513));

        // see every workspace of a short cycle
        let short_cycle = [
            to_workspace("api", &[("core", true)]),
            to_workspace("core", &[("api", true)]),
        ];
        assert!(JvmBuilds::new(&short_cycle).sees_workspace(0, 1));
    }

    #[test]
    fn keeps_every_candidate_that_no_build_file_reaches() {
        let jvm_builds = to_builds();
        assert_eq!(jvm_builds.choose_paths("scripts/Seed.java", &CONFIG_PATHS), [0, 1]);
        assert_eq!(jvm_builds.choose_paths("scripts/Seed.java", &CONFIG_PATHS[..1]), [0]);
    }

    #[test]
    fn keeps_main_and_test_source_sets_apart() {
        let jvm_builds = JvmBuilds::default();
        let fixture_paths = [
            "src/main/java/com/acme/Fixtures.java",
            "src/test/java/com/acme/Fixtures.java",
        ];
        assert_eq!(
            jvm_builds.choose_paths("src/main/java/com/acme/App.java", &fixture_paths),
            [0]
        );
        assert_eq!(
            jvm_builds.choose_paths("src/test/java/com/acme/AppTest.java", &fixture_paths),
            [1]
        );

        // a test file sees the main sources, and a main file never sees a test file
        assert_eq!(
            jvm_builds.choose_paths("src/test/java/com/acme/AppTest.java", &fixture_paths[..1]),
            [0]
        );
        assert_eq!(
            jvm_builds.choose_paths("src/main/java/com/acme/App.java", &fixture_paths[1..]),
            [0_usize; 0]
        );
        assert_eq!(to_source_set("api/src/androidTest/kotlin/A.kt"), "androidTest");
        assert_eq!(to_source_set("scripts/Seed.java"), "");
    }
}
