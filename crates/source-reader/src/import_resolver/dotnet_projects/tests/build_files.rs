//! Tests which build files count for a project, in which order, and how many rows of them a read returns.

use super::*;

/// Lists the paths of the build files that count for a project in the order in which the build finishes them.
fn list_file_paths(dotnet_projects: &DotnetProjects, project_path: &str) -> Vec<String> {
    let build_file_parts = dotnet_projects.find_links(project_path).build_file_parts;
    build_file_parts
        .into_iter()
        .filter(|build_file_part| build_file_part.last_line.is_none())
        .map(|build_file_part| build_file_part.path)
        .collect()
}

#[test]
fn reads_the_files_that_count_for_a_project_in_order() {
    let dotnet_projects = read_projects(&[
        (
            "Directory.Build.props",
            "<Project><PropertyGroup><Level>root</Level></PropertyGroup></Project>",
        ),
        ("Directory.Packages.props", "<Project />"),
        (
            "src/Directory.Build.props",
            "<Project><Import Project=\"$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))\" />\
             <Import Project=\"$(Level).props\" /></Project>",
        ),
        ("src/root.props", "<Project><Import Project=\"root.props\" /></Project>"),
        ("src/Directory.Build.targets", "<Project />"),
        (
            "src/Api/Api.csproj",
            "<Project><Import Project=\"..\\..\\build\\Common.targets\" /></Project>",
        ),
        ("build/common.targets", "<Project />"),
        ("tests/Directory.Build.props", "<Project />"),
        ("tests/Api.Tests/Api.Tests.csproj", "<Project />"),
    ]);
    assert_eq!(
        list_file_paths(&dotnet_projects, "src/Api/Api.csproj"),
        [
            "Directory.Build.props",
            "src/root.props",
            "src/Directory.Build.props",
            "Directory.Packages.props",
            "build/common.targets",
            "src/Api/Api.csproj",
            "src/Directory.Build.targets",
        ]
    );

    // the nearest file above counts alone unless it imports the next one
    assert_eq!(
        list_file_paths(&dotnet_projects, "tests/Api.Tests/Api.Tests.csproj"),
        [
            "tests/Directory.Build.props",
            "Directory.Packages.props",
            "tests/Api.Tests/Api.Tests.csproj",
        ]
    );
    assert_eq!(
        dotnet_projects.find_links("Directory.Build.props"),
        ProjectLinks::default()
    );
}

#[test]
fn splits_a_build_file_at_each_import_that_it_reads() {
    let dotnet_projects = read_projects(&[
        ("Directory.Packages.props", "<Project />"),
        (
            "src/Directory.Packages.props",
            "<Project>\n  <PropertyGroup><Central>true</Central></PropertyGroup>\n  \
             <Import Project=\"$([MSBuild]::GetPathOfFileAbove(Directory.Packages.props, $(MSBuildThisFileDirectory)..))\" />\n  \
             <Import Project=\"missing.props\" />\n  <Import Project=\"more.props\" /><Import Project=\"last.props\" />\n  \
             <ItemGroup />\n</Project>",
        ),
        ("src/more.props", "<Project />"),
        ("src/last.props", "<Project />"),
        ("src/Api/Api.csproj", "<Project />"),
    ]);

    // two imports on one line leave no part between them. an import that leads to no file splits nothing
    assert_eq!(
        dotnet_projects.find_links("src/Api/Api.csproj").build_file_parts,
        [
            to_build_file_part("src/Directory.Packages.props", None, Some(2)),
            to_build_file_part("Directory.Packages.props", None, None),
            to_build_file_part("src/Directory.Packages.props", Some(3), Some(4)),
            to_build_file_part("src/more.props", None, None),
            to_build_file_part("src/last.props", None, None),
            to_build_file_part("src/Directory.Packages.props", Some(5), None),
            to_build_file_part("src/Api/Api.csproj", None, None),
        ]
    );
}

#[test]
fn lists_the_build_files_of_many_projects_up_to_a_limit() {
    // let every project read a chain of files with long paths
    let long_folder = format!("{}/", "a".repeat(200));
    let import_text =
        "<Project><Import Project=\"$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '..'))\" /></Project>";
    let props_paths: Vec<String> = (0..60)
        .map(|folder_depth| format!("{}Directory.Build.props", long_folder.repeat(folder_depth)))
        .collect();

    // the projects stand below the last file of the chain
    let project_paths: Vec<String> = (0..300)
        .map(|project_index| format!("{}p{project_index}/p{project_index}.csproj", long_folder.repeat(59)))
        .collect();
    let props_files = props_paths.iter().map(|file_path| (file_path.as_str(), import_text));
    let project_files = project_paths
        .iter()
        .map(|file_path| (file_path.as_str(), "<Project />"));
    let dotnet_projects = read_projects(&props_files.chain(project_files).collect::<Vec<_>>());

    // count the text that the result would hold
    let listed_bytes: usize = project_paths
        .iter()
        .flat_map(|project_path| dotnet_projects.find_links(project_path).build_file_parts)
        .map(|build_file_part| build_file_part.path.len())
        .sum();
    assert!(listed_bytes > 1_000_000, "{listed_bytes}");
    assert!(listed_bytes < 40_000_000, "{listed_bytes}");
}

#[test]
fn returns_the_rows_of_each_build_file_once() {
    let project_text = to_project("<PackageReference Include=\"Dapper\" /><Using Include=\"Shop\" />");
    let solution_text = "Project(\"{1}\") = \"Api\", \"src\\Api\\Api.csproj\", \"{2}\"\n";
    let project_path = "src/Api/Api.csproj";
    let dotnet_projects = read_projects(&[
        (project_path, &project_text),
        ("Shop.sln", solution_text),
        ("web.config", "<configuration />"),
    ]);

    // take the project with the build files that count for it
    let Some(PackageManifest::DotnetBuildFile(build_file)) = dotnet_projects.take_manifest(project_path) else {
        panic!("the project has no rows");
    };
    assert_eq!(build_file.packages.len(), 1);
    assert_eq!(
        build_file.build_file_parts,
        [to_build_file_part(project_path, None, None)]
    );

    // take the solution, and nothing for a second time or for another file
    let Some(PackageManifest::DotnetSolution(dotnet_solution)) = dotnet_projects.take_manifest("Shop.sln") else {
        panic!("the solution has no rows");
    };
    assert_eq!(dotnet_solution.project_paths, [project_path]);
    for file_path in [project_path, "Shop.sln", "web.config", "src/Api/Program.cs"] {
        assert!(dotnet_projects.take_manifest(file_path).is_none(), "{file_path}");
    }
}

#[test]
fn says_which_projects_the_limit_for_all_projects_leaves_out() {
    // let 200 projects read the same 5,000 properties
    let property_text = "<A>1</A>".repeat(5_000);
    let shared_text = format!("<Project><PropertyGroup>{property_text}</PropertyGroup></Project>");
    let project_paths: Vec<String> = (0..200)
        .map(|project_index| format!("p{project_index}/p{project_index}.csproj"))
        .collect();

    // every project reads the shared file
    let project_files = project_paths
        .iter()
        .map(|file_path| (file_path.as_str(), "<Project />"));
    let shared_file = [("Directory.Build.props", &*shared_text)].into_iter();
    let dotnet_projects = read_projects(&shared_file.chain(project_files).collect::<Vec<_>>());

    // the first projects list both files. the ones after the limit list none and say that their rows are not read
    for (project_path, part_count, first_unread_line) in [("p0/p0.csproj", 2, None), ("p199/p199.csproj", 0, Some(1))] {
        let Some(PackageManifest::DotnetBuildFile(build_file)) = dotnet_projects.take_manifest(project_path) else {
            panic!("the project has no rows");
        };
        assert_eq!(build_file.build_file_parts.len(), part_count);
        assert_eq!(build_file.first_unread_line, first_unread_line);
    }
}

#[test]
fn limits_the_rows_of_all_build_files_together() {
    let project_text = to_project(&"<PackageReference Include=\"A\" />".repeat(5_000));
    let solution_text = "Project(\"{1}\") = \"Api\", \"p1\\p1.csproj\", \"{2}\"\n";
    let project_paths: Vec<String> = (0..50)
        .map(|project_index| format!("p{project_index}/p{project_index}.csproj"))
        .collect();

    // give every project the same rows
    let project_files = project_paths
        .iter()
        .map(|file_path| (file_path.as_str(), &*project_text));
    let dotnet_projects = read_projects(&project_files.chain([("Shop.sln", solution_text)]).collect::<Vec<_>>());

    // count the rows of each file and keep the line at which they end too early
    let read_rows: Vec<(usize, Option<usize>)> = project_paths
        .iter()
        .filter_map(|project_path| dotnet_projects.take_manifest(project_path))
        .filter_map(|package_manifest| match package_manifest {
            PackageManifest::DotnetBuildFile(build_file) => {
                Some((build_file.packages.len(), build_file.first_unread_line))
            }
            _ => None,
        })
        .collect();

    // the first files are whole, and the ones after the limit say that they are not
    assert_eq!(read_rows.len(), 50);
    assert_eq!(read_rows.first(), Some(&(5_000, None)));
    assert_eq!(read_rows.last(), Some(&(0, Some(1))));
    assert_eq!(read_rows.iter().map(|(row_count, _)| row_count).sum::<usize>(), 199_999);

    // a solution takes from the same limit
    let Some(PackageManifest::DotnetSolution(dotnet_solution)) = dotnet_projects.take_manifest("Shop.sln") else {
        panic!("the solution has no rows");
    };
    assert_eq!(dotnet_solution.project_paths, [""; 0]);
}

#[test]
fn reads_hostile_build_files_in_a_short_time() {
    // hold each property in the next one many times and use the last one in many items
    let property_text: String = (0..60)
        .map(|property_index| {
            format!(
                "<P{}>$(P{property_index})$(P{property_index})$(P{property_index})</P{}>",
                property_index + 1,
                property_index + 1
            )
        })
        .collect();
    let item_text = "<Compile Include=\"$(P60)x.cs\" />".repeat(2_000);
    let hostile_text = format!(
        "<Project><PropertyGroup><P0></P0>{property_text}</PropertyGroup><ItemGroup>{item_text}</ItemGroup></Project>"
    );

    // read the file again in each project
    let project_paths: Vec<String> = (0..300)
        .map(|project_index| format!("p{project_index}/p{project_index}.csproj"))
        .collect();
    let build_files: Vec<(&str, &str)> = project_paths
        .iter()
        .map(|file_path| (file_path.as_str(), "<Project />"))
        .collect();

    // check that the reader stops early
    let start_time = std::time::Instant::now();
    let dotnet_projects = read_projects(&[&[("Directory.Build.props", &*hostile_text)], &build_files[..]].concat());
    assert_eq!(dotnet_projects.list_project_usings().len(), 300);
    assert!(start_time.elapsed().as_secs() < 5);
}
