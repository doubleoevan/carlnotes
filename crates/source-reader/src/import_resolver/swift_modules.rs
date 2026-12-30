//! Finds the modules that each Swift file belongs to, from the packages and the Xcode projects of a repository. A file
//! names what its own modules declare without an import, and what another module declares with one. The files that no
//! manifest lists share a module with the others of their first folder.

// the folder of each target of a package
mod package_folders;

use std::collections::{BTreeSet, HashMap, HashSet};

use crate::import_resolver::swift_modules::package_folders::{SwiftPaths, find_target_folder};
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::swift_package::read_swift_package;
use crate::package_manifests::xcode_project::read_xcode_project;
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Names the manifest of a Swift package.
const PACKAGE_FILE_NAME: &str = "Package.swift";

/// Lists the names of the files that hold an Xcode project.
const XCODE_FILE_NAMES: [&str; 2] = ["project.pbxproj", "project.xcproj"];

/// Limits the steps that the Xcode projects of one read take together.
const MAXIMUM_PROJECT_STEPS: usize = 4_000_000;

/// Limits the modules of one file. A file of an app can belong to the app and to each of its extensions.
const MAXIMUM_FILE_MODULES: usize = 16;

/// Limits the modules of one name that an import compares.
const MAXIMUM_NAMED_MODULES: usize = 64;

/// Marks a module by its index among the read's modules.
pub type ModuleId = u32;

/// Holds the modules of a repository with their files.
#[derive(Debug, Default)]
pub struct SwiftModules {
    /// Lists the modules in the order of the manifests.
    modules: Vec<SwiftModule>,
    /// Finds the modules by the name that an import writes.
    modules_by_name: HashMap<String, Vec<ModuleId>>,
    /// Finds the modules that take the files of a folder at any depth, by the folder's path.
    module_folders: HashMap<String, Vec<ModuleFolder>>,
    /// Finds the modules of a file that a project names itself, by the file's path.
    module_files: HashMap<String, Vec<ModuleId>>,
    /// Finds the module of the files that no manifest lists, by the first folder of their paths.
    unlisted_folders: HashMap<String, ModuleId>,
}

/// Holds one module.
#[derive(Debug)]
struct SwiftModule {
    /// Holds a name that no other module of the repository has.
    full_name: String,
    /// Holds the folder of the manifest that declares the module.
    manifest_folder: String,
}

/// Holds the folder of a module.
#[derive(Debug)]
struct ModuleFolder {
    /// Marks the module.
    module_id: ModuleId,
    /// Holds the only files and folders inside that belong to the module, or nothing if every one does.
    source_paths: HashSet<String>,
    /// Holds the files and folders inside that don't belong to it.
    excluded_paths: HashSet<String>,
}

impl ModuleFolder {
    /// Says whether a file somewhere in the folder belongs to the module.
    fn takes_file(&self, path: &str) -> bool {
        // a file and each folder around it can be in both lists
        let has_listed_path = |listed_paths: &HashSet<String>| {
            !listed_paths.is_empty() && to_folder_chain(path).any(|outer_path| listed_paths.contains(outer_path))
        };
        !has_listed_path(&self.excluded_paths) && (self.source_paths.is_empty() || has_listed_path(&self.source_paths))
    }
}

/// Says whether a file declares the modules of Swift files.
pub fn is_swift_manifest(file_name: &str) -> bool {
    is_package_file(file_name) || XCODE_FILE_NAMES.contains(&file_name)
}

/// Treat version-specific SwiftPM manifests as declarations of the same package.
fn is_package_file(file_name: &str) -> bool {
    file_name == PACKAGE_FILE_NAME || (file_name.starts_with("Package@swift-") && file_name.ends_with(".swift"))
}

impl SwiftModules {
    /// Reads the packages and the projects among a read's manifests.
    pub fn read(manifest_texts: &[(String, String)], paths: &[String]) -> Self {
        let mut swift_modules = Self::default();

        // the folders of the selected files show where a package keeps its targets
        let swift_paths = SwiftPaths::new(paths);
        let mut row_budget = ReadBudget::new(MAXIMUM_PROJECT_STEPS);

        // add each package and each project
        for (manifest_path, manifest_text) in manifest_texts {
            let file_name = to_file_name(manifest_path);

            // the name of the file says which kind it is
            if is_package_file(file_name) {
                swift_modules.add_package(manifest_path, manifest_text, &swift_paths);
            } else if XCODE_FILE_NAMES.contains(&file_name) {
                swift_modules.add_project(manifest_path, manifest_text, &mut row_budget);
            }
        }
        // Fill gaps only after all manifests have been indexed.
        swift_modules.add_unlisted_files(&swift_paths);
        swift_modules
    }

    /// Adds a module for each first folder with files that no manifest lists. A repository can leave out the project
    /// that a tool writes for it, or keep an old copy of the project.
    fn add_unlisted_files(&mut self, swift_paths: &SwiftPaths<'_>) {
        let mut listed_modules = HashSet::new();
        let mut first_folders = BTreeSet::new();
        // Group only files outside the declared targets.
        for path in &swift_paths.sorted_paths {
            let file_modules = self.list_file_modules(path);
            if file_modules.is_empty() {
                first_folders.insert(to_first_folder(path));
            }
            listed_modules.extend(file_modules);
        }

        // name each module after its folder
        for first_folder in first_folders {
            let Ok(module_id) = ModuleId::try_from(self.modules.len()) else {
                return;
            };
            self.modules.push(SwiftModule {
                full_name: format!("files in /{first_folder}"),
                manifest_folder: first_folder.to_owned(),
            });
            self.unlisted_folders.insert(first_folder.to_owned(), module_id);

            // an import of the folder's name means these files, unless a manifest lists the files of such a module. a
            // file beside those is most often an example or an old copy
            let named_modules = self.modules_by_name.entry(to_module_name(first_folder)).or_default();
            if !named_modules
                .iter()
                .any(|named_module| listed_modules.contains(named_module))
            {
                // Use the folder only when no listed module owns the name.
                *named_modules = vec![module_id];
            }
        }
    }

    /// Adds a module that a manifest declares, with each name that an import can write for it.
    fn add_module(&mut self, manifest_path: &str, target_name: &str, import_names: &[String]) -> Option<ModuleId> {
        let module_id = ModuleId::try_from(self.modules.len()).ok()?;
        self.modules.push(SwiftModule {
            full_name: format!("{target_name} in {manifest_path}"),
            manifest_folder: to_folder(manifest_path).to_owned(),
        });
        for import_name in import_names {
            // list the module under each of its names
            let named_modules = self.modules_by_name.entry(import_name.clone()).or_default();
            if named_modules.len() < MAXIMUM_NAMED_MODULES && !named_modules.contains(&module_id) {
                named_modules.push(module_id);
            }
        }
        Some(module_id)
    }

    /// Adds the targets of a package. Each one is a module.
    fn add_package(&mut self, manifest_path: &str, manifest_text: &str, swift_paths: &SwiftPaths<'_>) {
        let Some(swift_package) = read_swift_package(manifest_text) else {
            return;
        };
        let package_folder = to_folder(manifest_path);
        for swift_target in &swift_package.targets {
            // find the target's folder. one with no Swift file, such as a binary, declares nothing to name
            let Some(target_folder) = find_target_folder(&swift_package, swift_target, package_folder, swift_paths)
            else {
                continue;
            };

            // add the module by the name that an import writes
            let Some(module_id) =
                self.add_module(manifest_path, &swift_target.name, &[to_module_name(&swift_target.name)])
            else {
                return;
            };

            // the lists of a target start at the target's folder
            let to_full_paths = |relative_paths: &[String]| -> HashSet<String> {
                let full_paths = relative_paths.iter().map(|path| join_path(&target_folder, path));
                full_paths.flatten().collect()
            };
            let module_folder = ModuleFolder {
                module_id,
                source_paths: to_full_paths(&swift_target.sources),
                excluded_paths: to_full_paths(&swift_target.exclude),
            };
            self.module_folders
                .entry(target_folder)
                .or_default()
                .push(module_folder);
        }
    }

    /// Adds the targets of an Xcode project with the files and the folders that each one takes.
    fn add_project(&mut self, project_path: &str, project_text: &str, row_budget: &mut ReadBudget) {
        let Some(xcode_project) = read_xcode_project(project_path, project_text, row_budget) else {
            return;
        };

        // every target is a module
        for xcode_target in xcode_project.targets {
            let Some(module_id) = self.add_module(project_path, &xcode_target.name, &xcode_target.module_names) else {
                return;
            };
            for swift_file in xcode_target.swift_files {
                self.module_files.entry(swift_file).or_default().push(module_id);
            }

            // and a newer project names whole folders
            for source_folder in xcode_target.source_folders {
                let module_folder = ModuleFolder {
                    module_id,
                    source_paths: HashSet::new(),
                    excluded_paths: source_folder.excluded_paths.into_iter().collect(),
                };
                self.module_folders
                    .entry(source_folder.path)
                    .or_default()
                    .push(module_folder);
            }
        }
    }

    /// Lists the modules of a file, those of its own row in a project first. A file that no manifest lists has the
    /// module of its first folder.
    pub fn list_file_modules(&self, path: &str) -> Vec<ModuleId> {
        let mut file_modules: Vec<ModuleId> = self.module_files.get(path).cloned().unwrap_or_default();

        // add the modules that take a folder around the file
        let outer_folders = to_folder_chain(to_folder(path)).filter_map(|folder| self.module_folders.get(folder));
        let taking_folders = outer_folders
            .flatten()
            .filter(|module_folder| module_folder.takes_file(path));
        file_modules.extend(taking_folders.map(|module_folder| module_folder.module_id));

        // a project can name a file twice
        let mut listed_modules = HashSet::new();
        file_modules.retain(|module_id| listed_modules.insert(*module_id));
        file_modules.truncate(MAXIMUM_FILE_MODULES);
        // Keep explicit exclusions and source lists authoritative even beside unlisted files.
        if file_modules.is_empty()
            && !to_folder_chain(to_folder(path)).any(|folder| self.module_folders.contains_key(folder))
        {
            file_modules.extend(self.unlisted_folders.get(to_first_folder(path)));
        }
        file_modules
    }

    /// Lists the modules that an import of a file can name. If several manifests declare a module of the name, the ones
    /// nearest to the file count.
    pub fn find_imported(&self, importer_path: &str, import_name: &str) -> Vec<ModuleId> {
        let named_modules = self.modules_by_name.get(import_name).map_or(&[][..], Vec::as_slice);
        if named_modules.len() < 2 {
            return named_modules.to_vec();
        }

        // count the folders that each manifest shares with the file
        let count_shared_folders = |module_id: &ModuleId| {
            let manifest_folder = self
                .modules
                .get(*module_id as usize)
                .map_or("", |swift_module| &swift_module.manifest_folder);

            // go down both paths as long as the folders are the same
            let importer_names = to_folder(importer_path).split('/');
            let folder_pairs = importer_names.zip(manifest_folder.split('/'));
            folder_pairs
                .take_while(|(importer_name, manifest_name)| importer_name == manifest_name)
                .count()
        };

        // keep every module with the most shared folders
        let most_shared = named_modules.iter().map(count_shared_folders).max().unwrap_or(0);
        let mut nearest_modules = named_modules.to_vec();
        nearest_modules.retain(|module_id| count_shared_folders(module_id) == most_shared);
        nearest_modules
    }

    /// Returns a name of a module that no other module of the repository has.
    pub fn full_name(&self, module_id: ModuleId) -> &str {
        let swift_module = self.modules.get(module_id as usize);
        swift_module.map_or("", |swift_module| &swift_module.full_name)
    }
}

/// Returns the first folder of a path, or an empty text for a file at the root.
fn to_first_folder(path: &str) -> &str {
    path.split_once('/').map_or("", |(first_folder, _)| first_folder)
}

/// Returns the name that an import writes for a target of a package, such as `swift_format` for `swift-format`.
fn to_module_name(target_name: &str) -> String {
    let is_replaced = |character: char| !character.is_alphanumeric() && character != '_';
    let module_name = target_name.replace(is_replaced, "_");

    // a name can't start with a digit
    if module_name.starts_with(|first_character: char| first_character.is_ascii_digit()) {
        format!("_{module_name}")
    } else {
        module_name
    }
}

#[cfg(test)]
mod tests;
