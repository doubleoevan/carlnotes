//! Lists the .NET projects of a snapshot: the project that owns a file, the projects that a project references and the
//! usings that count in each file of a project.
//!
//! A build file is read as written. An item with a condition counts, because it holds in some build. A path counts only
//! if its properties are plain text and the path leads to a selected file.

mod build_files;
mod implicit_usings;
mod project_properties;
mod project_reader;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, PoisonError};

use crate::import_resolver::dotnet_projects::build_files::BuildFiles;
pub use crate::import_resolver::dotnet_projects::build_files::is_dotnet_manifest;
use crate::import_resolver::dotnet_projects::project_reader::{MAXIMUM_READ_STEPS, ProjectReader};
use crate::import_resolver::workspace_builds::{BuildWorkspace, WorkspaceBuilds, WorkspaceDependency};
use crate::package_manifests::dotnet_solution::PROJECT_FILE_ENDING;
use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::dotnet_build_file_rows::{DotnetBuildFilePart, DotnetUsing};
use crate::repository_path::to_folder;

/// Limits the usings of one project.
const MAXIMUM_PROJECT_USINGS: usize = 256;

/// Holds the .NET projects of a snapshot.
#[derive(Debug, Default)]
pub struct DotnetProjects {
    /// Holds the folder of each project with the projects that it references and the files that it links.
    pub workspace_builds: WorkspaceBuilds,
    /// Lists the usings of each project by the index of its folder.
    project_usings: Vec<Vec<DotnetUsing>>,
    /// Holds what each project file leads to by the project file's path.
    project_links: HashMap<String, ProjectLinks>,
    /// Lists the packages that a build file or a `packages.config` names, in lower case.
    declared_packages: HashSet<String>,
    /// Holds what each build file and solution declares by its path, until the reading of the file takes it.
    package_manifests: Mutex<HashMap<String, PackageManifest>>,
}

/// Holds the selected files that a project file leads to.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
struct ProjectLinks {
    /// Lists the parts of the build files that count for the project in the order in which the build reads them.
    build_file_parts: Vec<DotnetBuildFilePart>,
    /// Lists the project files that the project references.
    project_paths: Vec<String>,
    /// Says whether the limit for all projects together ended the lists too early.
    is_incomplete: bool,
}

/// Holds what the project files of one folder declare.
#[derive(Default)]
struct FolderProject {
    /// Lists the folders of the referenced projects.
    dependency_folders: Vec<String>,
    /// Lists the source files and folders that the project compiles from other folders.
    linked_files: Vec<String>,
    /// Lists the usings that count in each file of the project.
    usings: Vec<DotnetUsing>,
}

impl DotnetProjects {
    /// Reads the projects of a snapshot from its manifests.
    pub fn read(manifest_texts: &[(String, String)]) -> Self {
        let build_files = BuildFiles::read(manifest_texts);
        let mut read_budget = ReadBudget::new(MAXIMUM_READ_STEPS);
        let mut project_links = HashMap::new();
        let mut folder_projects: BTreeMap<&str, FolderProject> = BTreeMap::new();

        // read each project. the project files of one folder share the files below it
        for project_path in build_files.list_project_paths() {
            let mut project_reader = ProjectReader::new(&build_files, project_path);
            project_reader.read_build_files(&mut read_budget);
            let project_paths = project_reader.list_referenced_projects(&mut read_budget);
            let folder_project = folder_projects.entry(to_folder(project_path)).or_default();

            // add the projects, the linked files and the usings
            let dependency_folders = project_paths
                .iter()
                .map(|referenced_path| to_folder(referenced_path).to_owned());
            folder_project.dependency_folders.extend(dependency_folders);
            folder_project
                .linked_files
                .extend(project_reader.list_linked_files(&mut read_budget));
            add_usings(&mut folder_project.usings, project_reader.list_usings(&mut read_budget));

            // keep what the project file leads to for its package rows
            project_links.insert(
                project_path.to_owned(),
                ProjectLinks {
                    build_file_parts: project_reader.file_parts,
                    project_paths,
                    is_incomplete: read_budget.is_used_up(),
                },
            );
        }
        let dotnet_projects = Self::index_projects(folder_projects);
        Self {
            project_links,
            declared_packages: build_files.list_declared_packages(),
            package_manifests: Mutex::new(build_files.into_manifests()),
            ..dotnet_projects
        }
    }

    /// Lists the projects by the index of their folders.
    fn index_projects(folder_projects: BTreeMap<&str, FolderProject>) -> Self {
        let mut project_usings = Vec::with_capacity(folder_projects.len());
        let mut build_workspaces = Vec::with_capacity(folder_projects.len());
        for (project_folder, folder_project) in folder_projects {
            project_usings.push(folder_project.usings);

            // a project sees what the projects that it references see
            let dependency_folders = folder_project.dependency_folders.into_iter();
            build_workspaces.push(BuildWorkspace {
                folder: project_folder.to_owned(),
                dependencies: dependency_folders
                    .map(|dependency_folder| WorkspaceDependency {
                        folder: dependency_folder,
                        is_exported: true,
                    })
                    .collect(),
                linked_files: folder_project.linked_files,
            });
        }
        Self {
            workspace_builds: WorkspaceBuilds::new(&build_workspaces),
            project_usings,
            ..Self::default()
        }
    }

    /// Lists the usings of each project by the index of its folder.
    pub fn list_project_usings(&self) -> &[Vec<DotnetUsing>] {
        &self.project_usings
    }

    /// Lists the packages that a build file or a `packages.config` names, in lower case.
    pub fn list_declared_packages(&self) -> &HashSet<String> {
        &self.declared_packages
    }

    /// Lists the packages that the repository can build itself, in lower case. The name of each project file counts as
    /// the name of its package. A `PackageId` in the project is not read.
    pub fn list_built_packages(&self) -> HashSet<String> {
        let project_paths = self.project_links.keys();
        project_paths
            .filter_map(|project_path| {
                // take the file's name without its folder and its ending
                let (_, file_name) = project_path.rsplit_once('/').unwrap_or(("", project_path));
                Some(file_name.strip_suffix(PROJECT_FILE_ENDING)?.to_lowercase())
            })
            .collect()
    }

    /// Returns the selected files that a project file leads to. A file that is no project leads to none.
    fn find_links(&self, file_path: &str) -> ProjectLinks {
        self.project_links.get(file_path).cloned().unwrap_or_default()
    }

    /// Drops what the build files declare, for a read that returns no package rows.
    pub fn drop_manifests(&mut self) {
        self.package_manifests = Mutex::default();
    }

    /// Takes what a build file, a `packages.config` or a solution declares, or nothing for any other file. The resolver
    /// has read the file already, and a second reading would hold its rows twice.
    pub fn take_manifest(&self, manifest_path: &str) -> Option<PackageManifest> {
        let mut package_manifests = self.package_manifests.lock().unwrap_or_else(PoisonError::into_inner);
        let mut package_manifest = package_manifests.remove(manifest_path)?;
        drop(package_manifests);

        // add the build files that count for a project and the projects that it references
        if let PackageManifest::DotnetBuildFile(build_file) = &mut package_manifest {
            let project_links = self.find_links(manifest_path);
            build_file.build_file_parts = project_links.build_file_parts;
            build_file.project_paths = project_links.project_paths;

            // a project that the limit leaves out has unread rows from its first line on
            if project_links.is_incomplete {
                build_file.first_unread_line = Some(1);
            }
        }
        Some(package_manifest)
    }
}

/// Adds the usings of a project file to those of its folder, each one once.
fn add_usings(folder_usings: &mut Vec<DotnetUsing>, new_usings: Vec<DotnetUsing>) {
    for new_using in new_usings {
        if folder_usings.len() < MAXIMUM_PROJECT_USINGS && !folder_usings.contains(&new_using) {
            folder_usings.push(new_using);
        }
    }
}

#[cfg(test)]
mod tests;
