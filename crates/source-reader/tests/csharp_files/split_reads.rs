//! Checks the links of a read that holds one part of the C# files and knows the types of the others by their declared
//! names.

use source_reader::read_result::ReadResult;

use crate::support::{list_calls, list_references, read_files, read_part};

/// Names the project file, which every part of a read gets.
const PROJECT_FILE: (&str, &str) = (
    "src/Clinic.csproj",
    r#"<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>"#,
);

/// Reads one part of a split read. Every other file belongs to another part.
pub fn read_split(inspection_kind: &str, own_files: &[(&str, &str)], other_files: &[(&str, &str)]) -> ReadResult {
    let other_paths: Vec<&str> = other_files.iter().map(|(file_path, _)| *file_path).collect();
    let mut source_files = vec![PROJECT_FILE];
    source_files.extend(own_files);
    source_files.extend(other_files);

    // the request selects every file and says which ones belong to another part
    let selected_paths: Vec<&str> = source_files.iter().map(|(file_path, _)| *file_path).collect();
    read_part(inspection_kind, &source_files, &selected_paths, &other_paths)
}

/// Reads the files of both parts together.
pub fn read_whole(inspection_kind: &str, own_files: &[(&str, &str)], other_files: &[(&str, &str)]) -> ReadResult {
    let mut source_files = vec![PROJECT_FILE];
    source_files.extend(own_files);
    source_files.extend(other_files);
    read_files(inspection_kind, &source_files)
}

#[test]
fn references_a_service_of_another_part_and_records_no_call() {
    let controller_file = (
        "src/VisitController.cs",
        r"using Acme.Clinic.Visits;

namespace Acme.Clinic.Api;

public class VisitController(VisitService visits)
{
    public Task Cancel(int id) => visits.CancelAsync(id);

    public Visit Copy() => new Visit();
}
",
    );
    let other_files = [
        (
            "src/VisitService.cs",
            "namespace Acme.Clinic.Visits;\n\npublic class VisitService\n{\n    public Task CancelAsync(int id) => Task.CompletedTask;\n}\n",
        ),
        (
            "src/Visit.cs",
            "namespace Acme.Clinic.Visits;\n\npublic class Visit\n{\n}\n",
        ),
    ];

    // a whole read finds the two calls
    let whole_result = read_whole("performance", &[controller_file], &other_files);
    assert_eq!(
        list_calls(&whole_result, controller_file.0),
        ["CancelAsync src/VisitService.cs:7", "Visit src/Visit.cs:9"]
    );

    // the part keeps both references and returns nothing about the other files
    let part_result = read_split("performance", &[controller_file], &other_files);
    assert_eq!(
        list_references(&part_result, controller_file.0),
        ["src/Visit.cs", "src/VisitService.cs"]
    );
    assert!(list_calls(&part_result, controller_file.0).is_empty());

    // the other part reports its own files
    let read_paths: Vec<&str> = part_result
        .file_readings
        .iter()
        .map(|file_reading| file_reading.source_file.path.as_str())
        .collect();
    assert_eq!(read_paths, [PROJECT_FILE.0, controller_file.0]);
    assert!(part_result.unread_paths.is_empty());
}

#[test]
fn keeps_the_references_to_a_file_that_the_parser_cannot_read() {
    let controller_file = (
        "src/VisitController.cs",
        "namespace Acme.Clinic;\n\npublic class VisitController(VisitService visits)\n{\n    public Slot Next { get; }\n}\n",
    );

    // the code between the declarations is no C#
    let service_file = (
        "src/VisitService.cs",
        "namespace Acme.Clinic;\n\npublic class VisitService\n{\n    public void Broken( { [[[ ((( ; \n    }\n}\n\npublic record Slot(int Start);\n",
    );
    let part_result = read_split("performance", &[controller_file], &[service_file]);
    assert_eq!(list_references(&part_result, controller_file.0), [service_file.0]);
}

#[test]
fn finds_no_declaration_in_a_comment_or_a_text() {
    let controller_file = (
        "src/VisitController.cs",
        "namespace Acme.Clinic;\n\npublic class VisitController(Visit visit)\n{\n}\n",
    );
    let other_file = (
        "src/Templates.cs",
        "namespace Acme.Clinic;\n\n// class Visit\n/* class Visit { } */\npublic static class Templates\n{\n    public const string First = @\"\nclass Visit { }\n\";\n    public const string Second = \"\"\"\n        class Visit { }\n        \"\"\";\n}\n",
    );
    let part_result = read_split("performance", &[controller_file], &[other_file]);
    assert!(list_references(&part_result, controller_file.0).is_empty());
}

#[test]
fn takes_the_usings_and_aliases_that_another_part_gives_the_project() {
    let service_file = (
        "src/Billing/InvoiceService.cs",
        "namespace Acme.Billing;\n\npublic class InvoiceService(Patient patient, Reminder reminder)\n{\n}\n",
    );
    let other_files = [
        (
            "src/GlobalUsings.cs",
            "global using Acme.Patients;\nglobal using Reminder = Acme.Notices.VisitReminder;\n",
        ),
        (
            "src/Patient.cs",
            "namespace Acme.Patients;\n\npublic class Patient\n{\n}\n",
        ),
        (
            "src/VisitReminder.cs",
            "namespace Acme.Notices;\n\npublic class VisitReminder\n{\n}\n",
        ),
    ];
    let whole_result = read_whole("performance", &[service_file], &other_files);
    let part_result = read_split("performance", &[service_file], &other_files);
    let whole_references = list_references(&whole_result, service_file.0);
    assert_eq!(
        whole_references,
        ["src/GlobalUsings.cs", "src/Patient.cs", "src/VisitReminder.cs"]
    );
    assert_eq!(list_references(&part_result, service_file.0), whole_references);
}

#[test]
fn records_no_call_that_a_member_of_another_part_can_hide() {
    let page_file = (
        "src/VisitPage.cs",
        r"using static Acme.Clinic.Labels;

namespace Acme.Clinic;

public partial class VisitPage : ClinicPage, IPage
{
    public void Show(int id)
    {
        Render();
        Own();
        Print();
        ToLabel(id);
    }

    private void Own() { }
}
",
    );
    let interface_file = (
        "src/IPage.cs",
        "namespace Acme.Clinic;\n\npublic interface IPage\n{\n    void Print();\n}\n",
    );
    let other_files = [
        (
            "src/VisitPage.Parts.cs",
            "namespace Acme.Clinic;\n\npublic partial class VisitPage\n{\n    private void Render() { }\n}\n",
        ),
        (
            "src/ClinicPage.cs",
            "namespace Acme.Clinic;\n\npublic class ClinicPage\n{\n    public void Print() { }\n}\n",
        ),
        (
            "src/Labels.cs",
            "namespace Acme.Clinic;\n\npublic static class Labels\n{\n    public static string ToLabel(int id) => \"\";\n}\n",
        ),
    ];
    let whole_result = read_whole("performance", &[page_file, interface_file], &other_files);
    assert_eq!(
        list_calls(&whole_result, page_file.0),
        [
            "Render src/VisitPage.Parts.cs:9",
            "Print src/ClinicPage.cs:11",
            "ToLabel src/Labels.cs:12",
        ]
    );

    // the interface declares `Print` too, but the base class hides it
    let part_result = read_split("performance", &[page_file, interface_file], &other_files);
    assert!(list_calls(&part_result, page_file.0).is_empty());
    assert_eq!(
        list_references(&part_result, page_file.0),
        [
            "src/ClinicPage.cs",
            "src/IPage.cs",
            "src/Labels.cs",
            "src/VisitPage.Parts.cs"
        ]
    );
}

#[test]
fn references_the_extension_methods_that_a_call_can_name() {
    let service_file = (
        "src/VisitService.cs",
        r"namespace Acme.Clinic;

public class Patient
{
}

public class VisitService
{
    public void Show(Visit visit, Patient patient)
    {
        visit.Describe();
        patient.Greet();
        visit.Doctor.Notify();
    }
}
",
    );
    let other_files = [
        (
            "src/Visit.cs",
            "namespace Acme.Clinic;\n\npublic class Visit\n{\n    public Doctor Doctor { get; set; }\n}\n\npublic class Doctor\n{\n}\n",
        ),
        (
            "src/VisitExtensions.cs",
            "namespace Acme.Clinic;\n\npublic static class VisitExtensions\n{\n    public static string Describe(this Visit visit) => \"\";\n}\n",
        ),
        (
            "src/PatientExtensions.cs",
            "namespace Acme.Clinic;\n\npublic static class PatientExtensions\n{\n    public static string Greet(this Patient patient) => \"\";\n}\n",
        ),
        (
            "src/DoctorExtensions.cs",
            "namespace Acme.Clinic;\n\npublic static class DoctorExtensions\n{\n    public static void Notify(this Doctor doctor) { }\n}\n",
        ),
    ];
    let whole_result = read_whole("performance", &[service_file], &other_files);
    let part_result = read_split("performance", &[service_file], &other_files);
    assert_eq!(
        list_calls(&whole_result, service_file.0),
        [
            "Describe src/VisitExtensions.cs:11",
            "Greet src/PatientExtensions.cs:12",
            "Notify src/DoctorExtensions.cs:13",
        ]
    );

    // the scan keeps the name of an extension method and not what it extends
    let whole_references = list_references(&whole_result, service_file.0);
    assert!(list_calls(&part_result, service_file.0).is_empty());
    assert_eq!(list_references(&part_result, service_file.0), whole_references);
}
