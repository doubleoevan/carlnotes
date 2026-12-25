//! Checks which C# files a page or a window references: its code, its model, its base class and its services.

use crate::support::{find_reading, list_calls, list_references, list_unresolved, read_files, read_part};
use crate::timed_reads::read_in_time;

/// Declares the page model of a page in a namespace of its own.
fn write_page_model(model_namespace: &str) -> String {
    format!(
        "namespace Clinic.Pages.{model_namespace};\npublic class IndexModel : PageModel {{ public Visit Visit; }}\n"
    )
}

#[test]
fn links_a_page_to_the_model_beside_it() {
    let (visit_model, patient_model) = (write_page_model("Visits"), write_page_model("Patients"));
    let read_result = read_files(
        "security",
        &[
            (
                "Pages/Visits/Index.cshtml",
                "@page\n@model IndexModel\n<h1>@Model.Visit</h1>\n",
            ),
            ("Pages/Visits/Index.cshtml.cs", &visit_model),
            ("Pages/Patients/Index.cshtml.cs", &patient_model),
            ("Pages/Patients/List.cshtml", "@model IndexModel\n"),
            (
                "Pages/Patients/Card.cshtml",
                "@model Clinic.Pages.Patients.IndexModel\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Pages/Visits/Index.cshtml"),
        ["Pages/Visits/Index.cshtml.cs"]
    );

    // two files declare the name, and neither one holds the code of the other page. a full name says which one it is
    assert!(list_references(&read_result, "Pages/Patients/List.cshtml").is_empty());
    assert_eq!(
        list_references(&read_result, "Pages/Patients/Card.cshtml"),
        ["Pages/Patients/Index.cshtml.cs"]
    );
}

#[test]
fn links_a_component_to_its_services_its_base_class_and_its_code() {
    let component_text = "\u{feff}@inject IVisitService Visits\r\n  @inject IStringLocalizer<Texts> Loc;\r\n@inherits Clinic.Web.VisitPage<Visit>\r\n<p>@Visits.Count</p>\r\nmail@model.example @model Clinic.Other\r\n";
    let read_result = read_files(
        "performance",
        &[
            ("Web/Visits.razor", component_text),
            (
                "Web/Visits.razor.cs",
                "namespace Clinic.Web;\npublic partial class Visits { }\n",
            ),
            (
                "Web/VisitPage.cs",
                "namespace Clinic.Web;\npublic class VisitPage<T> { }\npublic class Other { }\n",
            ),
            ("Core/Texts.cs", "namespace Clinic.Core;\npublic class Texts { }\n"),
            (
                "Core/Visit.cs",
                "namespace Clinic.Core;\npublic record Visit(int Id);\n",
            ),
            (
                "Core/OldVisit.cs",
                "namespace Clinic.Old;\nfile record Visit(int Id);\n",
            ),
            (
                "Core/IVisitService.cs",
                "namespace Clinic.Core;\npublic interface IVisitService { int Count { get; } }\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Web/Visits.razor"),
        [
            "Core/IVisitService.cs",
            "Core/Texts.cs",
            "Core/Visit.cs",
            "Web/VisitPage.cs",
            "Web/Visits.razor.cs",
        ]
    );
}

#[test]
fn leaves_the_types_inside_other_types_to_their_own_file() {
    let read_result = read_files(
        "performance",
        &[
            (
                "Pages/Visit.cshtml",
                "@model global::Clinic.Visit\n@inject Notes Notes\n@inject Row Row\n",
            ),
            ("Core/Visit.cs", "namespace Clinic; public class Visit { }\n"),
            ("Core/Notes.cs", "namespace Clinic; public class Notes { }\n"),
            (
                "Core/Table.cs",
                "namespace Clinic; public class Table { public class Notes { } public class Row { } }\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Pages/Visit.cshtml"),
        ["Core/Notes.cs", "Core/Visit.cs"]
    );
}

#[test]
fn reads_the_first_types_of_a_page_and_no_long_one() {
    // name one service more than the reader takes from a page
    let service_lines: String = (0..65)
        .map(|service_index| format!("@inject IService{service_index:02} Service\n"))
        .collect();
    let service_text: String = (0..65)
        .map(|service_index| format!("public interface IService{service_index:02} {{ }}\n"))
        .collect();

    // write a page with the last service alone and one with a name that is too long
    let long_line = format!("@inject Visit<{}> Visit\n", "Row,".repeat(127) + "Rows");
    let page_paths = ["Web/Services.razor", "Web/Last.razor", "Web/Long.razor"];
    let last_service = "@inject IService64 Service\n";
    let read_result = read_files(
        "quality",
        &[
            (page_paths[0], &*service_lines),
            (page_paths[1], last_service),
            (page_paths[2], &*long_line),
            (
                "Core/Services.cs",
                &*service_text.replace("public interface IService64 { }\n", ""),
            ),
            ("Core/Last.cs", "public interface IService64 { }\n"),
            ("Core/Row.cs", "public class Row { }\n"),
        ],
    );
    let page_links = page_paths.map(|page_path| list_references(&read_result, page_path));
    assert_eq!(page_links, [vec!["Core/Services.cs"], vec!["Core/Last.cs"], vec![]]);
}

#[test]
fn links_a_window_and_an_older_page_to_their_classes() {
    let read_result = read_files(
        "quality",
        &[
            (
                "Desktop/MainWindow.xaml",
                "<Window xmlns:x=\"http://schemas.example/xaml\"\n  x:Class=\"Clinic.Desktop.MainWindow\" />\n",
            ),
            (
                "Desktop/Windows/Main.cs",
                "namespace Clinic.Desktop { public partial class MainWindow : Window { } }\n",
            ),
            (
                "Web/Search.aspx",
                "<%@ Page Language=\"C#\"\n  inherits=\"Clinic.Web.SearchPage, Clinic.Web\" %>\n",
            ),
            (
                "Web/SearchPage.cs",
                "namespace Clinic.Web { public class SearchPage : Page { } }\n",
            ),
            (
                "Tests/MainWindow.cs",
                "namespace Clinic.Tests { public class MainWindow { } public class SearchPage { } }\n",
            ),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Desktop/MainWindow.xaml"),
        ["Desktop/Windows/Main.cs"]
    );
    assert_eq!(list_references(&read_result, "Web/Search.aspx"), ["Web/SearchPage.cs"]);
}

#[test]
fn links_a_page_to_the_types_of_the_read_alone() {
    let page_text = "@model ILogger<IndexModel>\n@inject Clinic.Missing.Visit Visit\n<script>class Visit { } function load() { }</script>\n";
    let read_result = read_files(
        "quality",
        &[
            ("Pages/Index.cshtml", page_text),
            ("Models/IndexModel.cs", &write_page_model("Visits")),
            ("Models/Visit.cs", "namespace Clinic; public class Visit { }\n"),
        ],
    );
    assert_eq!(
        list_references(&read_result, "Pages/Index.cshtml"),
        ["Models/IndexModel.cs"]
    );

    // a page has no symbols
    assert!(
        find_reading(&read_result, "Pages/Index.cshtml")
            .source_file
            .symbols
            .is_empty()
    );

    // a page has no calls, and a type of a package is not missing
    assert!(list_calls(&read_result, "Pages/Index.cshtml").is_empty());
    assert!(list_unresolved(&read_result, "Pages/Index.cshtml").is_empty());
}

#[test]
fn links_a_page_to_the_files_of_another_part() {
    let source_files = [
        ("Pages/Index.cshtml", "@model IndexModel\n"),
        ("Pages/Index.cshtml.cs", &*write_page_model("Visits")),
    ];
    let selected_paths = ["Pages/Index.cshtml", "Pages/Index.cshtml.cs"];
    let read_result = read_part("security", &source_files, &selected_paths, &["Pages/Index.cshtml.cs"]);
    assert_eq!(
        list_references(&read_result, "Pages/Index.cshtml"),
        ["Pages/Index.cshtml.cs"]
    );
}

#[test]
fn reads_a_crafted_page_in_the_time_of_its_length() {
    // write a name that many namespaces declare, types inside types and marks that never end
    let class_text = (0..4000)
        .map(|page_index| format!("namespace Part{page_index} {{ class Visit {{ }} }}\n"))
        .collect::<String>();
    let page_texts = [
        "@model Visit\n".repeat(15_000),
        format!("@model {}\n", "A<".repeat(250)).repeat(390),
        "@inject a ".repeat(20_000),
        "<%@ Page Inherits=".repeat(11_000),
        "x:Class=\"".repeat(20_000),
    ];

    // name a page, an older page and a window for each text
    let page_paths: Vec<String> = (0..page_texts.len())
        .flat_map(|page_index| ["cshtml", "aspx", "xaml"].map(|file_ending| format!("Page{page_index}.{file_ending}")))
        .collect();

    // give each text to its three files
    let mut source_files: Vec<(&str, &str)> = page_paths
        .iter()
        .zip(page_texts.iter().flat_map(|page_text| [page_text; 3]))
        .map(|(file_path, page_text)| (file_path.as_str(), page_text.as_str()))
        .collect();
    source_files.push(("Visits.cs", &class_text));

    // a file that the reader cannot end is one that it does not read
    read_in_time("quality", &source_files);
}
