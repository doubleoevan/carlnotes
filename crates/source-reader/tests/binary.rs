//! Runs the built binary and checks its limits, its exit codes and files that try to break it.

mod common;

use std::path::Path;
use std::process::Command;

use common::{run_reader, run_reader_on, to_read_result_json, to_request, write_stream};
use serde_json::{Value, json};
use source_reader::rules::RULES_VERSION;
use source_reader::snapshot_stream::to_snapshot_frame;

#[test]
fn prints_its_versions() {
    let output = Command::new(env!("CARGO_BIN_EXE_source-reader"))
        .arg("--version")
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8(output.stdout).unwrap(),
        format!("source-reader 0.1.0 rules {RULES_VERSION}\n")
    );
}

#[test]
fn refuses_an_invalid_request_and_names_both_rules_versions() {
    let stream_path = write_stream("refused", &[]);
    let mut request = to_request(&stream_path, &[]);
    request["rulesVersion"] = json!(9);
    let output = run_reader(&request);
    assert_eq!(output.status.code(), Some(2));
    let error: Value = serde_json::from_slice(&output.stderr).unwrap();
    assert_eq!(
        error["error"],
        format!("requested rules version 9 does not match the reader's rules version {RULES_VERSION}")
    );
    assert_eq!(run_reader(&json!({ "version": 1 })).status.code(), Some(2));
}

#[test]
fn reads_a_stream_that_follows_the_request() {
    let request = to_request(Path::new("-"), &["index.ts"]);

    // write the frames right after the request's line
    let mut standard_input = format!("{request}\n").into_bytes();
    standard_input.extend(to_snapshot_frame("index.ts", "export function load() {}"));
    let read_result = to_read_result_json(&run_reader_on(&standard_input));
    assert_eq!(read_result["files"][0]["symbols"][0]["name"], "load");
}

#[test]
fn ends_at_its_time_and_memory_limits() {
    let source_text = "export function load(path) { return [path, path.length] }\n".repeat(20_000);
    let stream_path = write_stream("limits", &to_snapshot_frame("index.ts", &source_text));

    // check the time limit. no file of this size is read in a millisecond
    let mut request = to_request(&stream_path, &["index.ts"]);
    request["limits"]["timeMs"] = json!(1);
    assert_eq!(run_reader(&request).status.code(), Some(3));

    // check the memory limit. no process fits in a byte
    request["limits"] = json!({ "timeMs": 60_000, "memoryBytes": 1, "threads": 1 });
    assert_eq!(run_reader(&request).status.code(), Some(4));
}

#[test]
fn reports_the_file_a_truncated_stream_ends_in() {
    let stream_bytes = [
        to_snapshot_frame("first.ts", "export const limit = 5"),
        to_snapshot_frame("last.ts", "cut here"),
    ]
    .concat();
    let stream_path = write_stream("truncated", &stream_bytes[..stream_bytes.len() - 3]);
    let read_result = to_read_result_json(&run_reader(&to_request(&stream_path, &["first.ts", "last.ts"])));
    assert_eq!(read_result["files"][0]["path"], "first.ts");
    assert_eq!(
        read_result["unreadPaths"],
        json!([{ "path": "last.ts", "reason": "truncatedStream" }])
    );
    assert!(read_result["peakResidentBytes"].as_u64().unwrap() > 0);
}

#[test]
fn ends_every_hostile_file_read_or_named_unread() {
    let hostile_files = [
        ("brackets.ts", format!("{}{}", "[".repeat(100_000), "]".repeat(100_000))),
        (
            "calls.ts",
            format!("{}path{}", "run(".repeat(100_000), ")".repeat(100_000)),
        ),
        ("line.js", "const value = 1;".repeat(65_536)),
        ("quotes.py", "\"'/*<!--".repeat(100_000)),
        ("nul.ts", "const value = 1;\0\0\0export function run() {}".to_owned()),
        ("picture.ts", "\u{89}PNG\r\n\u{1a}\n\0\0\0\rIHDR".repeat(2_000)),
        ("package.json", "[".repeat(100_000)),
    ];
    let mut stream_bytes = Vec::new();
    for (path, source_text) in &hostile_files {
        stream_bytes.extend(to_snapshot_frame(path, source_text));
    }

    // add a file whose bytes are no text at all and a file after it
    let mut invalid_frame = to_snapshot_frame("binary.ts", "....");
    let content_start = invalid_frame.len() - 4;
    invalid_frame[content_start..].copy_from_slice(&[0xff, 0xfe, 0x00, 0xd8]);
    stream_bytes.extend(invalid_frame);
    stream_bytes.extend(to_snapshot_frame("after.ts", "export function after() {}"));
    let stream_path = write_stream("hostile", &stream_bytes);

    for inspection_kind in ["performance", "quality", "security", "upgrades"] {
        let mut request = to_request(&stream_path, &["after.ts"]);
        request["inspectionKind"] = json!(inspection_kind);
        let read_result = to_read_result_json(&run_reader(&request));
        let read_count = read_result["files"].as_array().unwrap().len();
        let unread_paths = read_result["unreadPaths"].as_array().unwrap();
        assert_eq!(
            read_count + unread_paths.len(),
            hostile_files.len() + 2,
            "{inspection_kind}"
        );
        assert!(unread_paths.contains(&json!({ "path": "binary.ts", "reason": "invalidText" })));
        assert_eq!(read_result["files"][0]["symbols"][0]["name"], "after");
    }
}
