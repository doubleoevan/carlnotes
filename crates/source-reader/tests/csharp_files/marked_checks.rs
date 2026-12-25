//! Compares the checks of C# code with the ones that a comment at the end of each line names.

use source_reader::read_result::SourceCandidate;

use crate::support::{find_reading, read_files};

/// Starts the comment that names the checks of a line.
const MARK_START: &str = " // ";

/// Names the project of the marked files.
const PROJECT_PATH: &str = "src/Clinic.csproj";

/// Holds a web project, which sees the common namespaces with no using.
const PROJECT_TEXT: &str = "<Project Sdk=\"Microsoft.NET.Sdk.Web\"><PropertyGroup><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>";

/// Reads files as a web project. Compares the checks of each line of one file with those that the line's comment names.
/// A check of a value that comes straight from a visitor is marked as `rawQuery(request)`.
pub fn assert_marked(inspection_kind: &str, marked_path: &str, source_files: &[(&str, &str)]) {
    // add the project to the files and read them
    let mut project_files = vec![(PROJECT_PATH, PROJECT_TEXT)];
    project_files.extend(source_files);
    let read_result = read_files(inspection_kind, &project_files);
    let found_candidates = &find_reading(&read_result, marked_path).candidates;

    // find the text whose comments name the checks
    let marked_text = source_files
        .iter()
        .find_map(|(file_path, source_text)| (*file_path == marked_path).then_some(*source_text))
        .unwrap();

    // list each line with other checks than its comment names
    let wrong_lines: Vec<String> = (1..)
        .zip(marked_text.lines())
        .filter_map(|(line_number, line_text)| {
            // write the found checks of the line as a comment writes them
            let line_candidates = found_candidates
                .iter()
                .filter(|found_candidate| found_candidate.line == line_number);
            let found_names: Vec<String> = line_candidates.map(to_mark_text).collect();

            // take no mark from a line that is a comment itself
            let is_comment = line_text.trim_start().starts_with("//");
            let marked_names = line_text
                .split_once(MARK_START)
                .filter(|_| !is_comment)
                .map_or("", |(_, mark_text)| mark_text);

            // keep the line if the two differ
            let has_marked_checks = found_names.join(" ") == marked_names;
            (!has_marked_checks).then(|| format!("{line_number}: {line_text}\n    found {found_names:?}"))
        })
        .collect();
    assert!(wrong_lines.is_empty(), "\n{}", wrong_lines.join("\n"));
}

/// Reads one file for Security and compares the checks of each line with its comment.
pub fn assert_security_lines(source_text: &str) {
    assert_marked("security", "src/Shop.cs", &[("src/Shop.cs", source_text)]);
}

/// Returns a candidate as a comment marks it.
fn to_mark_text(source_candidate: &SourceCandidate) -> String {
    let request_text = if source_candidate.has_request_data {
        "(request)"
    } else {
        ""
    };
    format!("{}{request_text}", source_candidate.check_name)
}
