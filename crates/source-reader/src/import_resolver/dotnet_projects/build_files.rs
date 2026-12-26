//! Holds the .NET build files and the solutions of a snapshot and finds each one by its path.

use std::collections::{BTreeSet, HashMap, HashSet};

use crate::import_resolver::dotnet_projects::implicit_usings::list_package_usings;
use crate::import_resolver::glob_pattern::compile_glob;
use crate::package_manifests::dotnet_build_file::read_dotnet_build_file;
use crate::package_manifests::dotnet_solution::{PROJECT_FILE_ENDING, read_dotnet_solution};
use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::dotnet_build_file_rows::{
    DotnetBuildFile, DotnetPackageItemKind, DotnetSolution, DotnetSourceItems,
};
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Ends the names of the files that a build reads. Projects import the last three.
const BUILD_FILE_ENDINGS: [&str; 4] = [PROJECT_FILE_ENDING, ".props", ".targets", ".projitems"];

/// Ends the names of the solutions.
const SOLUTION_ENDINGS: [&str; 2] = [".sln", ".slnx"];

/// Limits the rows of every build file and solution of a snapshot together. A row with a long text counts more. A
/// public repository with 647 build files takes a twentieth of it.
const MAXIMUM_ROW_STEPS: usize = 200_000;

/// Names the file that lists the packages of an older project.
const PACKAGES_FILE_NAME: &str = "packages.config";

/// Holds one build file with the names of its properties in lower case. MSBuild reads a name in any letter case.
#[derive(Debug)]
pub(super) struct IndexedBuildFile {
    /// Holds what the file declares.
    pub build_file: DotnetBuildFile,
    /// Lists the names of the properties in lower case, in file order.
    pub property_names: Vec<String>,
    /// Lists the usings that the packages of the file add to a project, each one once.
    pub package_usings: BTreeSet<&'static str>,
}

/// Holds the build files and the solutions of a snapshot.
#[derive(Debug, Default)]
pub(super) struct BuildFiles {
    /// Lists the build files.
    pub indexed_files: Vec<IndexedBuildFile>,
    /// Lists the solutions.
    solutions: Vec<DotnetSolution>,
    /// Finds a build file by its path in lower case. A build on Windows reads a path in any letter case.
    build_file_index_by_path: HashMap<String, usize>,
    /// Finds the folder of the first solution that names a project, by the project's path in lower case.
    solution_folder_by_project: HashMap<String, String>,
    /// Holds the folders that hold a solution.
    folders_with_solution: HashSet<String>,
}

/// Says whether a file is a build file of .NET.
pub(super) fn is_build_file(file_path: &str) -> bool {
    BUILD_FILE_ENDINGS
        .iter()
        .any(|file_ending| file_path.ends_with(file_ending))
}

/// Says whether a file is a solution of .NET.
pub(super) fn is_solution(file_path: &str) -> bool {
    SOLUTION_ENDINGS
        .iter()
        .any(|file_ending| file_path.ends_with(file_ending))
}

/// Says whether a file lists the packages of an older project.
pub(super) fn is_packages_file(file_path: &str) -> bool {
    to_file_name(file_path).eq_ignore_ascii_case(PACKAGES_FILE_NAME)
}

/// Says whether a file tells the resolver about the projects of .NET or their packages.
pub fn is_dotnet_manifest(file_path: &str) -> bool {
    is_build_file(file_path) || is_solution(file_path) || is_packages_file(file_path)
}

impl BuildFiles {
    /// Reads the build files and the solutions among the manifests of a snapshot.
    pub fn read(manifest_texts: &[(String, String)]) -> Self {
        let mut build_files = Self::default();
        let mut row_budget = ReadBudget::new(MAXIMUM_ROW_STEPS);
        for (manifest_path, manifest_text) in manifest_texts {
            // tell the files with packages from the solutions
            if is_build_file(manifest_path) || is_packages_file(manifest_path) {
                let build_file = read_dotnet_build_file(manifest_path, manifest_text, &mut row_budget);
                build_files.add_build_file(build_file);
            } else if is_solution(manifest_path) {
                // a solution takes its rows from the same budget
                build_files.add_solution(read_dotnet_solution(manifest_path, manifest_text, &mut row_budget));
            }
        }
        build_files
    }

    /// Adds a build file. A file with another root element is none.
    fn add_build_file(&mut self, build_file: Option<DotnetBuildFile>) {
        let Some(build_file) = build_file else {
            return;
        };
        let property_names = build_file.properties.iter();
        let property_names = property_names
            .map(|build_property| build_property.name.to_lowercase())
            .collect();

        // a central version alone gives a project no package
        let referenced_packages = build_file
            .packages
            .iter()
            .filter(|dotnet_package| dotnet_package.item_kind != DotnetPackageItemKind::PackageVersion);
        let package_usings = referenced_packages
            .flat_map(|dotnet_package| list_package_usings(&dotnet_package.package_name.to_lowercase()))
            .copied()
            .collect();

        // two paths that differ only in letter case keep the first file
        let file_index = self.indexed_files.len();
        self.build_file_index_by_path
            .entry(build_file.path.to_lowercase())
            .or_insert(file_index);
        self.indexed_files.push(IndexedBuildFile {
            build_file,
            property_names,
            package_usings,
        });
    }

    /// Adds a solution with the projects that it names.
    fn add_solution(&mut self, dotnet_solution: DotnetSolution) {
        let solution_folder = to_folder(&dotnet_solution.path);
        // the first solution that names a project keeps it
        for project_path in &dotnet_solution.project_paths {
            self.solution_folder_by_project
                .entry(project_path.to_lowercase())
                .or_insert_with(|| solution_folder.to_owned());
        }
        self.folders_with_solution.insert(solution_folder.to_owned());
        self.solutions.push(dotnet_solution);
    }

    /// Returns what each build file and solution declares by its path, without what only the resolver reads.
    pub fn into_manifests(self) -> HashMap<String, PackageManifest> {
        let build_files = self.indexed_files.into_iter().map(|indexed_file| {
            let build_file = DotnetBuildFile {
                source_items: DotnetSourceItems::default(),
                ..indexed_file.build_file
            };
            (
                build_file.path.clone(),
                PackageManifest::DotnetBuildFile(Box::new(build_file)),
            )
        });
        let solution_manifests = self.solutions.into_iter().map(|dotnet_solution| {
            (
                dotnet_solution.path.clone(),
                PackageManifest::DotnetSolution(Box::new(dotnet_solution)),
            )
        });
        build_files.chain(solution_manifests).collect()
    }

    /// Lists the packages that the build files name, in lower case. NuGet reads a name in any letter case.
    pub fn list_declared_packages(&self) -> HashSet<String> {
        let every_package = self
            .indexed_files
            .iter()
            .flat_map(|indexed_file| &indexed_file.build_file.packages);

        every_package
            .map(|dotnet_package| dotnet_package.package_name.to_lowercase())
            .collect()
    }

    /// Lists the paths of the project files.
    pub fn list_project_paths(&self) -> impl Iterator<Item = &str> {
        let file_paths = self
            .indexed_files
            .iter()
            .map(|indexed_file| indexed_file.build_file.path.as_str());
        file_paths.filter(|file_path| file_path.ends_with(PROJECT_FILE_ENDING))
    }

    /// Finds a build file by its path in any letter case.
    pub fn find_file(&self, file_path: &str) -> Option<usize> {
        self.build_file_index_by_path.get(&file_path.to_lowercase()).copied()
    }

    /// Finds the project files that a pattern stands for, such as `src/Orders/*/*.csproj`.
    pub fn list_matching_projects(&self, path_pattern: &str, read_budget: &mut ReadBudget) -> Vec<&str> {
        let Some(glob_pattern) = compile_glob(&path_pattern.to_lowercase()) else {
            return Vec::new();
        };
        self.list_project_paths()
            .filter(|project_path| glob_pattern.is_match(&project_path.to_lowercase(), read_budget))
            .collect()
    }

    /// Counts the build files.
    pub fn count_files(&self) -> usize {
        self.indexed_files.len()
    }

    /// Finds the nearest build file of a name in a folder or above it. Each folder counts toward the limit of the read.
    pub fn find_file_above(&self, start_folder: &str, file_name: &str, read_budget: &mut ReadBudget) -> Option<usize> {
        to_folder_chain(start_folder)
            .take_while(|above_folder| read_budget.spend_text(above_folder.len()))
            .find_map(|above_folder| self.find_file(&join_path(above_folder, file_name)?))
    }

    /// Finds the folder of a project's solution. The first solution that names the project counts, or else the nearest
    /// solution above it.
    pub fn find_solution_folder(&self, project_path: &str) -> Option<&str> {
        let named_folder = self.solution_folder_by_project.get(&project_path.to_lowercase());
        // look above a project that no solution names
        named_folder
            .or_else(|| {
                to_folder_chain(to_folder(project_path))
                    .find_map(|outer_folder| self.folders_with_solution.get(outer_folder))
            })
            .map(String::as_str)
    }
}
