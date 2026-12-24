//! Holds the lines that the rules matched.

use std::collections::HashSet;
use std::ops::Not;

use serde::Serialize;

use crate::shared_text::{SharedText, TextPool};

/// Holds a line that a rule matched.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceCandidate {
    /// Holds the repository path.
    pub path: SharedText,
    /// Holds the matched line.
    pub line: usize,
    /// Names the check.
    pub check_name: SharedText,
    /// Says what the check saw.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check_observation: Option<SharedText>,
    /// Names the subject that the check belongs to.
    pub subject: SharedText,
    /// Holds the location of the query in the method that a call in a loop reaches.
    #[serde(flatten)]
    pub query_location: Option<QueryLocation>,
    /// Says whether the value that a Security check found holds request data.
    #[serde(skip_serializing_if = "Not::not")]
    pub has_request_data: bool,
}

/// Holds the location of a query behind a call.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryLocation {
    /// Holds the repository path.
    pub query_path: SharedText,
    /// Holds the line.
    pub query_line: usize,
}

impl SourceCandidate {
    /// Shares the candidate's texts. The candidates of a file repeat its path, and those of a check repeat its names.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        let candidate_texts = [&mut self.path, &mut self.check_name, &mut self.subject];
        for candidate_text in candidate_texts.into_iter().chain(&mut self.check_observation) {
            text_pool.share(candidate_text);
        }
    }
}

/// Puts a file's candidates in line order and removes each repeat. Candidates of one line keep their reading order.
pub fn remove_repeated_candidates(source_candidates: &mut Vec<SourceCandidate>) {
    // find the first of each candidate. a repeat can follow another candidate of its line
    source_candidates.sort_by_key(|source_candidate| source_candidate.line);
    let mut seen_candidates = HashSet::new();
    let first_marks: Vec<bool> = source_candidates
        .iter()
        .map(|source_candidate| seen_candidates.insert(source_candidate))
        .collect();

    // keep the first of each candidate
    let mut first_marks = first_marks.into_iter();
    source_candidates.retain(|_| first_marks.next() == Some(true));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_a_repeat_behind_another_candidate_of_its_line() {
        // name a check at a line
        let to_candidate = |(candidate_line, check_name): (usize, &str)| SourceCandidate {
            path: "src/orders.py".into(),
            line: candidate_line,
            check_name: check_name.into(),
            check_observation: None,
            subject: "injection".into(),
            query_location: None,
            has_request_data: false,
        };

        // repeat the first check of line 2 behind another check
        let found_checks = [(4, "modelCall"), (2, "rawQuery"), (2, "requestUrl"), (2, "rawQuery")];
        let mut source_candidates = found_checks.map(to_candidate).to_vec();
        remove_repeated_candidates(&mut source_candidates);
        let listed_checks = [(2, "rawQuery"), (2, "requestUrl"), (4, "modelCall")];
        assert_eq!(source_candidates, listed_checks.map(to_candidate));
    }
}
