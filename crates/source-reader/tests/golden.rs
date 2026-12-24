//! Compares the built binary with the golden files.
//! A TypeScript fixture's golden file holds what the TypeScript reader before the source reader found.
//! The golden file of a fixture in another language holds the binary's reviewed output.
//! A fixture is the `tests/fixtures` folder of its name, or else the eval repository of its name.

mod common;

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use common::{run_reader, to_read_result_json, to_request, write_stream};
use serde_json::{Value, json};
use source_reader::import_resolver::is_resolver_manifest;
use source_reader::snapshot_stream::to_snapshot_frame;

/// Names the inspection kinds that a golden file has a section for.
const INSPECTION_KINDS: [&str; 4] = ["performance", "quality", "security", "upgrades"];

/// Returns a path from the repository's root.
fn to_repository_path(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path)
}

/// Reads the paths of one kind's files from its golden lines.
fn list_paths<'golden>(golden_lines: &'golden BTreeSet<String>, inspection_kind: &str) -> Vec<&'golden str> {
    let line_start = format!("{inspection_kind} file ");

    // take the first word after the line start as the path
    golden_lines
        .iter()
        .filter_map(|line| line.strip_prefix(&line_start))
        .filter_map(|line| line.split(' ').next())
        .collect()
}

/// Returns the folder of a fixture's files. That folder is the crate's own if the crate holds a folder of that name.
fn to_tree_folder(fixture_name: &str) -> PathBuf {
    let crate_fixture_folder = to_repository_path("crates/source-reader/tests/fixtures").join(fixture_name);
    if crate_fixture_folder.is_dir() {
        return crate_fixture_folder;
    }

    // return the eval repository's tree for every other fixture
    to_repository_path("evals/inspection-findings/repositories")
        .join(fixture_name)
        .join("tree")
}

/// Runs the binary on a fixture's files for one kind.
fn read_fixture(fixture_name: &str, inspection_kind: &str, paths: &[&str]) -> Value {
    let tree_folder = to_tree_folder(fixture_name);

    // write the stream with the manifests first. every import resolves against the manifests
    let mut stream_paths = paths.to_vec();
    stream_paths.sort_by_key(|path| !is_resolver_manifest(path));
    let mut stream_bytes = Vec::new();
    for path in &stream_paths {
        stream_bytes.extend(to_snapshot_frame(
            path,
            &fs::read_to_string(tree_folder.join(path)).unwrap(),
        ));
    }

    // run the kind's request on the stream. every fixture reads without an error
    let stream_path = write_stream(&format!("{fixture_name}-{inspection_kind}"), &stream_bytes);
    let mut request = to_request(&stream_path, paths);
    request["inspectionKind"] = json!(inspection_kind);
    to_read_result_json(&run_reader(&request))
}

/// Lists the values of an array field.
fn list_array_field<'value>(value: &'value Value, field_name: &str) -> impl Iterator<Item = &'value Value> {
    value[field_name].as_array().into_iter().flatten()
}

/// Writes the named fields of a value with a separator after each.
fn to_line(value: &Value, fields: &[(&str, &str)]) -> String {
    let mut line = String::new();

    // write each field and write a text without its quotes
    for (field_name, separator) in fields {
        let field_value = &value[*field_name];
        line.push_str(
            &field_value
                .as_str()
                .map_or_else(|| field_value.to_string(), str::to_owned),
        );
        line.push_str(separator);
    }
    line.trim_end().to_owned()
}

/// Writes a result in the lines of a golden file.
fn to_lines(read_result: &Value, inspection_kind: &str) -> BTreeSet<String> {
    let mut lines = BTreeSet::new();
    for file in list_array_field(read_result, "files") {
        let path = file["path"].as_str().unwrap();
        let file_line = to_line(file, &[("path", " "), ("hash", " "), ("lines", "")]);
        lines.insert(format!("{inspection_kind} file {file_line}"));
        for reference in list_array_field(file, "references") {
            lines.insert(format!(
                "{inspection_kind} reference {path} {}",
                reference.as_str().unwrap()
            ));
        }
    }

    // write each candidate. some checks have no observation
    for candidate in list_array_field(read_result, "candidates") {
        let mut fields = vec![("path", ":"), ("line", " "), ("checkName", " ")];
        if !candidate["checkObservation"].is_null() {
            fields.push(("checkObservation", ""));
        }
        lines.insert(format!("{inspection_kind} candidate {}", to_line(candidate, &fields)));
    }

    // write each call with the package that the call belongs to
    for call_site in list_array_field(read_result, "packageCallSites") {
        let fields = &[
            ("packageName", " "),
            ("filePath", ":"),
            ("line", " "),
            ("symbolName", " "),
            ("api", ""),
        ];
        let call_line = to_line(call_site, fields);
        lines.insert(format!("{inspection_kind} call {call_line}"));
        // Expand every repeated location and compare it with the unchanged golden rows.
        if let Some(positions) = call_site["additionalLines"].as_array() {
            for position in positions {
                // Preserve the original API fields on each additional line.
                let mut site = call_site.clone();
                site["line"] = position[1].clone();
                lines.insert(format!("{inspection_kind} call {}", to_line(&site, fields)));
            }
        }
    }
    lines
}

#[test]
fn reads_every_fixture_as_its_golden_file_says() {
    let mut fixture_count = 0;
    for entry in fs::read_dir(to_repository_path("crates/source-reader/tests/golden")).unwrap() {
        let golden_path = entry.unwrap().path();
        let fixture_name = golden_path.file_stem().unwrap().to_str().unwrap();
        let golden_text = fs::read_to_string(&golden_path).unwrap();
        let golden_lines: BTreeSet<String> = golden_text.lines().map(str::to_owned).collect();

        // read each kind's files in a read of its own. skip a kind that the golden file has no file for
        let mut read_lines = BTreeSet::new();
        for inspection_kind in INSPECTION_KINDS {
            let paths = list_paths(&golden_lines, inspection_kind);
            if paths.is_empty() {
                continue;
            }
            read_lines.extend(to_lines(
                &read_fixture(fixture_name, inspection_kind, &paths),
                inspection_kind,
            ));
        }

        // name each line that only one side has
        let differences: Vec<&String> = read_lines.symmetric_difference(&golden_lines).collect();
        assert!(differences.is_empty(), "{fixture_name}: {differences:#?}");
        fixture_count += 1;
    }
    assert!(fixture_count >= 9);
}
