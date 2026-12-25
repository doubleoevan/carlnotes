//! Tests which project owns a file, which projects it sees and which usings its files have.

// the build files that count for a project, and the limits of a read
mod build_files;
mod read_limits;

use super::*;
use crate::import_resolver::to_selection;
use crate::import_resolver::workspace_builds::NO_WORKSPACE;

/// Reads projects from build files with their texts.
fn read_projects(build_files: &[(&str, &str)]) -> DotnetProjects {
    let (_, manifest_texts) = to_selection(build_files, |_| true);
    DotnetProjects::read(&manifest_texts)
}

/// Returns the text of a project with some items.
fn to_project(item_text: &str) -> String {
    format!("<Project Sdk=\"Microsoft.NET.Sdk\"><ItemGroup>{item_text}</ItemGroup></Project>")
}

/// Lists the usings of the project of a file, each with its marks.
fn list_usings(dotnet_projects: &DotnetProjects, file_path: &str) -> Vec<String> {
    let workspace_id = dotnet_projects.workspace_builds.find_workspace(file_path);
    let project_usings = &dotnet_projects.list_project_usings()[workspace_id as usize];

    // write each using the way a C# file does
    project_usings
        .iter()
        .map(|project_using| {
            let static_text = if project_using.is_static {
                "static "
            } else {
                ""
            };

            // the alias stands before the name
            let alias_text = project_using
                .alias
                .as_ref()
                .map(|using_alias| format!("{using_alias} = "));
            format!(
                "{static_text}{}{}",
                alias_text.unwrap_or_default(),
                project_using.full_name
            )
        })
        .collect()
}

/// Returns the part of a build file between two lines.
fn to_build_file_part(file_path: &str, first_line: Option<usize>, last_line: Option<usize>) -> DotnetBuildFilePart {
    DotnetBuildFilePart {
        path: file_path.to_owned(),
        first_line,
        last_line,
    }
}

/// Lists the two files that declare `Acme.Shared.Clock`.
const CLOCK_PATHS: [&str; 2] = ["src/Acme.Core/Clock.cs", "src/Acme.Tools/Clock.cs"];

#[test]
fn takes_the_own_project_and_then_the_referenced_ones() {
    let api_text = to_project("<ProjectReference Include=\"..\\Acme.Domain\\Acme.Domain.csproj\" />");
    let domain_text = to_project("<ProjectReference Include=\"../acme.core/Acme.Core.csproj\" />");
    let dotnet_projects = read_projects(&[
        ("src/Acme.Api/Acme.Api.csproj", &api_text),
        ("src/Acme.Domain/Acme.Domain.csproj", &domain_text),
        ("src/Acme.Core/Acme.Core.csproj", "<Project />"),
        ("src/Acme.Tools/Acme.Tools.csproj", "<Project />"),
    ]);

    // the api sees the core project through the domain project, whose reference has other letter case
    let workspace_builds = &dotnet_projects.workspace_builds;
    assert_eq!(
        workspace_builds.choose_paths("src/Acme.Api/Visits/Visit.cs", &CLOCK_PATHS),
        [0]
    );
    assert_eq!(
        workspace_builds.choose_paths("src/Acme.Tools/Seed.cs", &CLOCK_PATHS),
        [1]
    );
    assert_eq!(workspace_builds.choose_paths("scripts/Seed.cs", &CLOCK_PATHS), [0, 1]);
    assert_eq!(
        dotnet_projects.find_links("src/Acme.Domain/Acme.Domain.csproj"),
        ProjectLinks {
            build_file_parts: vec![to_build_file_part("src/Acme.Domain/Acme.Domain.csproj", None, None)],
            project_paths: vec!["src/Acme.Core/Acme.Core.csproj".to_owned()],
            is_incomplete: false,
        }
    );
}

#[test]
fn finds_the_projects_that_a_pattern_names() {
    // a shared build file names the projects of each module by their folders
    let shared_text = r#"<Project>
  <PropertyGroup><CorePath>$(MSBuildThisFileDirectory)\Core\*.csproj</CorePath></PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="..\Domain\*.csproj" />
    <ProjectReference Include="$(CorePath)" />
    <ProjectReference Include="..\..\shared\**\*.csproj" />
    <ProjectReference Include="..\Missing\*.csproj" />
  </ItemGroup>
</Project>"#;
    let dotnet_projects = read_projects(&[
        ("src/Directory.Build.targets", shared_text),
        ("src/Orders/Api/Orders.Api.csproj", "<Project />"),
        ("src/Orders/Domain/Orders.Domain.csproj", "<Project />"),
        ("src/Visits/Domain/Visits.Domain.csproj", "<Project />"),
        ("src/Core/Core.csproj", "<Project />"),
        ("src/Shared/Time/Clock/Clock.csproj", "<Project />"),
    ]);
    let list_references = |project_path: &str| dotnet_projects.find_links(project_path).project_paths;
    assert_eq!(
        list_references("src/Orders/Api/Orders.Api.csproj"),
        [
            "src/Orders/Domain/Orders.Domain.csproj",
            "src/Core/Core.csproj",
            "src/Shared/Time/Clock/Clock.csproj"
        ]
    );

    // the pattern of the shared file names this project too, and no project references itself
    assert_eq!(
        list_references("src/Orders/Domain/Orders.Domain.csproj"),
        ["src/Core/Core.csproj", "src/Shared/Time/Clock/Clock.csproj"]
    );
}

#[test]
fn replaces_the_properties_of_a_reference() {
    for (reference_path, solution_file) in [
        ("$(MSBuildThisFileDirectory)..\\Acme.Core\\Acme.Core.csproj", None),
        ("$(MSBuildProjectDirectory)/../Acme.Core/Acme.Core.csproj", None),
        ("$(SourceFolder)Acme.Core\\Acme.Core.csproj", None),
        ("$(RepoRoot)/src/Acme.Core/Acme.Core.csproj", None),
        ("$(CoreFolder)Acme.Core.csproj", None),
        ("$(SolutionDir)src\\Acme.Core\\Acme.Core.csproj", Some(("Acme.sln", ""))),
        (
            "$(solutiondir)\\Acme.Core\\Acme.Core.csproj",
            Some((
                "src/Acme.slnx",
                "<Solution><Project Path=\"Acme.Api/Acme.Api.csproj\" /></Solution>",
            )),
        ),
    ] {
        let api_text = to_project(&format!("<ProjectReference Include=\"{reference_path}\" />"));
        let mut build_files = vec![
            (
                "Directory.Build.props",
                "<Project><PropertyGroup><SourceFolder>$(Root)src/</SourceFolder>\
                 <Root>$(MSBuildThisFileDirectory)</Root><CoreFolder>$(Root)</CoreFolder>\
                 <CoreFolder>$(corefolder)src/</CoreFolder><CoreFolder>$(CoreFolder)Acme.Core/</CoreFolder>\
                 </PropertyGroup></Project>",
            ),
            ("src/Acme.Api/Acme.Api.csproj", &*api_text),
            ("src/Acme.Core/Acme.Core.csproj", "<Project />"),
        ];
        build_files.extend(solution_file);
        assert_eq!(
            read_projects(&build_files)
                .find_links("src/Acme.Api/Acme.Api.csproj")
                .project_paths,
            ["src/Acme.Core/Acme.Core.csproj"],
            "{reference_path}"
        );
    }

    // a computed path, an unknown property and a property that holds itself lead nowhere
    for reference_path in [
        "$([MSBuild]::NormalizePath('..', 'Acme.Core'))/Acme.Core.csproj",
        "$(Unknown)Acme.Core/Acme.Core.csproj",
        "$(Loop)Acme.Core/Acme.Core.csproj",
        "$(SolutionDir)src/Acme.Core/Acme.Core.csproj",
        "../../../../Acme.Core.csproj",
        "$(",
    ] {
        let api_text = format!(
            "<Project><PropertyGroup><Loop>$(Loop)$(Loop)</Loop></PropertyGroup><ItemGroup>\
             <ProjectReference Include=\"{reference_path}\" /></ItemGroup></Project>"
        );
        let dotnet_projects = read_projects(&[
            ("src/Acme.Api/Acme.Api.csproj", &api_text),
            ("src/Acme.Core/Acme.Core.csproj", "<Project />"),
        ]);
        let project_links = dotnet_projects.find_links("src/Acme.Api/Acme.Api.csproj");
        assert_eq!(project_links.project_paths, [""; 0], "{reference_path}");
    }
}

#[test]
fn gives_a_linked_file_to_the_first_project_that_compiles_it() {
    let linking_text = to_project(
        "<Compile Include=\"..\\Shared\\Clock.cs\" Link=\"Clock.cs\" /><Compile Include=\"..\\Common\\*.cs\" />\
         <Compile Include=\"$(MSBuildThisFileDirectory)..\\..\\lib\\**\\*.cs\" /><Compile Include=\"Own.cs\" />",
    );
    let importing_text = "<Project><Import Project=\"..\\Parts\\Parts.projitems\" Label=\"Shared\" /></Project>";
    let shared_text = to_project("<Compile Include=\"$(MSBuildThisFileDirectory)Part.cs\" />");
    let dotnet_projects = read_projects(&[
        ("src/Acme.Api/Acme.Api.csproj", &linking_text),
        ("src/Acme.Core/Acme.Core.csproj", importing_text),
        ("src/Acme.Tools/Acme.Tools.csproj", &linking_text),
        ("src/Parts/Parts.projitems", &shared_text),
    ]);

    // name the project of each file by the index of its folder
    let workspace_builds = &dotnet_projects.workspace_builds;
    for (file_path, project_index) in [
        ("src/Acme.Api/Visits/Visit.cs", 0),
        ("src/Acme.Tools/Seed.cs", 2),
        ("src/shared/clock.cs", 0),
        ("src/Shared/Other.cs", NO_WORKSPACE),
        ("src/Common/Text.cs", 0),
        ("src/Common/Deep/Text.cs", NO_WORKSPACE),
        ("lib/a/b/Text.cs", 0),
        ("lib/Text.cs", 0),
        ("src/Parts/Part.cs", 1),
        ("Text.cs", NO_WORKSPACE),
    ] {
        assert_eq!(workspace_builds.find_workspace(file_path), project_index, "{file_path}");
    }
}

#[test]
fn joins_the_usings_of_a_project() {
    let dotnet_projects = read_projects(&[
        (
            "Directory.Build.props",
            "<Project><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>\
             <ItemGroup><Using Include=\"Acme.Shared\" /></ItemGroup></Project>",
        ),
        (
            "src/Api/Api.csproj",
            "<Project Sdk=\"Microsoft.NET.Sdk.Web\"><ItemGroup><Using Remove=\"System.IO\" />\
             <Using Include=\"System.Math\" Static=\"true\" /><Using Include=\"Acme.Visit\" Alias=\"Visit\" /></ItemGroup></Project>",
        ),
        ("src/Core/Core.csproj", "<Project Sdk=\"Microsoft.NET.Sdk\" />"),
        (
            "src/Old/Old.csproj",
            "<Project><PropertyGroup><ImplicitUsings>disable</ImplicitUsings></PropertyGroup></Project>",
        ),
        (
            "src/Forms/Forms.csproj",
            "<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup><UseWindowsForms>true</UseWindowsForms>\
             <UseWPF>true</UseWPF></PropertyGroup></Project>",
        ),
        (
            "src/Jobs/Jobs.csproj",
            "<Project Sdk=\"Microsoft.NET.Sdk.Worker/10.0.100\" />",
        ),
        (
            "src/Pages/Pages.csproj",
            "<Project><Import Project=\"Sdk.props\" Sdk=\"Microsoft.NET.Sdk.BlazorWebAssembly\" /></Project>",
        ),
    ]);

    // each project has the usings of the file above it. a project that does not turn them off has the usings of its SDK
    // too
    let base_usings = [
        "System",
        "System.Collections.Generic",
        "System.IO",
        "System.Linq",
        "System.Net.Http",
        "System.Threading",
        "System.Threading.Tasks",
        "System.Net.Http.Json",
        "Acme.Shared",
    ];
    assert_eq!(list_usings(&dotnet_projects, "src/Core/Visit.cs"), base_usings);
    assert_eq!(list_usings(&dotnet_projects, "src/Old/Visit.cs"), ["Acme.Shared"]);

    // the web project takes one away and adds two of its own
    let web_usings = list_usings(&dotnet_projects, "src/Api/Visit.cs");
    assert!(!web_usings.contains(&"System.IO".to_owned()));
    assert_eq!(web_usings.len(), 18);
    assert_eq!(web_usings[16..], ["static System.Math", "Visit = Acme.Visit"]);
    assert!(web_usings.contains(&"Microsoft.AspNetCore.Builder".to_owned()));

    // the other SDKs add usings of their own
    for (file_path, expected_using, using_count) in [
        ("src/Forms/Main.cs", "System.Windows.Forms", 9),
        ("src/Jobs/Reminders.cs", "Microsoft.Extensions.Hosting", 13),
        ("src/Pages/Home.cs", "Microsoft.Extensions.Logging", 12),
    ] {
        let project_usings = list_usings(&dotnet_projects, file_path);
        assert!(
            project_usings
                .iter()
                .any(|project_using| project_using == expected_using),
            "{file_path}"
        );
        assert_eq!(project_usings.len(), using_count, "{file_path}");
    }
}

#[test]
fn adds_the_usings_of_a_package_and_of_an_sdk() {
    let to_project = |sdk_name: &str, item_text: &str| {
        format!(
            "<Project Sdk=\"{sdk_name}\"><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>\
             <ItemGroup>{item_text}</ItemGroup></Project>"
        )
    };

    // turn on .NET MAUI, and name packages that add no usings
    let maui_property = "</ItemGroup><PropertyGroup><UseMaui>true</UseMaui></PropertyGroup><ItemGroup>";
    let version_items = "<PackageVersion Include=\"Sentry\" Version=\"6.0.0\" />\
                         <PackageReference Include=\"SentryTools\" Version=\"1.0.0\" />";
    for (sdk_name, item_text, added_usings) in [
        (
            "Microsoft.NET.Sdk",
            "<PackageReference Include=\"Aspire.Hosting.AppHost\" />",
            &["Aspire.Hosting", "Aspire.Hosting.ApplicationModel"][..],
        ),
        (
            "Aspire.AppHost.Sdk/13.0.0",
            "",
            &["Aspire.Hosting", "Aspire.Hosting.ApplicationModel"][..],
        ),
        // a package brings the one that its name starts with
        (
            "Microsoft.NET.Sdk",
            "<PackageReference Include=\"sentry.AspNetCore\" /><PackageReference Include=\"Sentry\" />",
            &["Sentry"][..],
        ),
        // a central version gives the project no package, and a longer word is another name
        ("Microsoft.NET.Sdk", version_items, &[][..]),
    ] {
        let dotnet_projects = read_projects(&[("src/Host/Host.csproj", &to_project(sdk_name, item_text))]);
        let project_usings = list_usings(&dotnet_projects, "src/Host/Program.cs");
        assert_eq!(project_usings[8..], *added_usings, "{sdk_name} {item_text}");
    }

    // an app for phones has the usings of .NET MAUI
    let dotnet_projects = read_projects(&[("src/App/App.csproj", &to_project("Microsoft.NET.Sdk", maui_property))]);
    let app_usings = list_usings(&dotnet_projects, "src/App/Main.cs");
    assert_eq!(app_usings.len(), 26);
    assert!(app_usings.contains(&"Microsoft.Maui.Controls".to_owned()));
}
