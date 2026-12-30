//! Reads the targets of a project file: their Swift files, their folders, their packages and the targets below them.

use std::collections::{BTreeMap, HashMap};

use crate::package_manifests::property_list::PropertyDictionary;
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::xcode_project::folder_members::{add_shared_paths, join_listed_paths};
use crate::package_manifests::xcode_project::module_names::{
    NAME_LIMIT, ProjectSettings, find_project_settings, list_module_names,
};
use crate::package_manifests::xcode_project::project_objects::ProjectObjects;
use crate::package_manifests::xcode_project::source_paths::SourcePaths;
use crate::package_manifests::xcode_project::{
    SWIFT_FILE_ENDING, XcodePackageProduct, XcodeSourceFolder, XcodeTarget, sort_package_products,
};

/// Starts the value of `productType` in every project.
const PRODUCT_TYPE_START: &str = "com.apple.product-type.";

/// Names a folder that Xcode reads from the disk.
const DISK_FOLDER_KIND: &str = "PBXFileSystemSynchronizedRootGroup";

/// Names the list of paths that such a folder treats another way for one target.
const EXCEPTION_KIND: &str = "PBXFileSystemSynchronizedBuildFileExceptionSet";

/// Reads the targets of one project file.
pub struct TargetReader<'objects, 'text> {
    /// Holds the project's objects.
    project_objects: &'objects ProjectObjects<'text>,
    /// Finds the paths of its files.
    source_paths: SourcePaths<'objects, 'text>,
    /// Holds the settings that it gives all its targets.
    project_settings: ProjectSettings<'objects, 'text>,
    /// Holds the index of each package by its identifier.
    package_indexes: HashMap<&'objects str, usize>,
    /// Lists for each target the folders that treat some paths another way for it, with the lists of these paths.
    folder_exceptions: HashMap<&'objects str, BTreeMap<&'objects str, Vec<&'objects PropertyDictionary<'text>>>>,
    /// Counts what can still be read.
    row_budget: &'objects mut ReadBudget,
}

impl<'objects, 'text> TargetReader<'objects, 'text> {
    /// Finds what the targets share.
    pub fn new(
        project_objects: &'objects ProjectObjects<'text>,
        project_folder: String,
        package_indexes: HashMap<&'objects str, usize>,
        row_budget: &'objects mut ReadBudget,
    ) -> Self {
        let mut folder_exceptions: HashMap<_, BTreeMap<_, Vec<_>>> = HashMap::new();
        for (folder_id, folder) in project_objects.objects_of_kinds(&[DISK_FOLDER_KIND]) {
            let exception_sets = folder
                .texts("exceptions")
                .filter_map(|exception_id| project_objects.object_of_kind(exception_id, EXCEPTION_KIND));

            // sort the folders of a target, so that every read lists them in one order
            for exception_set in exception_sets {
                let Some(target_id) = exception_set.text("target") else {
                    continue;
                };
                let target_exceptions = folder_exceptions.entry(target_id).or_default();
                target_exceptions.entry(folder_id).or_default().push(exception_set);
            }
        }

        // start with the project's own settings and paths
        Self {
            project_objects,
            source_paths: SourcePaths::new(project_objects, project_folder),
            project_settings: find_project_settings(project_objects),
            package_indexes,
            folder_exceptions,
            row_budget,
        }
    }

    /// Reads one target. Returns nothing for a target that only runs a script.
    pub fn read_target(&mut self, target_id: &'objects str) -> Option<XcodeTarget> {
        let target = self.project_objects.object_of_kind(target_id, "PBXNativeTarget")?;
        let name = target.text("name").filter(|name| name.len() <= NAME_LIMIT)?.to_owned();
        if !self.row_budget.spend_text(name.len()) {
            return None;
        }

        // read what the target makes
        let product_type = target
            .text("productType")
            .and_then(|product_type| product_type.strip_prefix(PRODUCT_TYPE_START));

        // read the files that the project names, and then the folders that it takes from the disk
        let mut read_target = XcodeTarget {
            module_names: list_module_names(
                self.project_objects,
                &self.project_settings,
                target,
                &name,
                self.row_budget,
            ),
            product_type: product_type.map(str::to_owned),
            swift_files: self.list_swift_files(target),
            source_folders: Vec::new(),
            package_products: self.list_package_products(target),
            target_names: self.list_target_names(target),
            name,
        };
        self.add_disk_folders(target_id, target, &mut read_target);
        Some(read_target)
    }

    /// Lists the paths of the Swift files that the target's build steps name.
    fn list_swift_files(&mut self, target: &'objects PropertyDictionary<'text>) -> Vec<String> {
        let mut swift_files = Vec::new();
        for file_id in self.list_phase_files(target, "PBXSourcesBuildPhase", "fileRef") {
            let file_name = self.project_objects.object(file_id).and_then(|file| file.text("path"));
            if !file_name.is_some_and(|file_name| file_name.ends_with(SWIFT_FILE_ENDING)) {
                continue;
            }

            // stop once the budget is used up
            if let Some(file_path) = self.source_paths.find_path(file_id) {
                if !self.row_budget.spend_text(file_path.len()) {
                    break;
                }
                swift_files.push(file_path.to_string());
            }
        }

        swift_files
    }

    /// Lists what the files of one kind of build step stand for. Several targets can name one step, so each file
    /// counts.
    fn list_phase_files(
        &mut self,
        target: &'objects PropertyDictionary<'text>,
        phase_kind: &str,
        object_key: &str,
    ) -> Vec<&'objects str> {
        let project_objects = self.project_objects;
        let build_phases = target
            .texts("buildPhases")
            .filter_map(|phase_id| project_objects.object_of_kind(phase_id, phase_kind));

        // go from the entry of the step to what it stands for
        build_phases
            .flat_map(|build_phase| build_phase.texts("files"))
            .take_while(|_| self.row_budget.spend_steps(1))
            .filter_map(|build_file_id| project_objects.object(build_file_id)?.text(object_key))
            .collect()
    }

    /// Lists the products of packages that the target names, in its list or in the step that links it.
    fn list_package_products(&mut self, target: &'objects PropertyDictionary<'text>) -> Vec<XcodePackageProduct> {
        let mut product_ids: Vec<&str> = target.texts("packageProductDependencies").collect();
        product_ids.extend(self.list_phase_files(target, "PBXFrameworksBuildPhase", "productRef"));
        product_ids.sort_unstable();
        product_ids.dedup();

        // read each one. a plugin has a prefix that no other product has
        let mut package_products: Vec<XcodePackageProduct> = Vec::new();
        for product_id in product_ids {
            let product = self.project_objects.object(product_id);
            let Some((product, product_name)) =
                product.and_then(|product| Some((product, product.text("productName")?)))
            else {
                continue;
            };

            // stop once the budget is used up
            if !self.row_budget.spend_text(product_name.len()) {
                break;
            }

            // number its package, if the project names one
            package_products.push(XcodePackageProduct {
                name: product_name.strip_prefix("plugin:").unwrap_or(product_name).to_owned(),
                package_index: product
                    .text("package")
                    .and_then(|package_id| self.package_indexes.get(package_id).copied()),
            });
        }

        sort_package_products(package_products)
    }

    /// Lists the names of the project's targets that the target builds on.
    fn list_target_names(&mut self, target: &PropertyDictionary<'_>) -> Vec<String> {
        let mut target_names = Vec::new();
        for dependency_id in target.texts("dependencies") {
            let Some(dependency) = self.project_objects.object(dependency_id) else {
                continue;
            };

            // take the name of the target that it stands for
            let used_target = dependency
                .text("target")
                .and_then(|target_id| self.project_objects.object(target_id));
            let used_name = used_target.and_then(|used_target| used_target.text("name"));

            // stop once the budget is used up
            if let Some(used_name) = used_name {
                if !self.row_budget.spend_text(used_name.len()) {
                    break;
                }
                target_names.push(used_name.to_owned());
            }
        }

        target_names
    }

    /// Adds the folders that the target takes from the disk, and the single files that it takes from the folders of
    /// other targets. One list of paths says both: what a folder's own target leaves out and what another one takes.
    fn add_disk_folders(
        &mut self,
        target_id: &str,
        target: &'objects PropertyDictionary<'text>,
        read_target: &mut XcodeTarget,
    ) {
        let mut folder_exceptions = self.folder_exceptions.remove(target_id).unwrap_or_default();

        // take the target's own folders
        for folder_id in target.texts("fileSystemSynchronizedGroups") {
            let exception_sets = folder_exceptions.remove(folder_id).unwrap_or_default();
            let Some(folder) = self.project_objects.object_of_kind(folder_id, DISK_FOLDER_KIND) else {
                continue;
            };

            // leave out the folders that Xcode copies as they are
            let explicit_folders = folder.texts("explicitFolders");
            let excluded_paths = exception_sets
                .into_iter()
                .flat_map(|exception_set| exception_set.texts("membershipExceptions"))
                .chain(explicit_folders);

            // write them as paths of the repository
            if let Some((path, excluded_paths)) = self.join_folder_paths(folder_id, excluded_paths) {
                read_target
                    .source_folders
                    .push(XcodeSourceFolder { path, excluded_paths });
            }
        }

        // take the files and the folders below the folders of other targets
        for (folder_id, exception_sets) in folder_exceptions {
            let shared_paths = exception_sets
                .into_iter()
                .flat_map(|exception_set| exception_set.texts("membershipExceptions"));
            let Some((_, shared_paths)) = self.join_folder_paths(folder_id, shared_paths) else {
                continue;
            };

            add_shared_paths(
                shared_paths,
                &mut read_target.swift_files,
                &mut read_target.source_folders,
            );
        }
    }

    /// Returns the path of a folder and the paths that stand in it.
    fn join_folder_paths<'path>(
        &mut self,
        folder_id: &'objects str,
        written_paths: impl Iterator<Item = &'path str>,
    ) -> Option<(String, Vec<String>)> {
        let folder_path = self.source_paths.find_path(folder_id)?;
        let joined_paths = join_listed_paths(&folder_path, written_paths, self.row_budget);
        Some((folder_path.to_string(), joined_paths))
    }
}
