//! Runs one read. The request is the first line of standard input and names the snapshot stream.
//! The result goes to standard output.

use std::error::Error;
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::os::fd::AsFd;
use std::panic;
use std::process;

use source_reader::parser_allocator::use_parser_allocator;
use source_reader::read_limits::{INVALID_REQUEST_EXIT_CODE, read_peak_resident_bytes, start_watchdog};
use source_reader::read_request::ReadRequest;
use source_reader::rules::RULES_VERSION;
use source_reader::snapshot_reader::read_snapshot;
use source_reader::snapshot_stream::open_blocking_input;

/// Sets how much of the stream each read asks for.
const STREAM_BUFFER_BYTES: usize = 256 * 1024;

/// Names the rest of standard input as the snapshot's path.
const STANDARD_INPUT_PATH: &str = "-";

fn main() -> Result<(), Box<dyn Error>> {
    // SAFETY: this is the first line of the program, so no other thread runs and the parser holds nothing yet
    unsafe { use_parser_allocator() };

    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("source-reader {} rules {RULES_VERSION}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }

    // keep panic messages out of every log. a panic can quote the repository's text
    panic::set_hook(Box::new(|_| {}));

    // read the line that holds the request. a stream on standard input starts right after that line
    let standard_input = open_blocking_input(io::stdin().as_fd())
        .map_err(|error| format!("standard input cannot be opened: {error}"))?;
    let mut standard_input = BufReader::with_capacity(STREAM_BUFFER_BYTES, standard_input);
    let mut request_json = String::new();
    standard_input
        .read_line(&mut request_json)
        .map_err(|error| format!("the request is not readable: {error}"))?;

    // refuse an invalid request with its reason on one line
    let read_request = match ReadRequest::parse(&request_json) {
        Ok(read_request) => read_request,
        Err(error) => {
            eprintln!("{}", serde_json::json!({ "error": error.to_string() }));
            process::exit(INVALID_REQUEST_EXIT_CODE);
        }
    };
    drop(request_json);
    start_watchdog(read_request.limits).map_err(|error| format!("the limits cannot be watched: {error}"))?;

    // open the stream on standard input or in the file that the request names
    let snapshot_stream: Box<dyn Read> = if read_request.snapshot_path == STANDARD_INPUT_PATH {
        Box::new(standard_input)
    } else {
        let snapshot_file = File::open(&read_request.snapshot_path)
            .map_err(|error| format!("the snapshot stream cannot be opened: {error}"))?;
        Box::new(BufReader::with_capacity(STREAM_BUFFER_BYTES, snapshot_file))
    };

    // read the snapshot and then the peak memory. the peak covers the whole read
    let mut read_result = read_snapshot(&read_request, snapshot_stream).map_err(|error| error.to_string())?;
    read_result.peak_resident_bytes = read_peak_resident_bytes();

    // write the result on standard output
    let mut standard_output = BufWriter::new(io::stdout().lock());
    serde_json::to_writer(&mut standard_output, &read_result)
        .map_err(|error| format!("the result cannot be written: {error}"))?;
    standard_output
        .flush()
        .map_err(|error| format!("the result cannot be written: {error}").into())
}
