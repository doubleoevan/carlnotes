//! Reads the texts of a PHP file: the ones in quotes, the blocks of text and the ones that hold variables.

use tree_sitter::Node;

use super::{ChildReading, PhpReader};
use crate::php_syntax::fact_builder::texts::TextPart;
use crate::php_syntax::facts::FactId;
use crate::php_syntax::node_kinds::PhpKind;

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Returns the value of a text in single quotes or of a block of text with no variable.
    pub(super) fn read_known_text(&mut self, text_node: Node<'tree>) -> FactId {
        let quoted_text = self.node_text(text_node);
        let known_text = to_unquoted_text(quoted_text);

        // undo the escapes of a text in quotes: a backslash and the quote. the lines of a block escape nothing
        if known_text.contains('\\') && !quoted_text.starts_with('<') {
            let plain_text = known_text.replace("\\\\", "\\").replace("\\'", "'");
            return self.fact_builder.add_text(plain_text);
        }
        self.fact_builder.add_text(known_text)
    }

    /// Returns the value of a text that can hold variables.
    pub(super) fn read_mixed_text(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let text_parts = self.list_text_parts(child_readings);
        if text_parts.is_empty() {
            return self.fact_builder.add_text("");
        }
        self.fact_builder.join_text_parts(&text_parts)
    }

    /// Lists the known parts and the values of a text.
    pub(super) fn list_text_parts(&mut self, child_readings: &[ChildReading<'tree>]) -> Vec<TextPart<'source>> {
        let mut text_parts = Vec::new();
        for part_children in
            child_readings.chunk_by(|child_reading, next_child| is_text_part(child_reading) && is_text_part(next_child))
        {
            let [first_child, .., last_child] = part_children else {
                // read a part that stands alone
                text_parts.extend(
                    part_children
                        .iter()
                        .map(|child_reading| self.read_text_part(child_reading)),
                );
                continue;
            };

            // read the words and the escapes that follow each other as one text
            let text_range = first_child.node.start_byte()..last_child.node.end_byte();
            text_parts.push(self.read_known_part(self.source_text.get(text_range).unwrap_or_default()));
        }
        text_parts
    }

    /// Reads a child as one part of a joined text.
    pub(super) fn read_text_part(&mut self, part_child: &ChildReading<'tree>) -> TextPart<'source> {
        let source_text = self.node_text(part_child.node);
        match part_child.kind {
            PhpKind::TextPart => self.read_known_part(source_text),
            PhpKind::Text => TextPart {
                value: self.read_known_text(part_child.node),
                source_text: to_unquoted_text(source_text),
                has_known_text: true,
            },
            // keep the words of a text with variables, because they still say what the text is
            PhpKind::MixedText => TextPart {
                value: part_child.value,
                source_text: to_unquoted_text(source_text),
                has_known_text: true,
            },
            _ => {
                let part_value = self.child_value(part_child);
                TextPart {
                    value: self.read_page_value(part_value, part_child.node),
                    source_text,
                    has_known_text: false,
                }
            }
        }
    }

    /// Reads a known part of a text that holds variables. A backslash escapes itself, as in `"App\\Models\\Order"`.
    fn read_known_part(&mut self, source_text: &'source str) -> TextPart<'source> {
        let known_text = if source_text.contains("\\\\") {
            self.fact_builder.add_text(source_text.replace("\\\\", "\\"))
        } else {
            self.fact_builder.add_text(source_text)
        };
        TextPart {
            value: known_text,
            source_text,
            has_known_text: true,
        }
    }
}

/// Says whether a child is a known part of a text.
fn is_text_part(child_reading: &ChildReading<'_>) -> bool {
    child_reading.kind == PhpKind::TextPart
}

/// Returns the text between the quotes of a literal or between the marks of a block of text.
pub(super) fn to_unquoted_text(quoted_text: &str) -> &str {
    if quoted_text.starts_with("<<<") {
        let block_text = quoted_text.split_once('\n').map_or("", |(_, block_text)| block_text);
        return block_text.rsplit_once('\n').map_or("", |(block_text, _)| block_text);
    }

    // take off the quotes and the `b` before them, which marks a text of bytes
    let quoted_text = quoted_text.trim_start_matches(['b', 'B']);
    quoted_text
        .strip_prefix(['\'', '"'])
        .and_then(|text_after| text_after.strip_suffix(['\'', '"']))
        .unwrap_or(quoted_text)
}
