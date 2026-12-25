//! Join repeated rows to the requests they start, after resolving implicit calls.
use super::{FileReading, MAXIMUM_LINKS, SourceCandidate, page_candidate};
use crate::read_result::QueryLocation;
use std::collections::HashMap;

/// Follow a helper and one index module while retaining the request's actual location.
pub fn link_requests(readings: &mut [Box<FileReading>]) {
    if !readings.iter().any(|reading| reading.page_requests.is_some()) {
        return;
    }
    // Index selected paths once for the join.
    let by_path: HashMap<_, _> = readings
        .iter()
        .enumerate()
        .map(|(index, reading)| (reading.source_file.path.as_str(), index))
        .collect();
    let mut candidates_by_file = Vec::new();
    let mut startup_requests = HashMap::new();
    // Start with each list that renders a child.
    for (index, reading) in readings.iter().enumerate() {
        let Some(facts) = &reading.page_requests else {
            continue;
        };
        if facts.repeated.is_empty() {
            continue;
        }
        // Reuse the same paths and explanation for each rendering of one row in this file.
        let mut leads = Vec::new();
        let mut first_site = HashMap::new();
        for call in &reading.source_file.calls {
            // Consider only a call inside a repeated tag.
            if !facts
                .repeated
                .get(&*call.name)
                .is_some_and(|lines| lines.binary_search(&call.line).is_ok())
            {
                continue;
            }
            // Resolve only calls to selected files.
            let Some(&target) = by_path.get(&*call.path) else {
                continue;
            };
            // Read a direct component or its index module.
            let entry = &readings[target].source_file;
            let row_file_index = if entry.path.ends_with(".vue") || entry.path.ends_with(".svelte") {
                Some(target)
            } else {
                // Follow the export matching this tag.
                entry
                    .references
                    .iter()
                    .take(MAXIMUM_LINKS)
                    .filter_map(|path| by_path.get(&**path))
                    .find(|other| {
                        // Check the referenced component for startup work.
                        readings[**other]
                            .source_file
                            .symbols
                            .iter()
                            .any(|symbol| symbol.exported && symbol.name == call.name)
                    })
                    .copied()
            };
            // Leave unknown rows unclassified.
            let Some(row_file_index) = row_file_index else {
                continue;
            };
            let Some(row_facts) = &readings[row_file_index].page_requests else {
                continue;
            };
            // Cache misses as well as requests. A repeated row has the same startup code at every site.
            let request_site = *startup_requests.entry(row_file_index).or_insert_with(|| {
                row_facts
                    .startup_request_line
                    .map(|line| (row_file_index, line))
                    .or_else(|| {
                        // Follow one helper when the row makes no direct request.
                        readings[row_file_index]
                            .source_file
                            .calls
                            .iter()
                            .filter(|site| row_facts.startup_call_lines.binary_search(&site.line).is_ok())
                            .find_map(|site| {
                                // Resolve the helper in the selected module.
                                let helper_file_index = *by_path.get(&*site.path)?;
                                Some((
                                    helper_file_index,
                                    *readings[helper_file_index]
                                        .page_requests
                                        .as_ref()?
                                        .helpers
                                        .get(&*site.name)?,
                                ))
                            })
                    })
            });
            if let Some((request_file_index, line)) = request_site {
                let source = &readings[request_file_index].source_file;
                let request_key = (request_file_index, line, &call.name);
                // Reuse the evidence without losing the call line.
                if let Some(&first_candidate_index) = first_site.get(&request_key) {
                    let mut lead: SourceCandidate = SourceCandidate::clone(&leads[first_candidate_index]);
                    lead.line = call.line;
                    leads.push(lead);
                    continue;
                }
                // Build this row's evidence only once.
                first_site.insert(request_key, leads.len());
                let mut lead = page_candidate(
                    &reading.source_file.path,
                    call.line,
                    "loopQuery",
                    &format!("{} starts a request in {} at line {line}", call.name, source.path),
                );
                lead.query_location = Some(QueryLocation {
                    query_path: source.path.as_str().into(),
                    query_line: line,
                });
                leads.push(lead);
            }
        }
        if !leads.is_empty() {
            candidates_by_file.push((index, leads));
        }
    }
    // Attach the observation to the list that repeats the request.
    for (index, mut leads) in candidates_by_file {
        let candidates = &mut readings[index].candidates;
        if candidates.is_empty() {
            *candidates = leads;
        } else {
            candidates.append(&mut leads);
            // Preserve the order of the combined local and linked checks.
            candidates.sort_by_key(|lead| lead.line);
        }
    }
    for reading in readings {
        reading.page_requests = None;
    }
}
