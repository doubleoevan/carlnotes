//! Lists the project files of a .NET solution, from the text of a `.sln` or the XML of a `.slnx`.

use quick_xml::events::Event;
use quick_xml::{Reader, XmlVersion};

use crate::package_manifests::read_budget::ReadBudget;
use crate::read_result::build_files::dotnet_build_file_rows::DotnetSolution;
use crate::repository_path::{join_path, to_folder};

/// Limits the projects of one solution.
const MAXIMUM_PROJECTS: usize = 5_000;

/// Ends the name of a C# project file.
pub const PROJECT_FILE_ENDING: &str = ".csproj";

/// Reads a solution. A project of another language and a project outside the repository are left out. The list ends too
/// early once the build files of the snapshot have used the budget up.
pub fn read_dotnet_solution(solution_path: &str, solution_text: &str, row_budget: &mut ReadBudget) -> DotnetSolution {
    let written_paths = if solution_path.to_ascii_lowercase().ends_with(".slnx") {
        list_xml_paths(solution_text)
    } else {
        list_text_paths(solution_text)
    };

    // place each project in the repository. a solution names its projects from its own folder
    let solution_folder = to_folder(solution_path);
    let project_paths = written_paths
        .into_iter()
        .filter(|written_path| written_path.to_ascii_lowercase().ends_with(PROJECT_FILE_ENDING))
        .filter_map(|written_path| join_path(solution_folder, &written_path.replace('\\', "/")))
        .take(MAXIMUM_PROJECTS)
        .take_while(|project_path| row_budget.spend_text(project_path.len()))
        .collect();

    // name the solution beside its projects
    DotnetSolution {
        path: solution_path.to_owned(),
        project_paths,
    }
}

/// Lists the paths of a `.sln`. A line such as `Project("{…}") = "Shop", "src\Shop\Shop.csproj", "{…}"` names one.
fn list_text_paths(solution_text: &str) -> Vec<String> {
    solution_text
        .lines()
        .filter(|solution_line| solution_line.trim_start().starts_with("Project("))
        .filter_map(|solution_line| solution_line.split('"').nth(5).map(str::to_owned))
        .collect()
}

/// Lists the paths of a `.slnx`. An element such as `<Project Path="src/Shop/Shop.csproj" />` names one. The list ends
/// at broken XML.
fn list_xml_paths(solution_text: &str) -> Vec<String> {
    let mut written_paths = Vec::new();
    let mut xml_reader = Reader::from_str(solution_text);
    while let Ok(xml_event) = xml_reader.read_event() {
        let xml_element = match xml_event {
            Event::Start(xml_element) | Event::Empty(xml_element) => xml_element,
            Event::Eof => break,
            _ => continue,
        };
        if xml_element.local_name().into_inner() != "Project" {
            continue;
        }

        // take the path of the project
        let path_attribute = xml_element.try_get_attribute("Path").ok().flatten();
        let written_path =
            path_attribute.and_then(|path_attribute| path_attribute.normalized_value(XmlVersion::Implicit1_0).ok());
        written_paths.extend(written_path.map(std::borrow::Cow::into_owned));
    }
    written_paths
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the projects of a solution whose snapshot can have many rows.
    fn list_projects(solution_path: &str, solution_text: &str) -> Vec<String> {
        read_dotnet_solution(solution_path, solution_text, &mut ReadBudget::new(100_000)).project_paths
    }

    #[test]
    fn lists_the_projects_of_a_text_solution() {
        let solution_text = "\u{feff}\r\nMicrosoft Visual Studio Solution File, Format Version 12.00\r\n\
             Project(\"{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}\") = \"Shop.Api\", \"src\\Shop.Api\\Shop.Api.csproj\", \"{1}\"\r\nEndProject\r\n\
             Project(\"{2150E333-8FDC-42A3-9474-1A3956D46DE8}\") = \"src\", \"src\", \"{2}\"\r\nEndProject\r\n\
             Project(\"{F2A71F9B-5D33-465A-A702-920D77279786}\") = \"Shop.Rules\", \"src\\Shop.Rules\\Shop.Rules.fsproj\", \"{3}\"\r\nEndProject\r\n\
             Project(\"{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}\") = \"Outside\", \"..\\..\\Outside\\Outside.csproj\", \"{4}\"\r\nEndProject\r\n\
             Project(\"broken\r\n";
        assert_eq!(
            list_projects("backend/Shop.sln", solution_text),
            ["backend/src/Shop.Api/Shop.Api.csproj"]
        );
    }

    #[test]
    fn lists_the_projects_of_an_xml_solution() {
        let solution_text = "<Solution>\n  <Folder Name=\"/src/\">\n    <Project Path=\"src/Shop.Api/Shop.Api.csproj\" />\n    \
             <Project Path=\"src\\Shop.Core\\Shop.Core.csproj\"><BuildType Solution=\"Debug|*\" /></Project>\n  </Folder>\n  \
             <Project Path=\"tools/Seed/Seed.csproj\"></wrong>\n  <Project Path=\"late/Late.csproj\" />\n</Solution>\n";
        assert_eq!(
            list_projects("Shop.slnx", solution_text),
            [
                "src/Shop.Api/Shop.Api.csproj",
                "src/Shop.Core/Shop.Core.csproj",
                "tools/Seed/Seed.csproj",
            ]
        );
    }
}
