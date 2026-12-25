//! Writes what the link of a file found into the file's reading.

use std::borrow::Cow;
use std::collections::BTreeSet;

use crate::file_reading::FileReading;
use crate::linked_checks::{FoundCandidate, cut_observation};
use crate::name_table::NameTable;
use crate::read_result::{
    PackageCallSite, PackageEcosystem, QueryLocation, SourceCandidate, SourceFile, UnreadPath, UnreadReason,
    remove_repeated_candidates,
};
use crate::shared_text::{SharedText, TextPool};

/// Holds one use of a class or a function from a package outside the selection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackageUse<'link> {
    /// Names the class or the function in full, as an import writes it. A use of C# names the packages that ship the
    /// type or the method, with a space between two of them.
    pub imported_name: Cow<'link, str>,
    /// Holds the name that the file's code writes for the class or the function.
    pub bound_name: &'link str,
    /// Names the member that the use calls or reads, or the class that the use constructs.
    pub api_name: &'link str,
    /// Holds the line of the called or read name.
    pub line: u32,
    /// Counts the calls and constructions with their name on the line.
    pub calls_on_line: usize,
}

/// Lists the index and the request path of each reading that holds a language's facts, in path order. A reading that
/// the request does not name is not linked and loses its facts.
pub fn list_linked_readings<'read>(
    request_paths: &'read [String],
    file_readings: &mut [Box<FileReading>],
    to_packed_facts: impl Fn(&mut FileReading) -> &mut Option<Box<[u8]>>,
) -> Vec<(usize, &'read str)> {
    // sort the request's paths only if a reading holds facts
    let has_facts = file_readings
        .iter_mut()
        .any(|file_reading| to_packed_facts(file_reading).is_some());
    if !has_facts {
        return Vec::new();
    }
    let mut sorted_paths: Vec<&str> = request_paths.iter().map(String::as_str).collect();
    sorted_paths.sort_unstable();

    // find each reading's path among the request's paths. the index keeps the request's copy of the path
    let mut linked_readings = Vec::new();
    for (reading_index, file_reading) in file_readings.iter_mut().enumerate() {
        if to_packed_facts(file_reading).is_none() {
            continue;
        }
        let request_index = sorted_paths.binary_search(&file_reading.source_file.path.as_str());

        // drop the facts of a file that the request does not name
        match request_index
            .ok()
            .and_then(|request_index| sorted_paths.get(request_index))
        {
            Some(request_path) => linked_readings.push((reading_index, *request_path)),
            None => *to_packed_facts(file_reading) = None,
        }
    }
    linked_readings
}

/// Removes the readings whose link failed and returns their paths as files that could not be parsed.
pub fn remove_failed_readings(
    file_readings: &mut Vec<Box<FileReading>>,
    mut failed_indexes: Vec<usize>,
) -> Vec<UnreadPath> {
    // remove the last index first, because a removed reading moves the later ones
    failed_indexes.sort_unstable();
    let failed_readings = failed_indexes
        .into_iter()
        .rev()
        .map(|failed_index| file_readings.remove(failed_index));
    failed_readings
        .map(|failed_reading| UnreadPath {
            path: failed_reading.source_file.path,
            reason: UnreadReason::ParseFailure,
        })
        .collect()
}

/// Writes the references, the unresolved imports and the route lines of a file into its map entry.
pub fn add_edges(
    source_file: &mut SourceFile,
    referenced_paths: &BTreeSet<&str>,
    unresolved_names: &BTreeSet<String>,
    route_lines: &[u32],
    text_pool: &mut TextPool,
) {
    // share one text for each path that the file references
    source_file.references = referenced_paths
        .iter()
        .map(|linked_path| text_pool.to_shared_text(linked_path))
        .collect();

    // list the imports from a selected package or project that no selected file declares
    source_file.unresolved = unresolved_names
        .iter()
        .map(|unresolved_name| SharedText::from(unresolved_name.as_str()))
        .collect();

    // join the route lines with the lines that the text patterns found
    source_file
        .routes
        .extend(route_lines.iter().map(|route_line| *route_line as usize));
    source_file.routes.sort_unstable();
    source_file.routes.dedup();
}

/// Adds a file's candidates in line order, each distinct candidate once. A candidate's line joins the map entry's
/// query or job lines by its subject.
pub fn add_candidates(
    file_reading: &mut FileReading,
    language_name: &str,
    found_candidates: &[FoundCandidate<'_>],
    text_pool: &mut TextPool,
) {
    let source_file = &mut file_reading.source_file;
    for found_candidate in found_candidates {
        let candidate_line = found_candidate.line as usize;
        match found_candidate.check_name.subject.as_str() {
            "databaseQueries" => source_file.queries.push(candidate_line),
            "capacityAndDeploys" => source_file.jobs.push(candidate_line),
            _ => {}
        }

        // name only the operation, never an argument's text
        let mut check_observation = format!("{language_name} {}", found_candidate.operation_text);
        cut_observation(&mut check_observation);
        file_reading.candidates.push(SourceCandidate {
            path: text_pool.to_shared_text(&source_file.path),
            line: candidate_line,
            check_name: text_pool.to_shared_text(&found_candidate.check_name.check_name),
            check_observation: Some(text_pool.to_shared_text(&check_observation)),
            subject: text_pool.to_shared_text(&found_candidate.check_name.subject),
            query_location: found_candidate
                .query_location
                .map(|(query_path, query_line)| QueryLocation {
                    query_path: text_pool.to_shared_text(query_path),
                    query_line: query_line as usize,
                }),
            has_request_data: found_candidate.has_request_data,
        });
    }

    // list each line and each distinct candidate once, in line order
    for candidate_lines in [&mut source_file.queries, &mut source_file.jobs] {
        candidate_lines.sort_unstable();
        candidate_lines.dedup();
    }
    remove_repeated_candidates(&mut file_reading.candidates);
}

/// Adds a file's package uses up to the limit of one map entry. Repeated uses share one record.
pub fn add_package_uses(
    file_reading: &mut FileReading,
    package_ecosystem: PackageEcosystem,
    name_table: &NameTable,
    package_uses: &[PackageUse<'_>],
) {
    if package_uses.is_empty() {
        return;
    }
    let file_path = SharedText::from(file_reading.source_file.path.as_str());

    // take the text that the name table already holds. the last part of a long name can be missing there
    let to_text = |name_text: &str| -> SharedText {
        let shared_text = name_table
            .find(name_text)
            .and_then(|name_id| name_table.shared_text(name_id));
        shared_text.unwrap_or_else(|| SharedText::from(name_text))
    };
    let package_call_sites = package_uses.iter().map(|package_use| PackageCallSite {
        ecosystem: package_ecosystem,
        package_name: to_text(&package_use.imported_name),
        subpath: None,
        file_path: file_path.clone(),
        symbol_name: to_text(package_use.bound_name),
        line: package_use.line as usize,
        api: to_text(package_use.api_name),
        simple_fetch: false,
        calls_on_line: package_use.calls_on_line,
        additional_lines: Vec::new(),
    });
    file_reading.call_sites.package_call_sites = package_call_sites.collect();
    file_reading.call_sites.limit_calls(&file_reading.source_file.path);
    file_reading.call_sites.group_repeated_calls();
}
