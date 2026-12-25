//! Adds each Gradle project of a snapshot that has a build file, with the projects that its `project(...)`
//! dependencies name.

use std::cell::LazyCell;
use std::collections::HashMap;

use crate::import_resolver::jvm_workspaces::WorkspaceDependencies;
use crate::import_resolver::workspace_builds::WorkspaceDependency;
use crate::read_result::build_files::gradle_build_rows::{GradleBuild, GradleProjectGroup};
use crate::read_result::build_files::gradle_settings_rows::GradleSettings;
use crate::repository_path::{join_path, to_folder_chain};

/// Holds the projects of one Gradle build.
struct GradleProjects {
    /// Holds the folder of the root project.
    root_folder: String,
    /// Lists the path and the folder of each project. The root project comes first and then the projects that the
    /// settings file includes.
    project_folders: Vec<(String, String)>,
    /// Finds a project's folder by the project's path.
    folders_by_path: HashMap<String, String>,
    /// Finds a project's path by the project's folder.
    paths_by_folder: HashMap<String, String>,
}

/// Adds each Gradle project that has a build file, with the projects that its `project(...)` dependencies name.
pub(super) fn add_gradle_dependencies(
    gradle_builds: &[(&str, Box<GradleBuild>)],
    gradle_settings: &HashMap<&str, Box<GradleSettings>>,
    workspace_dependencies: &mut WorkspaceDependencies,
) {
    for (build_folder, _) in gradle_builds {
        workspace_dependencies.add_workspace(build_folder);
    }

    // add what each build file declares. the projects of one build are listed once
    let mut projects_by_root: HashMap<&str, GradleProjects> = HashMap::new();
    for (build_folder, gradle_build) in gradle_builds {
        // find the project's build, which is the nearest folder above the project with a settings file
        let root_folder = to_folder_chain(build_folder)
            .find(|above_folder| gradle_settings.contains_key(above_folder))
            .unwrap_or(build_folder);
        let gradle_projects = projects_by_root.entry(root_folder).or_insert_with(|| {
            let root_settings = gradle_settings.get(root_folder).map(|root_settings| &**root_settings);
            GradleProjects::new(root_folder, root_settings)
        });

        // stop at the limit of the snapshot
        if !gradle_projects.add_declared_dependencies(build_folder, gradle_build, workspace_dependencies) {
            return;
        }
    }
}

impl GradleProjects {
    /// Lists the root project and the projects that the settings file includes. A folder that leaves the repository
    /// is dropped.
    fn new(root_folder: &str, root_settings: Option<&GradleSettings>) -> Self {
        // list the root project and then each included project with its folder
        let mut project_folders = vec![(":".to_owned(), root_folder.to_owned())];
        let included_projects = root_settings.map_or(&[][..], |root_settings| root_settings.projects.as_slice());
        for gradle_project in included_projects {
            let project_folder = match &gradle_project.folder {
                Some(moved_folder) => join_path(root_folder, moved_folder),
                None => to_default_folder(root_folder, &gradle_project.path),
            };
            if let Some(project_folder) = project_folder {
                project_folders.push((gradle_project.path.clone(), project_folder));
            }
        }

        // index the projects by path and by folder. the first project of a path or of a folder wins
        let to_folder_entry =
            |(project_path, project_folder): &(String, String)| (project_path.clone(), project_folder.clone());
        let to_path_entry =
            |(project_path, project_folder): &(String, String)| (project_folder.clone(), project_path.clone());
        let folders_by_path = project_folders.iter().rev().map(to_folder_entry).collect();
        let paths_by_folder = project_folders.iter().rev().map(to_path_entry).collect();
        Self {
            root_folder: root_folder.to_owned(),
            project_folders,
            folders_by_path,
            paths_by_folder,
        }
    }

    /// Adds the dependencies on other projects that one build file declares. Returns false once the snapshot is past
    /// its limit.
    fn add_declared_dependencies(
        &self,
        build_folder: &str,
        gradle_build: &GradleBuild,
        workspace_dependencies: &mut WorkspaceDependencies,
    ) -> bool {
        // list the projects that a block of the build file gives its dependencies to, once a dependency asks for them
        let own_path = self.paths_by_folder.get(build_folder).map_or(":", String::as_str);
        let every_folder = LazyCell::new(|| self.list_group_folders(GradleProjectGroup::Allprojects, own_path));
        let child_folders = LazyCell::new(|| self.list_group_folders(GradleProjectGroup::Subprojects, own_path));

        for gradle_dependency in &gradle_build.dependencies {
            // find the project that the dependency names
            let project_path = gradle_dependency.project_path.as_deref();
            let Some(dependency_folder) = project_path.and_then(|project_path| self.to_folder(project_path)) else {
                continue;
            };

            // list the projects that the declaration applies to
            let depending_folders: &[&str] = match gradle_dependency.applies_to {
                None => &[build_folder],
                Some(GradleProjectGroup::Allprojects) => &every_folder,
                Some(GradleProjectGroup::Subprojects) => &child_folders,
            };
            if !workspace_dependencies.count_read(depending_folders.len()) {
                return false;
            }

            // add the dependency to each of the projects. the configuration says whether the dependency is exported
            let is_exported =
                gradle_dependency.configuration == "api" || gradle_dependency.configuration.ends_with("Api");
            for depending_folder in depending_folders {
                let workspace_dependency = WorkspaceDependency {
                    folder: dependency_folder.clone(),
                    is_exported,
                };
                workspace_dependencies.add_dependency(depending_folder, workspace_dependency);
            }
        }
        true
    }

    /// Returns the folder of a project that a dependency names by its path.
    fn to_folder(&self, project_path: &str) -> Option<String> {
        let listed_folder = self.folders_by_path.get(project_path).cloned();
        listed_folder.or_else(|| to_default_folder(&self.root_folder, project_path))
    }

    /// Lists the folders of the projects that a declaration inside `allprojects` or `subprojects` of the project
    /// `own_path` applies to.
    fn list_group_folders(&self, project_group: GradleProjectGroup, own_path: &str) -> Vec<&str> {
        // `allprojects` holds the project itself. a child's path starts with the path of the project and a colon
        let child_prefix = format!("{}:", own_path.trim_end_matches(':'));
        let is_in_group = |project_path: &str| {
            if project_path == own_path {
                project_group == GradleProjectGroup::Allprojects
            } else {
                project_path.starts_with(&child_prefix)
            }
        };

        // keep the folders of the projects in the group
        self.project_folders
            .iter()
            .filter(|(project_path, _)| is_in_group(project_path))
            .map(|(_, project_folder)| project_folder.as_str())
            .collect()
    }
}

/// Returns the folder that a project path names if no settings file moves the project. `:services:worker` is the folder
/// `services/worker` of the build.
fn to_default_folder(root_folder: &str, project_path: &str) -> Option<String> {
    join_path(root_folder, &project_path.trim_start_matches(':').replace(':', "/"))
}

#[cfg(test)]
mod tests {
    use crate::import_resolver::jvm_workspaces::list_jvm_workspaces;
    use crate::import_resolver::jvm_workspaces::tests::{CONFIG_PATHS, list_dependency_folders, to_manifest_texts};
    use crate::import_resolver::workspace_builds::WorkspaceBuilds;

    #[test]
    fn follows_gradle_project_dependencies_in_both_notations() {
        let kotlin_files = to_manifest_texts(&[
            (
                "settings.gradle.kts",
                "include(\":api\", \":core\", \":worker\", \":tools\")",
            ),
            ("api/build.gradle.kts", ""),
            ("tools/build.gradle.kts", ""),
            ("core/build.gradle.kts", "dependencies { api(project(\":api\")) }"),
            (
                "worker/build.gradle.kts",
                "dependencies { implementation(project(\":core\")) }",
            ),
        ]);
        let groovy_files = to_manifest_texts(&[
            ("settings.gradle", "include ':api', ':core', ':worker', ':tools'"),
            ("api/build.gradle", ""),
            ("tools/build.gradle", ""),
            ("core/build.gradle", "dependencies { api project(':api') }"),
            (
                "worker/build.gradle",
                "dependencies { implementation project(':core') }",
            ),
        ]);
        for manifest_texts in [kotlin_files, groovy_files] {
            let workspace_builds = WorkspaceBuilds::new(&list_jvm_workspaces(&manifest_texts));
            assert_eq!(
                workspace_builds.choose_paths("worker/src/main/kotlin/com/acme/Worker.kt", &CONFIG_PATHS),
                [0]
            );
            assert_eq!(
                workspace_builds.choose_paths("tools/src/main/kotlin/com/acme/Cli.kt", &CONFIG_PATHS),
                [1]
            );
        }
    }

    #[test]
    fn maps_a_moved_project_and_a_dependency_of_every_subproject() {
        let settings_text = "include(\":api\", \":tools\", \":worker\")\n\
            project(\":api\").projectDir = file(\"modules/api\")\n\
            project(\":tools\").projectDir = file(\"../outside\")";
        let manifest_texts = to_manifest_texts(&[
            ("shop/settings.gradle.kts", settings_text),
            (
                "shop/build.gradle.kts",
                "subprojects { dependencies { implementation(project(\":api\")) } }",
            ),
            ("shop/modules/api/build.gradle.kts", ""),
            ("shop/worker/build.gradle.kts", ""),
            ("outside/build.gradle.kts", ""),
        ]);
        let jvm_workspaces = list_jvm_workspaces(&manifest_texts);
        let to_dependency_folders = |workspace_folder: &str| list_dependency_folders(&jvm_workspaces, workspace_folder);

        // every subproject depends on the moved project. the root project and the moved project itself do not
        assert_eq!(to_dependency_folders("shop/worker"), ["shop/modules/api"]);
        assert_eq!(to_dependency_folders("shop/modules/api"), [""; 0]);
        assert_eq!(to_dependency_folders("shop"), [""; 0]);
    }
}
