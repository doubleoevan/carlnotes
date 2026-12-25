//! Adds the Performance candidates of the annotations that register a worker.

use crate::typed_languages::check_candidates::{FoundCandidate, to_own_name};
use crate::typed_languages::file_links::has_listed_type;
use crate::typed_languages::performance_checks::PerformanceReader;

impl PerformanceReader<'_, '_, '_> {
    /// Adds a candidate for each annotation that registers a worker. The observation names the annotation and the
    /// queue, the topic or the schedule that its first literal holds.
    pub(super) fn add_worker_annotations(&mut self) {
        // read each annotation of the file's types and functions
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let name_table = &self.file_typing.link_index().name_table;
        let type_annotations = file_facts.types.iter().flat_map(|type_fact| &type_fact.annotations);
        let function_annotations = file_facts
            .functions
            .iter()
            .flat_map(|function_fact| &function_fact.annotations);
        for annotation_fact in type_annotations.chain(function_annotations) {
            // skip an annotation that registers no worker
            let is_worker = has_listed_type(self.file_typing, annotation_fact, |type_name| {
                performance_lists.worker_annotation_types.contains(&type_name)
            });
            if !is_worker {
                continue;
            }

            // keep the literal only if it is plain text
            let annotation_name = to_own_name(name_table.text(annotation_fact.name));
            let literal_text = name_table.text(annotation_fact.literal_id);
            let operation_text = if is_plain_text(literal_text) {
                format!("@{annotation_name} {literal_text}")
            } else {
                format!("@{annotation_name}")
            };

            // name the annotation in the candidate
            let worker_queue = &performance_lists.worker_queue;
            let found_candidate = FoundCandidate::new(annotation_fact.line, worker_queue, operation_text);
            self.found_candidates.push(found_candidate);
        }
    }
}

/// Says whether a literal holds only printable characters and no quote or escape.
fn is_plain_text(literal_text: &str) -> bool {
    !literal_text.is_empty()
        && literal_text.chars().all(|character| {
            (character.is_ascii_graphic() || character == ' ') && !matches!(character, '"' | '\\' | '`')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_a_plain_literal() {
        // keep a name, a schedule and a placeholder
        assert!(is_plain_text("orders.created"));
        assert!(is_plain_text("0 0 2 * * *"));
        assert!(is_plain_text("${app.topics.orders}"));

        // refuse an empty literal, a quote and a line break
        assert!(!is_plain_text(""));
        assert!(!is_plain_text("say \"hi\""));
        assert!(!is_plain_text("line\nbreak"));
    }
}
