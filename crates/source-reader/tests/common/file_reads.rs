//! Reads files through the library the way the binary reads a snapshot, for the suites of the languages whose files the
//! reader links to each other.

use std::mem;

use serde_json::json;
use source_reader::file_reading::FileReading;
use source_reader::import_resolver::is_resolver_manifest;
use source_reader::packed_readings::PackedReadings;
use source_reader::read_request::ReadRequest;
use source_reader::read_result::{ReadResult, SourceCall};
use source_reader::rules::RULES_VERSION;
use source_reader::shared_text::SharedText;
use source_reader::snapshot_reader::read_snapshot;
use source_reader::snapshot_stream::to_snapshot_frame;

/// Reads the files of one inspection kind's request. The request selects `selected_paths`, which can name files
/// that the read does not hold. The files of `declaration_paths` belong to another part of a split read.
pub fn read_part(
    inspection_kind: &str,
    source_files: &[(&str, &str)],
    selected_paths: &[&str],
    declaration_paths: &[&str],
) -> ReadResult {
    read_on_threads(2, inspection_kind, source_files, selected_paths, declaration_paths)
}

/// Reads the files of a request on a number of threads.
pub fn read_on_threads(
    thread_count: usize,
    inspection_kind: &str,
    source_files: &[(&str, &str)],
    selected_paths: &[&str],
    declaration_paths: &[&str],
) -> ReadResult {
    let read_request = json!({
        "version": 1,
        "rulesVersion": RULES_VERSION,
        "inspectionKind": inspection_kind,
        "snapshotPath": "-",
        "paths": selected_paths,
        "declarationPaths": declaration_paths,
        "limits": { "timeMs": 60_000, "memoryBytes": 805_306_368_u64, "threads": thread_count },
    });
    let read_request = ReadRequest::parse(&read_request.to_string()).unwrap();

    // write the stream with the manifests first. every import resolves against the manifests
    let mut stream_files = source_files.to_vec();
    stream_files.sort_by_key(|(path, _)| !is_resolver_manifest(path));
    let stream_bytes: Vec<u8> = stream_files
        .iter()
        .flat_map(|(path, source_text)| to_snapshot_frame(path, source_text))
        .collect();
    let mut read_result = read_snapshot(&read_request, stream_bytes.as_slice()).unwrap();

    // unpack the readings, so that a test finds every file in one list
    let PackedReadings {
        reading_list: readings,
        shared_texts,
    } = mem::take(&mut read_result.packed_readings);
    let unpacked_readings = readings
        .iter()
        .map(|packed_reading| Box::new(packed_reading.unpack(&shared_texts.lock_names())));
    read_result.file_readings.extend(unpacked_readings);

    // put them between the readings that no link packed
    read_result
        .file_readings
        .sort_by(|first_reading, second_reading| first_reading.source_file.path.cmp(&second_reading.source_file.path));
    read_result
}

/// Reads the files of a request that lists no file of another part.
pub fn read_selected(inspection_kind: &str, source_files: &[(&str, &str)], selected_paths: &[&str]) -> ReadResult {
    read_part(inspection_kind, source_files, selected_paths, &[])
}

/// Reads files that are the whole selection.
pub fn read_files(inspection_kind: &str, source_files: &[(&str, &str)]) -> ReadResult {
    let selected_paths: Vec<&str> = source_files.iter().map(|(path, _)| *path).collect();
    read_selected(inspection_kind, source_files, &selected_paths)
}

/// Returns the reading of a path.
pub fn find_reading<'result>(read_result: &'result ReadResult, path: &str) -> &'result FileReading {
    let file_reading = read_result
        .file_readings
        .iter()
        .find(|file_reading| file_reading.source_file.path == path);
    file_reading.unwrap_or_else(|| panic!("no reading of {path}"))
}

/// Lists shared texts as plain texts.
fn list_texts(shared_texts: &[SharedText]) -> Vec<&str> {
    shared_texts.iter().map(|shared_text| &**shared_text).collect()
}

/// Lists the paths that a file references.
pub fn list_references<'result>(read_result: &'result ReadResult, path: &str) -> Vec<&'result str> {
    list_texts(&find_reading(read_result, path).source_file.references)
}

/// Lists the imports that a file could not resolve.
pub fn list_unresolved<'result>(read_result: &'result ReadResult, path: &str) -> Vec<&'result str> {
    list_texts(&find_reading(read_result, path).source_file.unresolved)
}

/// Lists a file's calls, each as its name, the path that the map records it under and its line.
pub fn list_calls(read_result: &ReadResult, path: &str) -> Vec<String> {
    let source_file = &find_reading(read_result, path).source_file;
    let to_call_text =
        |source_call: &SourceCall| format!("{} {}:{}", source_call.name, source_call.path, source_call.line);
    source_file.calls.iter().map(to_call_text).collect()
}

/// Lists a file's candidates, each as its check, its line and what the check saw.
pub fn list_checks(read_result: &ReadResult, path: &str) -> Vec<String> {
    let source_candidates = &find_reading(read_result, path).candidates;
    source_candidates
        .iter()
        .map(|source_candidate| {
            // leave no space after the line of a candidate with no observation
            let check_observation = source_candidate.check_observation.as_deref().unwrap_or_default();
            format!(
                "{}:{} {check_observation}",
                source_candidate.check_name, source_candidate.line
            )
            .trim_end()
            .to_owned()
        })
        .collect()
}

/// Lists a file's package uses, each as its imported name, its bound name, its api, its line and the calls on
/// that line.
pub fn list_package_uses(read_result: &ReadResult, path: &str) -> Vec<String> {
    let call_sites = &find_reading(read_result, path).call_sites.package_call_sites;
    call_sites
        .iter()
        .map(|call_site| {
            format!(
                "{} {}.{}:{} x{}",
                call_site.package_name, call_site.symbol_name, call_site.api, call_site.line, call_site.calls_on_line
            )
        })
        .collect()
}
