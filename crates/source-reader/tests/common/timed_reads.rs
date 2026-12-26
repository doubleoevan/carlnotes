//! Reads files that someone crafted to use up the time of a read, and checks the time.

use std::time::{Duration, Instant};

use source_reader::read_result::ReadResult;

use crate::support::read_files;

/// Limits the time of one read. The tests run without optimization, and CI can take nine times the time of a laptop. A
/// file that uses up a read takes far longer.
const TIME_LIMIT: Duration = Duration::from_secs(30);

/// Reads files for one inspection kind. The read has to end in time and to read every file.
pub fn read_in_time(inspection_kind: &str, source_files: &[(&str, &str)]) -> ReadResult {
    let read_result = read_part_in_time(inspection_kind, source_files);
    assert!(read_result.unread_paths.is_empty());
    read_result
}

/// Reads files for one inspection kind. The read has to end in time and can leave a file unread.
pub fn read_part_in_time(inspection_kind: &str, source_files: &[(&str, &str)]) -> ReadResult {
    let started_at = Instant::now();
    let read_result = read_files(inspection_kind, source_files);
    let read_time = started_at.elapsed();
    assert!(read_time < TIME_LIMIT, "{read_time:?}");
    read_result
}

/// Writes one text many times, each time with its index.
pub fn repeat_text(repeat_count: usize, to_text: impl Fn(usize) -> String) -> String {
    (0..repeat_count).map(to_text).collect()
}
