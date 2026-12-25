//! Tests that the projects of a snapshot take a limited amount of time and memory together.

use std::time::{Duration, Instant};

use super::{read_projects, to_project};
use crate::import_resolver::dotnet_projects::build_files::BuildFiles;
use crate::import_resolver::dotnet_projects::project_reader::ProjectReader;
use crate::import_resolver::to_selection;
use crate::package_manifests::read_budget::ReadBudget;

/// Limits the time of one read in the slow build of the tests.
const TIME_LIMIT: Duration = Duration::from_secs(5);

/// Reads the last of some build files as a project and lists something of it with a limited number of steps.
fn list_with_steps<Item>(
    build_files: &[(&str, &str)],
    step_count: usize,
    list_items: impl FnOnce(&ProjectReader<'_>, &mut ReadBudget) -> Vec<Item>,
) -> Vec<Item> {
    let (_, manifest_texts) = to_selection(build_files, |_| true);
    let indexed_files = BuildFiles::read(&manifest_texts);

    // the steps count only what comes after the build files
    let (project_path, _) = build_files.last().unwrap();
    let mut project_reader = ProjectReader::new(&indexed_files, project_path);
    project_reader.read_build_files(&mut ReadBudget::new(100_000));
    list_items(&project_reader, &mut ReadBudget::new(step_count))
}

/// Writes one item many times, each time with its index.
fn repeat_item(to_item: impl Fn(usize) -> String) -> String {
    (0..100).map(to_item).collect()
}

#[test]
fn counts_each_folder_of_a_search_for_a_file_above() {
    let manifest_texts = [("Directory.Build.props".to_owned(), "<Project />".to_owned())];
    let build_files = BuildFiles::read(&manifest_texts);

    // the search goes through three folders and the root
    for (step_count, expected_index) in [(4, None), (5, Some(0))] {
        let mut read_budget = ReadBudget::new(step_count);
        assert_eq!(
            build_files.find_file_above("src/Api/Rest", "Directory.Build.props", &mut read_budget),
            expected_index
        );
    }
}

#[test]
fn counts_the_folder_in_the_path_of_a_linked_file() {
    let project_text = to_project(&repeat_item(|item_index| {
        format!("<Compile Include=\"../Visit{item_index}.cs\" />")
    }));

    // the path of each file holds the folder around the project
    let long_folder = ["Part"; 100].join("/");
    for (outer_folder, expected_count) in [("src", 100), (long_folder.as_str(), 49)] {
        // a longer path takes more of the same limit
        let project_path = format!("{outer_folder}/Api/Api.csproj");
        let linked_files = list_with_steps(&[(&project_path, &project_text)], 450, |project_reader, read_budget| {
            project_reader.list_linked_files(read_budget)
        });
        assert_eq!(linked_files.len(), expected_count, "{outer_folder}");
    }
}

#[test]
fn counts_the_alias_of_a_using() {
    for (alias_length, expected_count) in [(4, 100), (640, 37)] {
        let using_alias = "a".repeat(alias_length);
        let project_text = to_project(&repeat_item(|item_index| {
            format!("<Using Include=\"Part{item_index}\" Alias=\"{using_alias}\" />")
        }));
        let project_usings = list_with_steps(
            &[("src/Api.csproj", &project_text)],
            450,
            |project_reader, read_budget| project_reader.list_usings(read_budget),
        );
        assert_eq!(project_usings.len(), expected_count, "{alias_length}");
    }
}

#[test]
fn counts_the_usings_that_a_removed_one_is_compared_with() {
    let added_usings = repeat_item(|item_index| format!("<Using Include=\"Part{item_index}\" />"));
    let removed_usings = "<Using Remove=\"Other\" />".repeat(10);
    let project_text = to_project(&format!("{added_usings}{removed_usings}<Using Include=\"Last\" />"));

    // the last using is left out once the removed ones have taken every step
    for (step_count, expected_count) in [(1_000, 100), (2_000, 101)] {
        let project_usings = list_with_steps(
            &[("src/Api.csproj", &project_text)],
            step_count,
            |project_reader, read_budget| project_reader.list_usings(read_budget),
        );
        assert_eq!(project_usings.len(), expected_count, "{step_count}");
    }
}

#[test]
fn counts_the_wildcards_of_a_pattern() {
    for (wildcard_count, expected_paths) in [(2, vec!["src/Domain/Domain.csproj"]), (200, Vec::new())] {
        let project_pattern = "*".repeat(wildcard_count);
        let project_text = to_project(&format!(
            "<ProjectReference Include=\"../Domain/{project_pattern}.csproj\" />"
        ));
        let project_files = [
            ("src/Domain/Domain.csproj", "<Project />"),
            ("src/Api/Api.csproj", project_text.as_str()),
        ];
        let referenced_projects = list_with_steps(&project_files, 1_000, |project_reader, read_budget| {
            project_reader.list_referenced_projects(read_budget)
        });
        assert_eq!(referenced_projects, expected_paths, "{wildcard_count}");
    }
}

#[test]
fn finds_the_folder_of_the_solution_once() {
    // one property names the folder 64 times, and very many items use the property
    let solution_folders = "$(SolutionDir)".repeat(64);
    let linked_files = "<Compile Include=\"$(Folders)\" />".repeat(1_500);
    let project_text = format!(
        "<Project><PropertyGroup><Folders>{solution_folders}</Folders></PropertyGroup><ItemGroup>{linked_files}</ItemGroup></Project>"
    );

    // the solution stands 400 folders above the project
    let project_path = format!("{}/Api.csproj", ["a"; 400].join("/"));
    let started_at = Instant::now();
    read_projects(&[("Shop.sln", ""), (&project_path, &project_text)]);
    let read_time = started_at.elapsed();
    assert!(read_time < TIME_LIMIT, "{read_time:?}");
}

#[test]
fn lists_very_many_projects_of_a_pattern() {
    let project_paths: Vec<String> = (0..12_000)
        .map(|item_index| format!("src/Part{item_index}.csproj"))
        .collect();
    let mut build_files: Vec<(&str, &str)> = project_paths
        .iter()
        .map(|project_path| (project_path.as_str(), "<Project />"))
        .collect();

    // one project references all the others
    let project_text = to_project("<ProjectReference Include=\"../src/*.csproj\" />");
    build_files.push(("test/Test.csproj", &project_text));
    let started_at = Instant::now();
    let dotnet_projects = read_projects(&build_files);
    let read_time = started_at.elapsed();

    // each of them is listed
    let project_links = dotnet_projects.find_links("test/Test.csproj");
    assert_eq!(project_links.project_paths.len(), 12_000);
    assert!(read_time < TIME_LIMIT, "{read_time:?}");
}
