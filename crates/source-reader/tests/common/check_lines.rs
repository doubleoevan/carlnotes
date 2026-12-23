//! Writes a candidate on one line for the tests of the Go rules and of the Rust rules.

use source_reader::read_result::SourceCandidate;

/// Writes a candidate as `check:line` and what the check saw. A check with no observation ends at its line.
pub fn to_check_line(candidate: &SourceCandidate) -> String {
    let observation = candidate.check_observation.as_deref().unwrap_or_default();
    let check_line = format!("{}:{} {observation}", candidate.check_name, candidate.line);
    check_line.trim_end().to_owned()
}
