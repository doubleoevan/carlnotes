//! Checks what the project files decide: which of several declarations a name means, and the usings that count in every
//! file of a project.

use crate::support::{list_checks, list_references, list_unresolved, read_files};

/// Holds a project with no reference and no usings of its own.
const PLAIN_PROJECT: &str = "<Project Sdk=\"Microsoft.NET.Sdk\">\n</Project>\n";

/// Holds a clock class. Two projects declare it under one full name.
const CLOCK_TEXT: &str = "namespace Acme.Shared;\n\npublic class Clock { }\n";

/// Holds a class that uses the clock.
const CLOCK_USER_TEXT: &str =
    "using Acme.Shared;\n\nnamespace Acme.Work;\n\npublic class Worker\n{\n    public Clock Clock;\n}\n";

/// Writes a project that references another one.
fn to_project_text(reference_path: &str) -> String {
    format!(
        "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <ItemGroup>\n    <ProjectReference Include=\"{reference_path}\" />\n  \
         </ItemGroup>\n</Project>\n"
    )
}

/// Lists what the worker of the api project references, with the clock in two other projects.
fn list_api_references(api_project: &str, other_files: &[(&str, &str)]) -> Vec<String> {
    let mut source_files = vec![
        ("src/Acme.Api/Acme.Api.csproj", api_project),
        ("src/Acme.Api/Worker.cs", CLOCK_USER_TEXT),
        ("src/Acme.Core/Acme.Core.csproj", PLAIN_PROJECT),
        ("src/Acme.Core/Clock.cs", CLOCK_TEXT),
        ("src/Acme.Tools/Acme.Tools.csproj", PLAIN_PROJECT),
        ("src/Acme.Tools/Clock.cs", CLOCK_TEXT),
        ("src/Acme.Tools/ToolWorker.cs", CLOCK_USER_TEXT),
    ];
    source_files.extend_from_slice(other_files);
    let read_result = read_files("quality", &source_files);

    // the file of the other project always means the clock of its own project
    assert_eq!(
        list_references(&read_result, "src/Acme.Tools/ToolWorker.cs"),
        ["src/Acme.Tools/Clock.cs"]
    );
    let api_references = list_references(&read_result, "src/Acme.Api/Worker.cs");
    api_references.into_iter().map(str::to_owned).collect()
}

#[test]
fn chooses_the_declaration_of_a_referenced_project() {
    for reference_path in [
        r"..\Acme.Core\Acme.Core.csproj",
        "$(MSBuildThisFileDirectory)../Acme.Core/Acme.Core.csproj",
    ] {
        assert_eq!(
            list_api_references(&to_project_text(reference_path), &[]),
            ["src/Acme.Core/Clock.cs"],
            "{reference_path}"
        );
    }

    // the folder of the one solution above the project
    let solution_file = ("src/Acme.slnx", "<Solution />\n");
    assert_eq!(
        list_api_references(
            &to_project_text("$(SolutionDir)Acme.Core/Acme.Core.csproj"),
            &[solution_file]
        ),
        ["src/Acme.Core/Clock.cs"]
    );
}

#[test]
fn references_each_declaration_if_the_projects_decide_nothing() {
    assert_eq!(
        list_api_references(PLAIN_PROJECT, &[]),
        ["src/Acme.Core/Clock.cs", "src/Acme.Tools/Clock.cs"]
    );
}

#[test]
fn gives_a_linked_file_to_the_project_that_compiles_it() {
    let api_project = "<Project Sdk=\"Microsoft.NET.Sdk\">\n  <ItemGroup>\n    \
                       <Compile Include=\"../Shared/Clock.cs\" />\n  </ItemGroup>\n</Project>\n";
    assert_eq!(
        list_api_references(api_project, &[("src/Shared/Clock.cs", CLOCK_TEXT)]),
        ["src/Shared/Clock.cs"]
    );
}

#[test]
fn resolves_a_name_with_no_project_file() {
    let read_result = read_files(
        "quality",
        &[
            ("Assets/Scripts/Clock.cs", "public class Clock { }\n"),
            (
                "Assets/Scripts/Player/Player.cs",
                "public class Player\n{\n    private Clock _clock;\n}\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Assets/Scripts/Player/Player.cs"),
        ["Assets/Scripts/Clock.cs"]
    );
}

/// Holds a file that uses an invoice with no using of its own.
const INVOICE_USER_TEXT: &str =
    "namespace Clinic.Visits;\n\npublic class VisitService\n{\n    public Invoice Invoice;\n}\n";

/// Reads two projects that each use the invoice, with the files that give the first one its usings.
fn list_invoice_references(using_files: &[(&str, &str)]) -> (Vec<String>, Vec<String>) {
    let mut source_files = vec![
        (
            "src/Billing/Invoice.cs",
            "namespace Acme.Billing;\n\npublic class Invoice { }\n",
        ),
        ("src/Clinic/VisitService.cs", INVOICE_USER_TEXT),
        ("tools/Export/Export.csproj", PLAIN_PROJECT),
        ("tools/Export/VisitService.cs", INVOICE_USER_TEXT),
    ];
    source_files.extend_from_slice(using_files);
    let read_result = read_files("quality", &source_files);

    // list what each project's service references. a name that leads to no file is not reported as unresolved
    let to_references = |file_path: &str| -> Vec<String> {
        assert!(list_unresolved(&read_result, file_path).is_empty());
        let file_references = list_references(&read_result, file_path);
        file_references.into_iter().map(str::to_owned).collect()
    };
    (
        to_references("src/Clinic/VisitService.cs"),
        to_references("tools/Export/VisitService.cs"),
    )
}

#[test]
fn counts_a_global_using_in_its_own_project_alone() {
    let (clinic_references, export_references) = list_invoice_references(&[
        ("src/Clinic/Clinic.csproj", PLAIN_PROJECT),
        ("src/Clinic/GlobalUsings.cs", "global using Acme.Billing;\n"),
    ]);
    assert_eq!(
        clinic_references,
        ["src/Billing/Invoice.cs", "src/Clinic/GlobalUsings.cs"]
    );
    assert!(export_references.is_empty());
}

#[test]
fn counts_the_usings_of_a_project_file_and_of_the_file_above_it() {
    let using_item = "<Project>\n  <ItemGroup>\n    <Using Include=\"Acme.Billing\" />\n  </ItemGroup>\n</Project>\n";
    let (clinic_references, export_references) = list_invoice_references(&[("src/Clinic/Clinic.csproj", using_item)]);
    assert_eq!(clinic_references, ["src/Billing/Invoice.cs"]);
    assert!(export_references.is_empty());

    // a file above both projects counts in both
    let (clinic_references, export_references) = list_invoice_references(&[
        ("src/Clinic/Clinic.csproj", PLAIN_PROJECT),
        ("Directory.Build.props", using_item),
    ]);
    assert_eq!(clinic_references, ["src/Billing/Invoice.cs"]);
    assert_eq!(export_references, ["src/Billing/Invoice.cs"]);
}

#[test]
fn reads_a_type_of_dotnet_only_behind_a_visible_namespace() {
    let implicit_project = "<Project Sdk=\"Microsoft.NET.Sdk.Web\">\n  <PropertyGroup>\n    \
                            <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n";
    let to_controller = |using_line: &str| {
        format!(
            "using Microsoft.AspNetCore.Mvc;\n{using_line}\nnamespace Acme.Clinic;\n\n\
             public class VisitsController : ControllerBase\n{{\n    \
             public object Get() => new HttpClient();\n}}\n"
        )
    };

    // the project or the file brings in the namespace of the client, or neither does
    for (project_text, using_line, expected_count) in [
        (implicit_project, "", 1),
        (PLAIN_PROJECT, "using System.Net.Http;", 1),
        (PLAIN_PROJECT, "", 0),
    ] {
        let read_result = read_files(
            "performance",
            &[
                ("src/Clinic/Clinic.csproj", project_text),
                ("src/Clinic/VisitsController.cs", &to_controller(using_line)),
            ],
        );
        let found_checks = list_checks(&read_result, "src/Clinic/VisitsController.cs");
        assert_eq!(found_checks.len(), expected_count, "{project_text} {using_line}");
    }
}

#[test]
fn gives_the_file_of_a_global_using_no_reference() {
    let read_result = read_files(
        "quality",
        &[
            (
                "src/Billing/Line.cs",
                "namespace Acme.Billing;\n\npublic class Line { }\n",
            ),
            ("src/GlobalUsings.cs", "global using Acme.Billing;\n"),
        ],
    );
    assert!(list_references(&read_result, "src/GlobalUsings.cs").is_empty());
}
