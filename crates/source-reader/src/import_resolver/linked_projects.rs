//! Holds the selected projects of a language whose projects require each other. A project is a folder with a manifest.
//! In Ruby a folder with a Rails application or an `app` folder is one too.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::OnceLock;

use crate::repository_path::{strip_folder, to_folder, to_folder_chain};

/// Marks a file that no selected project holds.
pub const NO_PROJECT: u32 = u32::MAX;

/// Limits the files that one class name leads to.
pub const MAXIMUM_CLASS_FILES: usize = 8;

/// Limits the projects that one project sees through its requirements. The nearest requirements come first.
const MAXIMUM_SEEN_PROJECTS: usize = 512;

/// Limits the requirements that the search for them reads, because hundreds of projects can all require each other.
const MAXIMUM_READ_REQUIREMENTS: usize = 8192;

/// Holds one selected project.
#[derive(Debug)]
struct LinkedProject {
    /// Holds the project's own folder.
    project_folder: String,
    /// Holds the folder that the project's code calls its root. The repository's root is the empty folder.
    root_folder: String,
    /// Lists the selected projects that the project requires by name.
    required_projects: Vec<u32>,
}

/// Holds the selected projects of one language.
#[derive(Debug, Default)]
pub struct LinkedProjects {
    /// Lists the projects in the order of their folders.
    projects: Vec<LinkedProject>,
    /// Finds a project by its folder.
    project_ids: HashMap<String, u32>,
    /// Keeps the projects that each project sees once a lookup has asked for them, in rising order.
    seen_projects: Vec<OnceLock<Vec<u32>>>,
}

impl LinkedProjects {
    /// Adds a project with the selected projects that it requires. Its mark is its index in the order of the calls. The
    /// part of an app names the app's folder as its root.
    pub fn add_project(&mut self, project_folder: &str, root_folder: &str, required_projects: Vec<u32>) {
        let project_id = u32::try_from(self.projects.len()).unwrap_or(NO_PROJECT);
        self.project_ids.insert(project_folder.to_owned(), project_id);
        self.seen_projects.push(OnceLock::new());
        self.projects.push(LinkedProject {
            project_folder: project_folder.to_owned(),
            root_folder: root_folder.to_owned(),
            required_projects,
        });
    }

    /// Finds the project of a file, which is the nearest folder above the file that is a project.
    pub fn find_project(&self, file_path: &str) -> u32 {
        self.find_project_folder(file_path).1
    }

    /// Finds the project of a file with the project's own folder. A file outside every project belongs to the
    /// repository's root.
    pub fn find_project_folder<'path>(&self, file_path: &'path str) -> (&'path str, u32) {
        let mut above_folders = to_folder_chain(to_folder(file_path));
        let found_project = above_folders.find_map(|above_folder| {
            let project_id = self.project_ids.get(above_folder)?;
            Some((above_folder, *project_id))
        });
        found_project.unwrap_or(("", NO_PROJECT))
    }

    /// Lists the folder of a project and those of the projects that it requires.
    pub fn list_seen_folders(&self, project_id: u32) -> impl Iterator<Item = &str> {
        let seen_projects = self.list_seen_projects(project_id).iter().copied();
        [project_id].into_iter().chain(seen_projects).map(|seen_project| {
            self.projects
                .get(seen_project as usize)
                .map_or("", |linked_project| linked_project.project_folder.as_str())
        })
    }

    /// Returns the folder that a project's code calls its root. A file outside every project belongs to the repository's
    /// root.
    pub fn root_folder(&self, project_id: u32) -> &str {
        self.projects
            .get(project_id as usize)
            .map_or("", |linked_project| linked_project.root_folder.as_str())
    }

    /// Lists the projects that a project requires directly or through another project, in rising order.
    pub fn list_seen_projects(&self, project_id: u32) -> &[u32] {
        self.seen_projects
            .get(project_id as usize)
            .map_or(&[], |seen_projects| {
                seen_projects.get_or_init(|| self.find_seen_projects(project_id))
            })
    }

    /// Finds the projects that a project sees, in rising order. The search reads the nearest requirements first and
    /// stops at the limits.
    fn find_seen_projects(&self, project_id: u32) -> Vec<u32> {
        let mut unread_projects = VecDeque::from([project_id]);
        let mut seen_projects = HashSet::from([project_id]);
        let mut remaining_requirements = MAXIMUM_READ_REQUIREMENTS;

        // read the requirements of one project after another
        while let Some(unread_project) = unread_projects.pop_front() {
            let required_projects = self
                .projects
                .get(unread_project as usize)
                .map_or(&[][..], |linked_project| linked_project.required_projects.as_slice());

            // go on from each project that no earlier step has seen
            for required_project in required_projects.iter().take(remaining_requirements) {
                if seen_projects.len() <= MAXIMUM_SEEN_PROJECTS && seen_projects.insert(*required_project) {
                    unread_projects.push_back(*required_project);
                }
            }
            remaining_requirements = remaining_requirements.saturating_sub(required_projects.len());
        }

        // leave out the project itself and sort the others for a search
        seen_projects.remove(&project_id);
        let mut sorted_projects: Vec<u32> = seen_projects.into_iter().collect();
        sorted_projects.sort_unstable();
        sorted_projects
    }
}

/// Finds the projects of a package name with their folders. The folders are in the order of the names in their paths,
/// so `packages/kit/tools` stands beside `packages/kit` and not after `packages/kit-old`.
#[derive(Debug, Default)]
pub struct ProjectsByName<'files> {
    /// Lists the projects of each name.
    named_projects: HashMap<&'files str, Vec<(u32, &'files str)>>,
}

impl<'files> ProjectsByName<'files> {
    /// Groups the projects by their names. Each entry holds a name, the project's mark and its folder.
    pub fn new(package_names: impl Iterator<Item = (&'files str, u32, &'files str)>) -> Self {
        let mut projects_by_name = Self::default();
        for (package_name, project_id, project_folder) in package_names {
            let named_projects = projects_by_name.named_projects.entry(package_name).or_default();
            named_projects.push((project_id, project_folder));
        }

        // sort the projects of one name by their folders, so a search finds the nearest one
        for named_projects in projects_by_name.named_projects.values_mut() {
            named_projects
                .sort_by(|(_, first_folder), (_, second_folder)| first_folder.split('/').cmp(second_folder.split('/')));
        }
        projects_by_name
    }

    /// Lists the projects of a name in the order of their folders.
    pub fn list_projects(&self, package_name: &str) -> &[(u32, &'files str)] {
        self.named_projects.get(package_name).map_or(&[], Vec::as_slice)
    }

    /// Finds the first project of a name in a folder or below it.
    pub fn find_project_inside(&self, package_name: &str, outer_folder: &str) -> Option<u32> {
        let (named_projects, own_index) = self.find_index(package_name, outer_folder);
        let (project_id, project_folder) = named_projects.get(own_index)?;
        strip_folder(project_folder, outer_folder).map(|_| *project_id)
    }

    /// Finds the project of a name that shares the longest path with the folder that requires it.
    pub fn find_nearest_project(&self, package_name: &str, from_folder: &str) -> Option<u32> {
        // find the index that the folder has among the projects
        let (named_projects, own_index) = self.find_index(package_name, from_folder);

        // count the folders that a project shares with the folder
        let shared_length = |project_folder: &str| {
            let folder_names = project_folder.split('/').zip(from_folder.split('/'));
            folder_names
                .take_while(|(folder_name, from_name)| folder_name == from_name)
                .count()
        };

        // take the projects on both sides of the index
        let first_index = own_index.saturating_sub(1);
        let near_projects = named_projects.get(first_index..named_projects.len().min(own_index + 1))?;

        // keep the project that shares the most folders. the first one wins a tie
        near_projects
            .iter()
            .rev()
            .max_by_key(|(_, project_folder)| shared_length(project_folder))
            .map(|(project_id, _)| *project_id)
    }

    /// Returns the projects of a name with the index that a folder has among them. The projects in the folder and below
    /// it start there, because the projects are in the order of their folders.
    fn find_index(&self, package_name: &str, searched_folder: &str) -> (&[(u32, &'files str)], usize) {
        let named_projects = self.list_projects(package_name);
        let own_index = named_projects
            .partition_point(|(_, project_folder)| project_folder.split('/').lt(searched_folder.split('/')));
        (named_projects, own_index)
    }
}
