//! Adds the Performance candidates of the annotations that register a worker.

use crate::jvm_syntax::check_candidates::{FoundCandidate, to_own_name};
use crate::jvm_syntax::file_links::has_listed_type;
use crate::jvm_syntax::performance_checks::PerformanceReader;

impl PerformanceReader<'_, '_, '_> {
    /// Adds a candidate for each annotation that registers a worker. The observation names the annotation and the
    /// queue, the topic or the schedule that its first literal holds.
    pub(super) fn add_worker_annotations(&mut self) {
        // read each annotation of the file's types and functions
        let (file_facts, performance_lists) = (self.file_typing.file_facts(), self.performance_lists);
        let name_table = &self.file_typing.link_index().name_table;
        let type_annotations = file_facts.types.iter().flat_map(|jvm_type| &jvm_type.annotations);
        let function_annotations = file_facts
            .functions
            .iter()
            .flat_map(|jvm_function| &jvm_function.annotations);
        for jvm_annotation in type_annotations.chain(function_annotations) {
            // skip an annotation that registers no worker
            let is_worker = has_listed_type(self.file_typing, jvm_annotation, |type_name| {
                performance_lists.worker_annotation_types.contains(&type_name)
            });
            if !is_worker {
                continue;
            }

            // keep the literal only if it is plain text
            let annotation_name = to_own_name(name_table.text(jvm_annotation.name));
            let literal_text = name_table.text(jvm_annotation.literal_id);
            let operation_text = if is_plain_text(literal_text) {
                format!("@{annotation_name} {literal_text}")
            } else {
                format!("@{annotation_name}")
            };
            self.found_candidates.push(FoundCandidate {
                line: jvm_annotation.line,
                check_name: &performance_lists.worker_queue,
                operation_text,
            });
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
