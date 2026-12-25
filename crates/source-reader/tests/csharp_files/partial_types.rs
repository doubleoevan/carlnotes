//! Checks that the parts of a partial type count as one type, in its own project alone.

use crate::support::{list_calls, list_references, list_unresolved, read_files};

/// Names the file that calls the partial type.
const SERVICE_PATH: &str = "src/VisitService.cs";

/// Holds a class that calls one method on a visit.
const SERVICE_TEXT: &str = "namespace Acme.Visits;\n\npublic class VisitService\n{\n    \
                            public void Run(Visit visit) { visit.Charge(); }\n}\n";

/// Holds the part of the visit with no method.
const VISIT_FILE: (&str, &str) = (
    "src/Visit.cs",
    "namespace Acme.Visits;\n\npublic partial class Visit\n{\n    public int Id { get; set; }\n}\n",
);

#[test]
fn names_the_part_that_declares_the_method() {
    let billing_file = (
        "src/Visit.Billing.cs",
        "namespace Acme.Visits;\n\npartial class Visit\n{\n    public void Charge() { Save(Id); }\n    \
         private void Save(int id) { }\n}\n",
    );
    let read_result = read_files("quality", &[VISIT_FILE, billing_file, (SERVICE_PATH, SERVICE_TEXT)]);
    assert_eq!(
        list_calls(&read_result, SERVICE_PATH),
        ["Charge src/Visit.Billing.cs:5"]
    );
    assert_eq!(
        list_references(&read_result, SERVICE_PATH),
        [billing_file.0, VISIT_FILE.0]
    );

    // each part references the other one
    assert_eq!(list_references(&read_result, VISIT_FILE.0), [billing_file.0]);
    assert_eq!(list_references(&read_result, billing_file.0), [VISIT_FILE.0]);
}

#[test]
fn leaves_a_method_of_a_part_that_a_generator_writes() {
    let read_result = read_files("quality", &[VISIT_FILE, (SERVICE_PATH, SERVICE_TEXT)]);
    assert!(list_calls(&read_result, SERVICE_PATH).is_empty());
    assert!(list_unresolved(&read_result, SERVICE_PATH).is_empty());
    assert_eq!(list_references(&read_result, SERVICE_PATH), [VISIT_FILE.0]);
}

#[test]
fn keeps_the_partial_types_of_two_projects_apart() {
    let startup_text = "namespace Acme;\n\npublic partial class Startup { }\n";
    let project_text = "<Project Sdk=\"Microsoft.NET.Sdk\" />\n";
    let read_result = read_files(
        "quality",
        &[
            ("src/Api/Api.csproj", project_text),
            ("src/Api/Startup.cs", startup_text),
            ("src/Jobs/Jobs.csproj", project_text),
            ("src/Jobs/Startup.cs", startup_text),
        ],
    );
    assert!(list_references(&read_result, "src/Api/Startup.cs").is_empty());
    assert!(list_references(&read_result, "src/Jobs/Startup.cs").is_empty());
}

#[test]
fn finds_a_member_in_the_first_64_parts_of_the_base_types() {
    // 63 parts of the first base type leave one place for the interface. one more part takes that place
    let record_parts = "public partial class Record { }\n".repeat(63);
    for (last_part, expected_calls) in [
        ("", vec!["Charge src/Visit.cs:5"]),
        ("public partial class Record { }\n", Vec::new()),
    ] {
        let visit_text = format!(
            "namespace Acme.Visits;\n\npublic class Visit : Record, IVisit {{ }}\n{record_parts}public interface IVisit {{ void Charge(); }}\n{last_part}"
        );
        let read_result = read_files(
            "quality",
            &[("src/Visit.cs", &visit_text), (SERVICE_PATH, SERVICE_TEXT)],
        );
        assert_eq!(list_calls(&read_result, SERVICE_PATH), expected_calls);
    }
}

#[test]
fn finds_a_member_in_the_first_64_parts() {
    // write each part with one method of its own
    let part_files: Vec<(String, String)> = (0..65)
        .map(|part_index| {
            (
                format!("src/Visit.Part{part_index:02}.cs"),
                format!(
                    "namespace Acme.Visits;\n\npartial class Visit\n{{\n    public void Run{part_index:02}() {{ }}\n}}\n"
                ),
            )
        })
        .collect();

    // call the methods of the last two parts
    let service_text = "namespace Acme.Visits;\n\npublic class VisitService\n{\n    public void Run(Visit visit)\n    {\n        \
                        visit.Run63();\n        visit.Run64();\n    }\n}\n";
    let mut source_files: Vec<(&str, &str)> = part_files
        .iter()
        .map(|(file_path, source_text)| (file_path.as_str(), source_text.as_str()))
        .collect();
    source_files.push((SERVICE_PATH, service_text));

    // expect a call only of the part that the limit keeps
    let read_result = read_files("quality", &source_files);
    assert_eq!(list_calls(&read_result, SERVICE_PATH), ["Run63 src/Visit.Part63.cs:7"]);

    // only generated code has that many parts, so its files reference the first eight and not each other
    assert_eq!(list_references(&read_result, "src/Visit.Part64.cs").len(), 8);
}
