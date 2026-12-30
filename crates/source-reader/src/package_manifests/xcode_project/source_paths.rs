//! Finds the paths of a project's files and folders. A file only holds its own name, and each group around it adds a
//! folder.

use std::collections::HashMap;
use std::rc::Rc;

use crate::package_manifests::xcode_project::project_objects::ProjectObjects;
use crate::repository_path::join_path;

/// Lists the kinds of objects that hold others.
const GROUP_KINDS: [&str; 3] = ["PBXGroup", "PBXVariantGroup", "XCVersionGroup"];

/// Limits how many groups stand around a file.
pub const GROUP_LIMIT: usize = 64;

/// Limits the bytes of a path. File systems end at about this length.
pub const PATH_LIMIT: usize = 1_024;

/// Finds the paths of the objects of one project file.
pub struct SourcePaths<'objects, 'text> {
    /// Holds the project's objects.
    project_objects: &'objects ProjectObjects<'text>,
    /// Holds the folder that the project's paths start from.
    project_folder: String,
    /// Holds the group around each object.
    group_ids: HashMap<&'objects str, &'objects str>,
    /// Holds the paths of the groups that a file needed, or nothing for a group outside the repository.
    group_paths: HashMap<&'objects str, Option<Rc<str>>>,
}

impl<'objects, 'text> SourcePaths<'objects, 'text> {
    /// Finds the group of each object. The project's paths start from the given folder.
    pub fn new(project_objects: &'objects ProjectObjects<'text>, project_folder: String) -> Self {
        let mut group_ids = HashMap::new();
        for (group_id, group) in project_objects.objects_of_kinds(&GROUP_KINDS) {
            for child_id in group.texts("children") {
                // take the first group by its identifier if two hold one object, so that every read gives one answer
                let known_id = group_ids.entry(child_id).or_insert(group_id);
                *known_id = group_id.min(*known_id);
            }
        }
        Self {
            project_objects,
            project_folder,
            group_ids,
            group_paths: HashMap::new(),
        }
    }

    /// Returns the path of a file or a folder. Returns nothing if it stands outside the repository, as a framework of
    /// Apple does.
    pub fn find_path(&mut self, object_id: &'objects str) -> Option<Rc<str>> {
        let mut open_ids = vec![object_id];
        let mut known_path = Some(Rc::from(self.project_folder.as_str()));

        // walk up to a group with a known path, or to one that starts at the project's folder
        while let Some(open_id) = open_ids.last() {
            match self.project_objects.object(open_id)?.text("sourceTree") {
                Some("<group>") | None => {}
                Some("SOURCE_ROOT") => break,

                // Apple's own files and the results of a build stand outside the repository
                Some(_) => {
                    known_path = None;
                    break;
                }
            }

            // go on with the group around it
            let Some(group_id) = self.group_ids.get(open_id).copied() else {
                break;
            };
            if let Some(group_path) = self.group_paths.get(group_id) {
                known_path.clone_from(group_path);
                break;
            }

            // groups that hold each other have no path
            if open_ids.len() == GROUP_LIMIT {
                return None;
            }
            open_ids.push(group_id);
        }

        // walk back down and add the folder of each group
        while let Some(open_id) = open_ids.pop() {
            known_path = known_path.and_then(|folder_path| self.join_own_path(&folder_path, open_id));
            if !open_ids.is_empty() {
                self.group_paths.insert(open_id, known_path.clone());
            }
        }
        known_path
    }

    /// Adds what an object writes as its path. A group without one only sorts files.
    fn join_own_path(&self, folder_path: &Rc<str>, object_id: &str) -> Option<Rc<str>> {
        let Some(own_path) = self.project_objects.object(object_id)?.text("path") else {
            return Some(Rc::clone(folder_path));
        };

        // no real path is longer
        if folder_path.len() + own_path.len() > PATH_LIMIT {
            return None;
        }
        join_path(folder_path, own_path).map(Rc::from)
    }
}
