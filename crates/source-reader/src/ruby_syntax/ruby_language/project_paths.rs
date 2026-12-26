//! Finds a selected file by its path below the folder of its project.

use super::paths_by_name::{PathsByName, to_name_key};
use crate::import_resolver::linked_projects::NO_PROJECT;
use crate::repository_path::{join_path, strip_folder};
use crate::untyped_languages::link_index::LinkIndex;

/// Limits the projects that can name one file by its path. They are the file's own project and the ones around it.
const MAXIMUM_OUTER_PROJECTS: usize = 4;

/// Holds the selected files by their paths below their projects.
#[derive(Clone, Debug, Default)]
pub(super) struct ProjectPaths {
    /// Finds the files by the keys of these paths.
    file_paths: PathsByName,
}

impl ProjectPaths {
    /// Adds every selected file.
    pub(super) fn add_project_paths(&mut self, link_index: &LinkIndex<'_>) {
        let linked_projects = link_index.linked_projects;
        for (path_index, file_path) in (0..).zip(link_index.list_selected_paths()) {
            // find the projects around the file's own one too. a folder in `lib` counts as a project if it holds `app`
            let own_project = linked_projects.find_project_folder(file_path);
            let outer_projects = std::iter::successors(Some(own_project), |(inner_folder, _)| {
                let outer_project = linked_projects.find_project_folder(inner_folder);
                (!inner_folder.is_empty() && outer_project.1 != NO_PROJECT).then_some(outer_project)
            });

            // keep the path below each of them
            for (project_folder, project_id) in outer_projects.take(MAXIMUM_OUTER_PROJECTS) {
                if let Some(project_path) = strip_folder(file_path, project_folder) {
                    self.file_paths
                        .add_file(to_name_key(project_path), project_id, path_index);
                }
            }
        }

        // sort the files for the search
        self.file_paths.sort_paths();
    }

    /// Finds the file with a path below the folder of a project, or else below the folder of one that it requires.
    pub(super) fn find_file<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        project_path: &str,
    ) -> Option<&'read str> {
        // look in the project's own folder first, where a file can belong to a project inside it
        let linked_projects = link_index.linked_projects;
        let own_folder = linked_projects.list_seen_folders(project_id).next().unwrap_or_default();
        let own_file = join_path(own_folder, project_path).and_then(|own_path| link_index.find_path(&own_path));

        // look for the path below the folder of each project that it requires
        own_file.or_else(|| {
            let name_key = to_name_key(project_path);
            let mut seen_files = self.file_paths.list_seen_files(linked_projects, project_id, name_key);
            let path_index = seen_files.next()?;
            link_index.list_selected_paths().get(path_index as usize).copied()
        })
    }
}
