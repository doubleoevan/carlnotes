//! Writes what the link of a file found into the file's reading.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashSet};

use crate::file_reading::{FileReading, LinkGroup};
use crate::linked_checks::{FoundCandidate, cut_observation};
use crate::name_table::NameTable;
use crate::packed_readings::PackedReading;
use crate::packed_rows::RowList;
use crate::read_result::{
    PackageCallSite, PackageEcosystem, QueryLocation, SourceCandidate, SourceFile, UnreadPath, UnreadReason,
    remove_repeated_candidates,
};
use crate::shared_text::{SharedText, TextPool};

/// Stands between an operation and the function that passes its rows.
const SENDER_NOTE: &str = ", with rows from ";

/// Holds one use of a class or a function from a package outside the selection.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackageUse<'link> {
    /// Names the class or the function in full, as an import writes it. A use of C# or Ruby names the packages that ship
    /// the type or the method, with a space between two of them.
    pub imported_name: Cow<'link, str>,
    /// Holds the name that the file's code writes for the class or the function.
    pub bound_name: &'link str,
    /// Names the member that the use calls or reads, or the class that the use constructs.
    pub api_name: Cow<'link, str>,
    /// Holds the line of the called or read name.
    pub line: u32,
    /// Counts the calls and constructions with their name on the line.
    pub calls_on_line: usize,
}

/// Lists the index and the request path of each reading that a link connects, in path order. A reading that the request
/// does not name is not linked and loses its facts.
pub fn list_linked_readings<'read>(
    request_paths: &'read [String],
    packed_readings: &mut [PackedReading],
    link_group: LinkGroup,
) -> Vec<(usize, &'read str)> {
    let is_linked = |packed_reading: &PackedReading| {
        let link_facts = packed_reading.link_facts.as_ref();
        link_facts.is_some_and(|link_facts| link_facts.link_group == link_group)
    };

    // sort the request's paths only if the link has a file
    if !packed_readings.iter().any(is_linked) {
        return Vec::new();
    }
    let mut sorted_paths: Vec<&str> = request_paths.iter().map(String::as_str).collect();
    sorted_paths.sort_unstable();

    // find each reading's path among the request's paths. the index keeps the request's copy of the path
    let mut linked_readings = Vec::new();
    for (reading_index, packed_reading) in packed_readings.iter_mut().enumerate() {
        if !is_linked(packed_reading) {
            continue;
        }
        let request_index = sorted_paths.binary_search(&packed_reading.file_path());

        // drop the facts of a file that the request does not name
        match request_index
            .ok()
            .and_then(|request_index| sorted_paths.get(request_index))
        {
            Some(request_path) => linked_readings.push((reading_index, *request_path)),
            None => packed_reading.link_facts = None,
        }
    }
    linked_readings
}

/// Removes the readings whose link failed and returns their paths as files that could not be parsed.
pub fn remove_failed_readings(packed_readings: &mut Vec<PackedReading>, failed_indexes: Vec<usize>) -> Vec<UnreadPath> {
    let failed_indexes: HashSet<usize> = failed_indexes.into_iter().collect();
    let mut reading_indexes = 0..;
    let failed_readings = packed_readings.extract_if(.., |_| {
        let reading_index = reading_indexes.next();
        reading_index.is_some_and(|reading_index| failed_indexes.contains(&reading_index))
    });

    // name each one by its path
    failed_readings
        .map(|failed_reading| UnreadPath {
            path: failed_reading.file_path().to_owned(),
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
/// query or job lines by its subject. If several functions pass rows to one operation, the candidate names the first.
pub fn add_candidates(
    file_reading: &mut FileReading,
    language_name: &str,
    found_candidates: &[FoundCandidate<'_>],
    text_pool: &mut TextPool,
) {
    let source_file = &mut file_reading.source_file;
    let known_candidate_count = file_reading.candidates.len();

    // make room for these candidates alone. a list that grows keeps room for candidates that never come
    file_reading.candidates.reserve_exact(found_candidates.len());
    for found_candidate in found_candidates {
        let candidate_line = found_candidate.line as usize;
        let mut check_observation = format!("{language_name} {}", found_candidate.operation_text);

        // name the function that passes the rows, and never the text of an argument. an operation with a candidate gets
        // no second one
        if let Some(sender_name) = &found_candidate.sender_name {
            let known_candidates = &file_reading.candidates[..known_candidate_count];
            if has_operation_candidate(known_candidates, found_candidate, &check_observation) {
                continue;
            }
            check_observation.push_str(SENDER_NOTE);
            check_observation.push_str(sender_name);
        }

        // add the line to the ones that the map lists
        match found_candidate.check_name.subject.as_str() {
            "databaseQueries" => source_file.queries.push(candidate_line),
            "capacityAndDeploys" => source_file.jobs.push(candidate_line),
            _ => {}
        }

        // cut a long observation, and add the candidate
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

/// Says whether a file has a candidate of the same check for an operation, no matter which function passes its rows. The
/// known candidates are in line order.
fn has_operation_candidate(
    known_candidates: &[SourceCandidate],
    found_candidate: &FoundCandidate<'_>,
    operation_observation: &str,
) -> bool {
    let candidate_line = found_candidate.line as usize;
    let first_index = known_candidates.partition_point(|known_candidate| known_candidate.line < candidate_line);
    let mut line_candidates = known_candidates[first_index..]
        .iter()
        .take_while(|known_candidate| known_candidate.line == candidate_line);

    // compare the text before the function's name
    line_candidates.any(|known_candidate| {
        let known_observation = known_candidate.check_observation.as_deref().unwrap_or_default();
        let sender_note = known_observation.strip_prefix(operation_observation);
        *known_candidate.check_name == *found_candidate.check_name.check_name
            && sender_note.is_some_and(|sender_note| sender_note.is_empty() || sender_note.starts_with(SENDER_NOTE))
    })
}

/// Adds a file's package uses up to the limit of one map entry. Repeated uses share one record.
pub fn add_package_uses(
    file_reading: &mut FileReading,
    package_ecosystem: PackageEcosystem,
    name_table: &NameTable,
    text_pool: &mut TextPool,
    package_uses: &[PackageUse<'_>],
) {
    if package_uses.is_empty() {
        return;
    }
    let file_path = text_pool.to_shared_text(&file_reading.source_file.path);

    // take the text that the name table already holds, and share any other text
    let mut to_text = |name_text: &str| -> SharedText {
        let shared_text = name_table
            .find(name_text)
            .and_then(|name_id| name_table.shared_text(name_id));
        shared_text.unwrap_or_else(|| text_pool.to_shared_text(name_text))
    };
    let package_call_sites = package_uses.iter().map(|package_use| PackageCallSite {
        ecosystem: package_ecosystem,
        package_name: to_text(&package_use.imported_name),
        subpath: None,
        file_path: file_path.clone(),
        symbol_name: to_text(package_use.bound_name),
        line: package_use.line as usize,
        api: to_text(&package_use.api_name),
        simple_fetch: false,
        calls_on_line: package_use.calls_on_line,
        additional_lines: Vec::new(),
    });
    let call_sites = &mut file_reading.call_sites;
    call_sites.package_call_sites.unpacked_rows = package_call_sites.collect();
    call_sites.limit_calls(&file_reading.source_file.path);
    call_sites.group_repeated_calls();

    // pack the finished list, because only the writer of the result reads it
    call_sites.package_call_sites = RowList::pack(&call_sites.package_call_sites.unpacked_rows);
}
