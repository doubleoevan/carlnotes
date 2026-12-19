//! Writes a request for the built binary, runs the binary and reads its result.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use serde_json::{Value, json};
use source_reader::rules::RULES_VERSION;

/// Holds the memory that a test's read can use.
const MEMORY_LIMIT_BYTES: u64 = 805_306_368;

/// Writes a snapshot stream to a file of its own.
pub fn write_stream(stream_name: &str, stream_bytes: &[u8]) -> PathBuf {
    let stream_path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("{stream_name}.stream"));
    fs::write(&stream_path, stream_bytes).unwrap();
    stream_path
}

/// Returns a quality request for a stream.
pub fn to_request(stream_path: &Path, paths: &[&str]) -> Value {
    json!({
        "version": 1,
        "rulesVersion": RULES_VERSION,
        "inspectionKind": "quality",
        "snapshotPath": stream_path,
        "paths": paths,
        "limits": { "timeMs": 60_000, "memoryBytes": MEMORY_LIMIT_BYTES, "threads": 2 },
    })
}

/// Runs the binary on a request whose stream is in a file.
pub fn run_reader(request: &Value) -> Output {
    run_reader_on(request.to_string().as_bytes())
}

/// Runs the binary on the bytes of its standard input.
pub fn run_reader_on(standard_input: &[u8]) -> Output {
    let mut reader_process = Command::new(env!("CARGO_BIN_EXE_source-reader"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    // write the whole input. the input ends when its writer is dropped
    reader_process.stdin.take().unwrap().write_all(standard_input).unwrap();
    reader_process.wait_with_output().unwrap()
}

/// Reads a finished read's result.
pub fn to_read_result_json(output: &Output) -> Value {
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
}
