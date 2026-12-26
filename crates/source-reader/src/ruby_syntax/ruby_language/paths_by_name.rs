//! Finds the selected files and the folders by the key of a name: the constant or the template that their paths name, or
//! the path below their project.

use std::hash::{DefaultHasher, Hasher};

use crate::import_resolver::linked_projects::{LinkedProjects, MAXIMUM_CLASS_FILES};

/// Stands for the index of a folder, which names a module with no file of its own.
const FOLDER_INDEX: u32 = u32::MAX;

/// Holds one path. The paths sort by the name, by the project and by their own order.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct NamedPath {
    /// Holds the key of the name.
    name_key: u64,
    /// Marks the project of the file.
    project_id: u32,
    /// Marks the file by its index among the selected paths.
    path_index: u32,
}

/// Holds the paths by their names.
#[derive(Clone, Debug, Default)]
pub(super) struct PathsByName {
    /// Lists the paths in order.
    named_paths: Vec<NamedPath>,
}

/// Says what the paths of a name are.
#[derive(Debug)]
pub(super) enum PathMatch {
    /// Lists the files by their index among the selected paths.
    Files(Vec<u32>),
    /// Marks a folder, which stands for a module.
    Folder,
}

impl PathsByName {
    /// Adds a file. The paths have to be sorted before the next search.
    pub(super) fn add_file(&mut self, name_key: u64, project_id: u32, path_index: u32) {
        self.named_paths.push(NamedPath {
            name_key,
            project_id,
            path_index,
        });
    }

    /// Adds a folder.
    pub(super) fn add_folder(&mut self, name_key: u64, project_id: u32) {
        self.add_file(name_key, project_id, FOLDER_INDEX);
    }

    /// Sorts the paths for the search and keeps each one once.
    pub(super) fn sort_paths(&mut self) {
        self.named_paths.sort_unstable();
        self.named_paths.dedup();
        self.named_paths.shrink_to_fit();
    }

    /// Finds the paths of a name in the project, or else in the projects that it requires. A file wins over a folder of
    /// the same name.
    pub(super) fn find_seen_paths(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        name_key: u64,
    ) -> Option<PathMatch> {
        let seen_paths = self.list_seen_paths(linked_projects, project_id, name_key);
        match seen_paths.first()?.path_index {
            // a folder comes last in the order
            FOLDER_INDEX => Some(PathMatch::Folder),
            _ => {
                let seen_files = list_file_indexes(seen_paths).take(MAXIMUM_CLASS_FILES);
                Some(PathMatch::Files(seen_files.collect()))
            }
        }
    }

    /// Lists every file of a name in the project, or else in the first project with one that it requires.
    pub(super) fn list_seen_files(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        name_key: u64,
    ) -> impl Iterator<Item = u32> {
        list_file_indexes(self.list_seen_paths(linked_projects, project_id, name_key))
    }

    /// Finds the only file of a name in all projects, with its project. Finds none if a second file has the name.
    pub(super) fn find_single_file(&self, name_key: u64) -> Option<(u32, u32)> {
        let paths_with_name = self.list_paths_with_name(name_key).iter();
        let mut files_with_name = paths_with_name.filter(|named_path| named_path.path_index != FOLDER_INDEX);
        let single_file = files_with_name.next()?;

        // leave out a name with a second file
        files_with_name
            .next()
            .is_none()
            .then_some((single_file.path_index, single_file.project_id))
    }

    /// Lists the paths of a name in the project, or else in the first project with one that it requires.
    fn list_seen_paths(&self, linked_projects: &LinkedProjects, project_id: u32, name_key: u64) -> &[NamedPath] {
        let paths_with_name = self.list_paths_with_name(name_key);
        let own_project_paths = list_project_paths(paths_with_name, project_id);
        if paths_with_name.is_empty() || !own_project_paths.is_empty() {
            return own_project_paths;
        }

        // most names have few paths, so look for the project of each one among the required ones
        let seen_projects = linked_projects.list_seen_projects(project_id);
        if paths_with_name.len() <= seen_projects.len() {
            let is_seen_path = |named_path: &&NamedPath| seen_projects.binary_search(&named_path.project_id).is_ok();
            let seen_path = paths_with_name.iter().find(is_seen_path);
            return seen_path.map_or(&[], |seen_path| {
                list_project_paths(paths_with_name, seen_path.project_id)
            });
        }

        // look for each required project. both lists are in rising order, so this finds the same project
        let mut project_paths = seen_projects
            .iter()
            .map(|seen_project| list_project_paths(paths_with_name, *seen_project));
        project_paths
            .find(|project_paths| !project_paths.is_empty())
            .unwrap_or_default()
    }

    /// Lists every path of a name.
    fn list_paths_with_name(&self, name_key: u64) -> &[NamedPath] {
        let first_index = self
            .named_paths
            .partition_point(|named_path| named_path.name_key < name_key);

        // take the paths that share the key
        let later_paths = &self.named_paths[first_index..];
        let path_count = later_paths.partition_point(|named_path| named_path.name_key == name_key);
        &later_paths[..path_count]
    }
}

/// Returns the key of a name that has to match a path letter by letter.
pub(super) fn to_name_key(name_text: &str) -> u64 {
    let mut name_hasher = DefaultHasher::new();
    name_hasher.write(name_text.as_bytes());
    name_hasher.finish()
}

/// Lists the paths of one project among those of a name.
fn list_project_paths(paths_with_name: &[NamedPath], project_id: u32) -> &[NamedPath] {
    let first_index = paths_with_name.partition_point(|named_path| named_path.project_id < project_id);
    let later_paths = &paths_with_name[first_index..];
    let path_count = later_paths.partition_point(|named_path| named_path.project_id == project_id);
    &later_paths[..path_count]
}

/// Lists the indexes of the files among some paths.
fn list_file_indexes(paths_with_name: &[NamedPath]) -> impl Iterator<Item = u32> {
    let path_indexes = paths_with_name.iter().map(|named_path| named_path.path_index);
    path_indexes.filter(|path_index| *path_index != FOLDER_INDEX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_files_of_the_project_itself_first() {
        // let project 0 require project 1
        let mut linked_projects = LinkedProjects::default();
        linked_projects.add_project("app", "app", vec![1]);
        linked_projects.add_project("kit", "kit", Vec::new());

        // give both projects the name 7, one of them the name 8 and none that project 0 sees the name 9
        let mut named_paths = PathsByName::default();
        for (name_key, project_id, path_index) in [(7, 1, 30), (7, 0, 5), (8, 1, 31), (8, 1, 32), (9, 2, 40)] {
            named_paths.add_file(name_key, project_id, path_index);
        }
        named_paths.add_folder(7, 0);
        named_paths.add_folder(6, 0);
        named_paths.sort_paths();

        // compare the found files, and the folder by itself
        let list_file_indexes = |name_key| match named_paths.find_seen_paths(&linked_projects, 0, name_key) {
            Some(PathMatch::Files(file_indexes)) => file_indexes,
            Some(PathMatch::Folder) => vec![FOLDER_INDEX],
            None => Vec::new(),
        };
        assert_eq!(list_file_indexes(7), [5]);
        assert_eq!(list_file_indexes(8), [31, 32]);
        assert_eq!(list_file_indexes(6), [FOLDER_INDEX]);
        assert_eq!(list_file_indexes(9), [0_u32; 0]);

        // expect a file of any project only if no other one has the name
        assert_eq!(named_paths.find_single_file(9), Some((40, 2)));
        assert_eq!(named_paths.find_single_file(7), None);
    }
}
