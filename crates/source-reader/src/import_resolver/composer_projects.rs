//! Finds the files of a PHP class by the autoload rules of each selected `composer.json`.
//!
//! A project is a folder with a `composer.json`. A file's own project decides first, then the projects that the file's
//! project requires, and then every other project.

// read the autoload rules and the requirements of one `composer.json`
mod composer_file;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::OnceLock;

use crate::import_resolver::composer_projects::composer_file::{AutoloadRule, ComposerFile, RemainingEntries};
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Marks a file that no selected project holds.
pub const NO_PROJECT: u32 = u32::MAX;

/// Limits the files that one class name leads to.
pub const MAXIMUM_CLASS_FILES: usize = 8;

/// Limits the projects that one project sees through its requirements. The nearest requirements come first.
const MAXIMUM_SEEN_PROJECTS: usize = 512;

/// Limits the requirements that the search for them reads, because hundreds of projects can all require each other.
const MAXIMUM_READ_REQUIREMENTS: usize = 8192;

/// Limits the bytes of an autoload folder with the path of its project. Each lookup joins a class's path to the folder.
const MAXIMUM_FOLDER_BYTES: usize = 512;

/// Limits the folders that one lookup tries. The folders of the file's own project come first, then the ones of the
/// projects that it requires.
const MAXIMUM_TRIED_FOLDERS: usize = 64;

/// Limits the PSR-0 prefixes of every project together, because a lookup compares a class name with each prefix.
const MAXIMUM_PSR0_PREFIXES: usize = 256;

/// Holds one selected project.
#[derive(Debug)]
struct ComposerProject {
    /// Holds the project's folder. The repository's root is the empty folder.
    folder: String,
    /// Lists the selected projects that the project requires by name.
    required_projects: Vec<u32>,
}

/// Holds a folder that an autoload rule names for a prefix.
#[derive(Debug)]
struct AutoloadFolder {
    /// Marks the project with the rule.
    project_id: u32,
    /// Holds the repository folder.
    folder_path: String,
}

/// Holds the folders that the rules of a class name lead to, with the class's path inside each folder.
struct ClassRule<'projects> {
    /// Lists the folders in the order of their projects.
    autoload_folders: &'projects [AutoloadFolder],
    /// Holds the path of the class's file inside a folder.
    file_path: String,
}

/// Says where a class name leads.
#[derive(Debug, Default, Eq, PartialEq)]
pub struct ClassPaths {
    /// Lists the selected files. More than one file means that no rule prefers one.
    pub file_paths: Vec<String>,
    /// Says whether a prefix of a selected project covers the class. Such a class is generated or missing if no
    /// selected file holds it.
    pub has_project_prefix: bool,
}

/// Finds the projects of a package name with their folders. The folders are in the order of the names in their paths,
/// so `packages/kit/tools` stands beside `packages/kit` and not after `packages/kit-old`.
type ProjectsByName<'files> = HashMap<&'files str, Vec<(u32, &'files str)>>;

/// Holds the selected Composer projects and their autoload rules.
#[derive(Debug, Default)]
pub struct ComposerProjects {
    /// Lists the projects in the order of their folders.
    projects: Vec<ComposerProject>,
    /// Finds a project by its folder.
    project_ids: HashMap<String, u32>,
    /// Finds the folders of a PSR-4 prefix. A prefix has no separator at its end.
    psr4_folders: HashMap<String, Vec<AutoloadFolder>>,
    /// Lists each PSR-0 prefix with its folders. The longest prefix comes first.
    psr0_folders: Vec<(String, Vec<AutoloadFolder>)>,
    /// Keeps the projects that each project sees once a lookup has asked for them, in rising order.
    seen_projects: Vec<OnceLock<Vec<u32>>>,
}

impl ComposerProjects {
    /// Reads every selected `composer.json`. A file that is no JSON object still marks its folder as a project.
    pub fn read(manifest_texts: &[(String, String)]) -> Self {
        // put the files in the order of their folders
        let composer_texts: BTreeMap<&str, &str> = manifest_texts
            .iter()
            .filter(|(manifest_path, _)| to_file_name(manifest_path) == "composer.json")
            .map(|(manifest_path, manifest_text)| (to_folder(manifest_path), manifest_text.as_str()))
            .collect();

        // read them in that order until they reach a limit together
        let mut remaining_entries = RemainingEntries::default();
        let composer_files: Vec<(&str, ComposerFile)> = composer_texts
            .into_iter()
            .map(|(project_folder, composer_text)| {
                (
                    project_folder,
                    ComposerFile::parse(composer_text, &mut remaining_entries),
                )
            })
            .collect();

        // find the projects of each package name. a repository can hold several projects of one name
        let mut projects_by_name: ProjectsByName<'_> = HashMap::new();
        for (project_id, (project_folder, composer_file)) in (0..).zip(&composer_files) {
            if let Some(package_name) = &composer_file.package_name {
                let named_projects = projects_by_name.entry(package_name).or_default();
                named_projects.push((project_id, project_folder));
            }
        }

        // sort the projects of one name by their folders, so a search finds the nearest one
        for named_projects in projects_by_name.values_mut() {
            named_projects
                .sort_by(|(_, first_folder), (_, second_folder)| first_folder.split('/').cmp(second_folder.split('/')));
        }

        // add each project with the folders of its rules
        let mut composer_projects = Self::default();
        let mut psr0_folders = HashMap::new();
        for (project_id, (project_folder, composer_file)) in (0..).zip(&composer_files) {
            composer_projects.add_project(project_folder, composer_file, &projects_by_name);
            let psr4_folders = &mut composer_projects.psr4_folders;
            add_autoload_folders(project_id, project_folder, &composer_file.psr4_rules, psr4_folders);
            add_autoload_folders(project_id, project_folder, &composer_file.psr0_rules, &mut psr0_folders);
        }

        // put the longest PSR-0 prefix first. the prefixes of one length are in the order of their names
        composer_projects.psr0_folders = psr0_folders.into_iter().collect();
        composer_projects
            .psr0_folders
            .sort_unstable_by(|(first_prefix, _), (second_prefix, _)| {
                (second_prefix.len(), first_prefix).cmp(&(first_prefix.len(), second_prefix))
            });

        // keep the prefixes up to the limit
        composer_projects.psr0_folders.truncate(MAXIMUM_PSR0_PREFIXES);
        composer_projects
    }

    /// Adds a project with the nearest project of each name that it requires.
    fn add_project(
        &mut self,
        project_folder: &str,
        composer_file: &ComposerFile,
        projects_by_name: &ProjectsByName<'_>,
    ) {
        let find_required_project = |required_name: &String| {
            let named_projects = projects_by_name.get(required_name.as_str())?;
            find_nearest_project(named_projects, project_folder)
        };
        let required_names = composer_file.required_names.iter();
        let required_projects = required_names.filter_map(find_required_project).collect();

        // use a project's index in the list as its mark
        let project_id = u32::try_from(self.projects.len()).unwrap_or(NO_PROJECT);
        self.project_ids.insert(project_folder.to_owned(), project_id);
        self.seen_projects.push(OnceLock::new());
        self.projects.push(ComposerProject {
            folder: project_folder.to_owned(),
            required_projects,
        });
    }

    /// Finds the project of a file, which is the nearest folder above the file with a `composer.json`.
    pub fn find_project(&self, file_path: &str) -> u32 {
        to_folder_chain(to_folder(file_path))
            .find_map(|above_folder| self.project_ids.get(above_folder).copied())
            .unwrap_or(NO_PROJECT)
    }

    /// Returns a project's folder. A file outside every project belongs to the repository's root.
    pub fn project_folder(&self, project_id: u32) -> &str {
        self.projects
            .get(project_id as usize)
            .map_or("", |composer_project| composer_project.folder.as_str())
    }

    /// Finds the selected files of a class by the autoload rules. The first group of projects with a file decides, and
    /// inside a group the rule with the longest prefix decides. The class name has no separator at its start.
    pub fn find_class(&self, project_id: u32, class_name: &str, is_selected_path: impl Fn(&str) -> bool) -> ClassPaths {
        let class_rules = self.list_class_rules(class_name);
        if class_rules.is_empty() {
            return ClassPaths::default();
        }

        // try the file's own project, then the projects that it sees
        let mut remaining_tries = MAXIMUM_TRIED_FOLDERS;
        let known_groups = [&[project_id][..], self.list_seen_projects(project_id)];
        let known_paths = known_groups.into_iter().find_map(|group_projects| {
            let mut rule_paths = class_rules.iter().map(|class_rule| {
                find_in_projects(class_rule, group_projects, &mut remaining_tries, &is_selected_path)
            });
            rule_paths.find(|class_paths| !class_paths.is_empty())
        });

        // try the folders of every project with what is left of the limit
        let find_in_every_project = || {
            let mut rule_paths = class_rules.iter().map(|class_rule| {
                let every_folder = class_rule.autoload_folders.iter();
                find_in_folders(class_rule, every_folder, &mut remaining_tries, &is_selected_path)
            });
            rule_paths.find(|class_paths| !class_paths.is_empty())
        };

        // return no path for a class that no rule finds
        ClassPaths {
            file_paths: known_paths.or_else(find_in_every_project).unwrap_or_default(),
            has_project_prefix: self.has_project_prefix(class_name),
        }
    }

    /// Says whether a selected project names a prefix of a class. A rule with no prefix covers no class, because the
    /// rule would claim every class outside the selection.
    fn has_project_prefix(&self, class_name: &str) -> bool {
        let mut psr4_prefixes = class_name.rmatch_indices('\\');
        let mut psr0_prefixes = self.psr0_folders.iter();
        psr4_prefixes.any(|(prefix_length, _)| self.psr4_folders.contains_key(&class_name[..prefix_length]))
            || psr0_prefixes
                .any(|(class_prefix, _)| !class_prefix.is_empty() && class_name.starts_with(class_prefix.as_str()))
    }

    /// Lists the rules that fit a class name: PSR-4 from the longest prefix to the empty one, then PSR-0.
    fn list_class_rules(&self, class_name: &str) -> Vec<ClassRule<'_>> {
        let mut class_rules = Vec::new();
        let psr4_prefixes = class_name
            .rmatch_indices('\\')
            .map(|(prefix_length, _)| (&class_name[..prefix_length], &class_name[prefix_length + 1..]));
        for (class_prefix, name_in_folder) in psr4_prefixes.chain([("", class_name)]) {
            if let Some(autoload_folders) = self.psr4_folders.get(class_prefix) {
                class_rules.push(ClassRule {
                    autoload_folders,
                    file_path: format!("{}.php", name_in_folder.replace('\\', "/")),
                });
            }
        }

        // keep the whole name in the path of PSR-0, and turn each underscore of the class's own name into a folder
        let (class_namespace, own_name) = class_name.rsplit_once('\\').unwrap_or(("", class_name));
        for (class_prefix, autoload_folders) in &self.psr0_folders {
            if class_name.starts_with(class_prefix.as_str()) {
                let own_path = own_name.replace('_', "/");
                let namespace_path = class_namespace.replace('\\', "/");
                class_rules.push(ClassRule {
                    autoload_folders,
                    file_path: format!("{namespace_path}/{own_path}.php"),
                });
            }
        }
        class_rules
    }

    /// Lists the projects that a project requires directly or through another project, in rising order.
    pub fn list_seen_projects(&self, project_id: u32) -> &[u32] {
        self.seen_projects
            .get(project_id as usize)
            .map_or(&[], |seen_projects| {
                seen_projects.get_or_init(|| self.find_seen_projects(project_id))
            })
    }

    /// Finds the projects that a project sees, up to the limits. The nearest requirements come first.
    fn find_seen_projects(&self, project_id: u32) -> Vec<u32> {
        let mut unread_projects = VecDeque::from([project_id]);
        let mut seen_projects = HashSet::from([project_id]);
        let mut remaining_requirements = MAXIMUM_READ_REQUIREMENTS;

        // read the requirements of one project after another
        while let Some(unread_project) = unread_projects.pop_front() {
            let required_projects = self
                .projects
                .get(unread_project as usize)
                .map_or(&[][..], |composer_project| {
                    composer_project.required_projects.as_slice()
                });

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

/// Adds the folders of a project's rules to the prefixes that the rules name.
fn add_autoload_folders(
    project_id: u32,
    project_folder: &str,
    autoload_rules: &[AutoloadRule],
    autoload_folders: &mut HashMap<String, Vec<AutoloadFolder>>,
) {
    for (class_prefix, rule_folders) in autoload_rules {
        // keep the prefix for the project even if its folder is outside the repository
        let prefix_folders = autoload_folders.entry(class_prefix.clone()).or_default();
        let project_folders = rule_folders
            .iter()
            .filter_map(|rule_folder| join_path(project_folder, rule_folder))
            .filter(|rule_folder| rule_folder.len() <= MAXIMUM_FOLDER_BYTES);
        prefix_folders.extend(project_folders.map(|rule_folder| AutoloadFolder {
            project_id,
            folder_path: rule_folder,
        }));
    }
}

/// Finds the project of one package name that shares the longest path with the folder that requires it. The projects
/// are in the order of their folders, so the nearest one sits beside the folder's own index.
fn find_nearest_project(named_projects: &[(u32, &str)], from_folder: &str) -> Option<u32> {
    let own_index =
        named_projects.partition_point(|(_, project_folder)| project_folder.split('/').lt(from_folder.split('/')));

    // count the folders that a project shares with the folder
    let shared_length = |project_folder: &str| {
        let folder_names = project_folder.split('/').zip(from_folder.split('/'));
        folder_names
            .take_while(|(folder_name, from_name)| folder_name == from_name)
            .count()
    };

    // compare the project before the folder's index with the project after it. the first one wins a tie
    let first_index = own_index.saturating_sub(1);
    let near_projects = named_projects.get(first_index..named_projects.len().min(own_index + 1))?;
    near_projects
        .iter()
        .rev()
        .max_by_key(|(_, project_folder)| shared_length(project_folder))
        .map(|(project_id, _)| *project_id)
}

/// Finds a class's files in the folders of some projects. The projects are in rising order.
fn find_in_projects(
    class_rule: &ClassRule<'_>,
    project_ids: &[u32],
    remaining_tries: &mut usize,
    is_selected_path: &impl Fn(&str) -> bool,
) -> Vec<String> {
    let autoload_folders = class_rule.autoload_folders;
    let project_folders = project_ids.iter().flat_map(|project_id| {
        // look at the folders of one project, which sit side by side
        let first_index = autoload_folders.partition_point(|autoload_folder| autoload_folder.project_id < *project_id);
        let later_folders = autoload_folders[first_index..].iter();
        later_folders.take_while(|autoload_folder| autoload_folder.project_id == *project_id)
    });
    find_in_folders(class_rule, project_folders, remaining_tries, is_selected_path)
}

/// Finds a class's files in some folders, up to the limits of folders and files. Composer loads the first file of a
/// project.
fn find_in_folders<'folders>(
    class_rule: &ClassRule<'_>,
    autoload_folders: impl Iterator<Item = &'folders AutoloadFolder>,
    remaining_tries: &mut usize,
    is_selected_path: &impl Fn(&str) -> bool,
) -> Vec<String> {
    let mut found_paths = Vec::new();
    let mut found_project = NO_PROJECT;
    for autoload_folder in autoload_folders {
        if autoload_folder.project_id == found_project {
            continue;
        }

        // stop at the limits
        if *remaining_tries == 0 || found_paths.len() == MAXIMUM_CLASS_FILES {
            break;
        }
        *remaining_tries -= 1;

        // join the class's path to the folder. the join drops the empty namespace of a PSR-0 path
        let class_path = join_path(&autoload_folder.folder_path, &class_rule.file_path);

        // keep the first selected file of each project
        if let Some(class_path) = class_path.filter(|class_path| is_selected_path(class_path)) {
            found_project = autoload_folder.project_id;
            if !found_paths.contains(&class_path) {
                found_paths.push(class_path);
            }
        }
    }

    // return the paths in the order of the folders
    found_paths
}
