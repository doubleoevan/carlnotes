//! Lists the Maven modules and the Gradle projects of a snapshot with the modules and projects that each one
//! depends on.
//!
//! A build file is read as written. A dependency counts only if a literal or a property of the build names another
//! module or project of the snapshot.

mod gradle_projects;
mod maven_modules;

use std::collections::HashMap;

use crate::import_resolver::jvm_workspaces::gradle_projects::add_gradle_dependencies;
use crate::import_resolver::jvm_workspaces::maven_modules::add_maven_dependencies;
use crate::import_resolver::workspace_builds::{BuildWorkspace, WorkspaceDependency};
use crate::package_manifests::gradle_build::read_gradle_build;
use crate::package_manifests::gradle_settings::read_gradle_settings;
use crate::package_manifests::maven_pom::read_maven_pom;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::gradle_build_rows::GradleBuild;
use crate::read_result::build_files::gradle_settings_rows::GradleSettings;
use crate::read_result::build_files::maven_pom_rows::MavenPom;
use crate::repository_path::{to_file_name, to_folder};

/// Names a module's build file and the file that a parent's `relativePath` leads to by default.
const POM_FILE_NAME: &str = "pom.xml";

/// Limits the dependencies that are read for the workspaces of a snapshot. A module reads each inherited dependency
/// anew, and a project each dependency that a block of another project gives it.
const MAXIMUM_READ_DEPENDENCIES: usize = 500_000;

/// Collects the dependencies of each workspace while the build files are read.
#[derive(Default)]
struct WorkspaceDependencies {
    /// Lists a workspace's dependencies by the workspace's folder.
    by_folder: HashMap<String, Vec<WorkspaceDependency>>,
    /// Counts the dependencies read so far.
    read_count: usize,
}

impl WorkspaceDependencies {
    /// Adds a workspace that can have no dependency.
    fn add_workspace(&mut self, workspace_folder: &str) {
        self.by_folder.entry(workspace_folder.to_owned()).or_default();
    }

    /// Counts dependencies that are read next. Returns false once the snapshot is past its limit.
    fn count_read(&mut self, dependency_count: usize) -> bool {
        self.read_count += dependency_count;
        self.read_count <= MAXIMUM_READ_DEPENDENCIES
    }

    /// Adds a dependency of a workspace. A folder with no build file is no workspace, and no workspace depends on
    /// itself.
    fn add_dependency(&mut self, workspace_folder: &str, workspace_dependency: WorkspaceDependency) {
        if let Some(folder_dependencies) = self.by_folder.get_mut(workspace_folder)
            && workspace_dependency.folder != workspace_folder
        {
            folder_dependencies.push(workspace_dependency);
        }
    }
}

/// Lists the workspaces of a snapshot's build files in path order of their folders.
pub fn list_jvm_workspaces(manifest_texts: &[(String, String)]) -> Vec<BuildWorkspace> {
    let mut maven_poms: HashMap<&str, Box<MavenPom>> = HashMap::new();
    let mut gradle_builds: Vec<(&str, Box<GradleBuild>)> = Vec::new();
    let mut gradle_settings: HashMap<&str, Box<GradleSettings>> = HashMap::new();

    // read each build file. a folder with two settings files keeps the first one
    for (manifest_path, manifest_text) in manifest_texts {
        let workspace_folder = to_folder(manifest_path);
        let package_manifest = match to_file_name(manifest_path) {
            POM_FILE_NAME => read_maven_pom(manifest_path, manifest_text),
            "build.gradle" | "build.gradle.kts" => read_gradle_build(manifest_path, manifest_text),
            "settings.gradle" | "settings.gradle.kts" => read_gradle_settings(manifest_path, manifest_text),
            _ => None,
        };
        match package_manifest {
            Some(PackageManifest::MavenPom(maven_pom)) => {
                maven_poms.entry(workspace_folder).or_insert(maven_pom);
            }
            Some(PackageManifest::GradleBuild(gradle_build)) => gradle_builds.push((workspace_folder, gradle_build)),
            Some(PackageManifest::GradleSettings(settings_file)) => {
                gradle_settings.entry(workspace_folder).or_insert(settings_file);
            }
            _ => {}
        }
    }

    // join what Maven and Gradle say about each folder
    let mut workspace_dependencies = WorkspaceDependencies::default();
    add_maven_dependencies(&maven_poms, &mut workspace_dependencies);
    add_gradle_dependencies(&gradle_builds, &gradle_settings, &mut workspace_dependencies);

    // list the workspaces in path order of their folders
    let mut jvm_workspaces: Vec<BuildWorkspace> = workspace_dependencies
        .by_folder
        .into_iter()
        .map(|(workspace_folder, folder_dependencies)| BuildWorkspace {
            folder: workspace_folder,
            dependencies: folder_dependencies,
            linked_files: Vec::new(),
        })
        .collect();
    jvm_workspaces.sort_by(|first_workspace, second_workspace| first_workspace.folder.cmp(&second_workspace.folder));
    jvm_workspaces
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the two files that declare `com.acme.Config`.
    pub(super) const CONFIG_PATHS: [&str; 2] = [
        "api/src/main/java/com/acme/Config.java",
        "tools/src/main/java/com/acme/Config.java",
    ];

    /// Pairs each build file's path with its text.
    pub(super) fn to_manifest_texts(build_files: &[(&str, &str)]) -> Vec<(String, String)> {
        build_files
            .iter()
            .map(|(path, manifest_text)| ((*path).to_owned(), (*manifest_text).to_owned()))
            .collect()
    }

    /// Lists the folders that the workspace of a folder depends on.
    pub(super) fn list_dependency_folders<'workspaces>(
        jvm_workspaces: &'workspaces [BuildWorkspace],
        workspace_folder: &str,
    ) -> Vec<&'workspaces str> {
        // find the workspace of the folder
        let build_workspace = jvm_workspaces
            .iter()
            .find(|build_workspace| build_workspace.folder == workspace_folder);

        // read a folder with no workspace as a folder with no dependencies
        let folder_dependencies =
            build_workspace.map_or(&[][..], |build_workspace| build_workspace.dependencies.as_slice());
        folder_dependencies
            .iter()
            .map(|workspace_dependency| workspace_dependency.folder.as_str())
            .collect()
    }
}
