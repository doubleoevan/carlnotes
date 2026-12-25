//! Reads one .NET project: the build files that count for it and the items that they add.

use std::collections::{BTreeSet, HashSet};

use crate::import_resolver::dotnet_projects::build_files::{BuildFiles, IndexedBuildFile};
use crate::import_resolver::dotnet_projects::implicit_usings::{ProjectSdk, list_implicit_usings};
use crate::import_resolver::dotnet_projects::project_properties::ProjectProperties;
use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::build_files::dotnet_build_file_rows::{DotnetBuildFile, DotnetBuildFilePart, DotnetUsing};
use crate::repository_path::{join_path, strip_folder, to_folder};

/// Limits the build files of one project.
const MAXIMUM_BUILD_FILES: usize = 64;

/// Limits the rows that are read, the folders that are searched, the properties that are replaced and the texts that
/// are built for every project of a snapshot together. A public repository with 539 projects takes an eighth of it.
pub(super) const MAXIMUM_READ_STEPS: usize = 1_000_000;

/// Counts the steps that it takes to compile the pattern of a project reference.
const PROJECT_PATTERN_STEPS: usize = 32;

/// Counts the steps that each `*` and `?` of such a pattern adds.
const WILDCARD_STEPS: usize = 8;

/// Names the function that finds a file in the folders above. A build file uses the function to import the next build
/// file above it.
const FILE_ABOVE_FUNCTION: &str = "GetPathOfFileAbove(";

/// Reads one project.
pub(super) struct ProjectReader<'files> {
    /// Holds every build file of the snapshot.
    build_files: &'files BuildFiles,
    /// Holds the path of the project file.
    project_path: &'files str,
    /// Lists the indexes of the build files that count for the project, in the order in which the build starts them.
    counted_build_file_indexes: Vec<usize>,
    /// Lists the parts of those files in the order in which the build reads them.
    pub file_parts: Vec<DotnetBuildFilePart>,
    /// Holds the properties that those files set.
    project_properties: ProjectProperties<'files>,
}

impl<'files> ProjectReader<'files> {
    /// Starts with no build file read.
    pub fn new(build_files: &'files BuildFiles, project_path: &'files str) -> Self {
        Self {
            build_files,
            project_path,
            counted_build_file_indexes: Vec::new(),
            file_parts: Vec::new(),
            project_properties: ProjectProperties::new(build_files, project_path),
        }
    }

    /// Returns the folder of the project.
    fn project_folder(&self) -> &'files str {
        to_folder(self.project_path)
    }

    /// Reads the project file and the nearest files above it that every build reads, each with what it imports.
    pub fn read_build_files(&mut self, read_budget: &mut ReadBudget) {
        let project_folder = self.project_folder();
        let mut find_file_above_project =
            |file_name| self.build_files.find_file_above(project_folder, file_name, read_budget);
        let build_file_indexes = [
            find_file_above_project("directory.build.props"),
            find_file_above_project("directory.packages.props"),
            self.build_files.find_file(self.project_path),
            find_file_above_project("directory.build.targets"),
        ];
        for file_index in build_file_indexes.into_iter().flatten() {
            self.read_build_file(file_index, read_budget);
        }
    }

    /// Says whether the project can read one more build file. A file counts once.
    fn can_read_build_file(&self, file_index: usize) -> bool {
        self.counted_build_file_indexes.len() < MAXIMUM_BUILD_FILES
            && !self.counted_build_file_indexes.contains(&file_index)
    }

    /// Reads a build file and what it imports, in the order of the file.
    fn read_build_file(&mut self, file_index: usize, read_budget: &mut ReadBudget) {
        let build_files = self.build_files;
        let indexed_file = build_files.indexed_files.get(file_index);
        let Some(indexed_file) = indexed_file.filter(|_| self.can_read_build_file(file_index)) else {
            return;
        };
        self.counted_build_file_indexes.push(file_index);

        // set the properties before each import and then read the imported file
        let file_path = &indexed_file.build_file.path;
        let mut read_property_count = 0;
        let mut first_line = None;
        for dotnet_import in &indexed_file.build_file.source_items.imports {
            self.project_properties.set_properties(
                indexed_file,
                read_property_count,
                dotnet_import.property_count,
                read_budget,
            );
            read_property_count = dotnet_import.property_count;

            // an import that leads to no other selected file is passed over
            let imported_file_index = self
                .find_import(&indexed_file.build_file, &dotnet_import.path, read_budget)
                .filter(|imported_file_index| self.can_read_build_file(*imported_file_index));

            // add the lines before the import first
            if let Some(imported_file_index) = imported_file_index {
                self.add_file_part(file_path, first_line, Some(dotnet_import.line - 1), read_budget);
                first_line = Some(dotnet_import.line);
                self.read_build_file(imported_file_index, read_budget);
            }
        }

        // go on after the last import
        self.project_properties
            .set_properties(indexed_file, read_property_count, usize::MAX, read_budget);
        self.add_file_part(file_path, first_line, None, read_budget);
    }

    /// Adds the lines of a build file that the build reads next. A part with no line is left out.
    fn add_file_part(
        &mut self,
        file_path: &str,
        first_line: Option<usize>,
        last_line: Option<usize>,
        read_budget: &mut ReadBudget,
    ) {
        let has_line = last_line.is_none_or(|last_line| last_line >= first_line.unwrap_or(1));
        if has_line && read_budget.spend_text(file_path.len()) {
            self.file_parts.push(DotnetBuildFilePart {
                path: file_path.to_owned(),
                first_line,
                last_line,
            });
        }
    }

    /// Finds the build file that another one imports. An import starts at the folder of the file that holds it.
    fn find_import(
        &self,
        build_file: &DotnetBuildFile,
        import_path: &str,
        read_budget: &mut ReadBudget,
    ) -> Option<usize> {
        // find the next file of a name above the folder
        let file_folder = to_folder(&build_file.path);
        if let Some((_, function_arguments)) = import_path.split_once(FILE_ABOVE_FUNCTION) {
            // the quotes around the name can be left out
            let file_name = function_arguments.split([',', ')']).next()?;
            let file_name = file_name.trim().trim_matches(['\'', '"', '`']);
            let above_folder = (!file_folder.is_empty()).then(|| to_folder(file_folder))?;
            return self.build_files.find_file_above(above_folder, file_name, read_budget);
        }

        // find any other import by its path
        let written_path = self
            .project_properties
            .replace_properties(import_path, file_folder, read_budget)?;
        self.build_files
            .find_file(&to_repository_path(file_folder, &written_path)?)
    }

    /// Lists the indexed build files that count for the project.
    fn list_indexed_files(&self) -> impl Iterator<Item = &'files IndexedBuildFile> {
        let indexed_files = &self.build_files.indexed_files;
        let counted_build_file_indexes = self.counted_build_file_indexes.iter();
        counted_build_file_indexes.filter_map(|file_index| indexed_files.get(*file_index))
    }

    /// Lists what each build file that counts for the project declares.
    fn list_build_files(&self) -> impl Iterator<Item = &'files DotnetBuildFile> {
        self.list_indexed_files().map(|indexed_file| &indexed_file.build_file)
    }

    /// Lists the paths of the project files that the project references.
    pub fn list_referenced_projects(&self, read_budget: &mut ReadBudget) -> Vec<String> {
        let mut referenced_paths: Vec<String> = Vec::new();
        let mut listed_paths = HashSet::from([self.project_path]);
        for (build_file, written_path) in self.list_items(|build_file| &build_file.source_items.project_references) {
            let Some(item_path) = self.to_item_path(build_file, written_path, read_budget) else {
                continue;
            };

            // list each project once. a shared file's pattern can name the project itself
            for referenced_path in self.find_projects(&item_path, read_budget) {
                let is_new_path = listed_paths.insert(referenced_path);

                // the paths count toward the limit of the read
                if is_new_path && read_budget.spend_text(referenced_path.len()) {
                    referenced_paths.push(referenced_path.to_owned());
                }
            }
        }
        referenced_paths
    }

    /// Finds the projects of a reference's path. A shared build file can name every project of a folder with a pattern,
    /// such as `..\Domain\*.csproj`. A path that leads to no selected project finds none.
    fn find_projects(&self, item_path: &str, read_budget: &mut ReadBudget) -> Vec<&'files str> {
        if item_path.contains('*') {
            // the pattern looks at the path of every project
            let wildcard_count = item_path.matches(['*', '?']).count();
            let step_count = PROJECT_PATTERN_STEPS + WILDCARD_STEPS * wildcard_count + self.build_files.count_files();
            return if read_budget.spend_steps(step_count) {
                self.build_files.list_matching_projects(item_path)
            } else {
                Vec::new()
            };
        }

        // any other path names one project
        let file_index = self.build_files.find_file(item_path);
        let indexed_file = file_index.and_then(|file_index| self.build_files.indexed_files.get(file_index));
        indexed_file
            .map(|indexed_file| indexed_file.build_file.path.as_str())
            .into_iter()
            .collect()
    }

    /// Lists the source files and folders outside the project's folder that the project compiles.
    pub fn list_linked_files(&self, read_budget: &mut ReadBudget) -> Vec<String> {
        self.list_items(|build_file| &build_file.source_items.compiled_sources)
            .filter_map(|(build_file, written_path)| {
                let item_path = self.to_item_path(build_file, written_path, read_budget)?;

                // a kept path counts toward the limit of the read
                let is_outside_project = strip_folder(&item_path, self.project_folder()).is_none();
                (is_outside_project && read_budget.spend_text(item_path.len())).then_some(item_path)
            })
            .collect()
    }

    /// Lists the items of one kind with the build file of each one.
    fn list_items(
        &self,
        to_listed_items: fn(&DotnetBuildFile) -> &Vec<String>,
    ) -> impl Iterator<Item = (&'files DotnetBuildFile, &'files str)> {
        self.list_build_files().flat_map(move |build_file| {
            to_listed_items(build_file)
                .iter()
                .map(move |item_path| (build_file, item_path.as_str()))
        })
    }

    /// Returns the repository path of an item. An item starts at the folder of the project, whichever file adds it.
    fn to_item_path(
        &self,
        build_file: &DotnetBuildFile,
        written_path: &str,
        read_budget: &mut ReadBudget,
    ) -> Option<String> {
        let item_path =
            self.project_properties
                .replace_properties(written_path, to_folder(&build_file.path), read_budget)?;
        to_repository_path(self.project_folder(), &item_path)
    }

    /// Lists the usings that count in each file of the project. The usings of its SDK and its packages count if the
    /// project turns them on. The usings of its build files always count.
    pub fn list_usings(&self, read_budget: &mut ReadBudget) -> Vec<DotnetUsing> {
        // start with the usings of the SDK and of the packages
        let is_property_on = |property_name: &str| self.project_properties.is_property_on(property_name);
        let mut project_usings: Vec<DotnetUsing> = Vec::new();
        if is_property_on("implicitusings") {
            let project_file = self.build_files.find_file(self.project_path);
            let project_file = project_file.and_then(|file_index| self.build_files.indexed_files.get(file_index));
            let implicit_usings = list_implicit_usings(ProjectSdk {
                sdk_name: project_file
                    .and_then(|indexed_file| indexed_file.build_file.sdk.as_deref())
                    .unwrap_or_default(),
                has_windows_forms: is_property_on("usewindowsforms"),
                has_wpf: is_property_on("usewpf"),
                has_maui: is_property_on("usemaui"),
            });
            let package_usings = self
                .list_indexed_files()
                .flat_map(|indexed_file| &indexed_file.package_usings)
                .copied();
            let added_usings: BTreeSet<&str> = package_usings.collect();

            // the SDK's own usings come first
            project_usings.extend(
                implicit_usings
                    .into_iter()
                    .chain(added_usings)
                    .map(|full_name| DotnetUsing {
                        full_name: full_name.to_owned(),
                        ..DotnetUsing::default()
                    }),
            );
        }

        // add and take away the usings of the build files in order
        let properties = &self.project_properties;
        for build_file in self.list_build_files() {
            let file_folder = to_folder(&build_file.path);
            for written_using in &build_file.source_items.usings {
                let full_name = properties.replace_properties(&written_using.full_name, file_folder, read_budget);
                let Some(full_name) = full_name else {
                    continue;
                };

                // take a using away or add it. both count toward the limit of the read
                let alias_length = written_using.alias.as_ref().map_or(0, String::len);
                if written_using.is_removed {
                    read_budget.spend_steps(project_usings.len());
                    project_usings.retain(|project_using| project_using.full_name != full_name);
                } else if read_budget.spend_text(alias_length) {
                    project_usings.push(DotnetUsing {
                        full_name,
                        ..written_using.clone()
                    });
                }
            }
        }
        project_usings
    }
}

/// Returns a path of a build file as a repository path. A path that starts with a slash starts at the root of the
/// repository.
fn to_repository_path(folder_path: &str, written_path: &str) -> Option<String> {
    let forward_slash_path = written_path.replace('\\', "/");
    // start at the root or at the folder
    let start_folder = if forward_slash_path.starts_with('/') {
        ""
    } else {
        folder_path
    };
    join_path(start_folder, &forward_slash_path)
}
