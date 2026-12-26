//! Reads the texts of a Ruby file: the ones in quotes, the ones that hold values and the ones that start below their
//! sign.

use tree_sitter::Node;

use super::{ChildReading, RubyReader};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RubyKind, to_ruby_kind};
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::syntax_tree::{to_end_line, to_line};
use crate::untyped_languages::fact_builder::texts::TextPart;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, NO_FACT};

/// Starts a symbol.
pub(super) const SYMBOL_SIGN: char = ':';

/// Names the method that makes a symbol of a text.
const SYMBOL_METHOD: &str = "to_sym";

/// Names the function that runs a command in backticks.
pub(super) const SHELL_FUNCTION: &str = "`";

/// Limits the texts that the walk reads inside each other.
const MAXIMUM_HEREDOC_DEPTH: usize = 8;

/// Holds the text that starts on the line below its sign, as `<<~SQL` says.
#[derive(Default)]
pub(super) struct OpenHeredoc {
    /// Holds where the line of the last sign ends.
    sign_line_end: usize,
    /// Holds where the text of the last sign ends. The text of the next sign on the same line starts there.
    heredoc_text_end: usize,
    /// Marks the text that the walk reads at its sign, or zero.
    heredoc_body_id: usize,
    /// Counts the texts around the walk's position.
    heredoc_depth: usize,
}

impl OpenHeredoc {
    /// Says whether the walk reads a text now, because it stands at the text's sign.
    pub(super) fn is_reading_text_at(&self, body_node: Node<'_>) -> bool {
        self.heredoc_body_id == body_node.id()
    }
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the value of a text with no code inside.
    pub(super) fn read_known_text(&mut self, text_node: Node<'tree>) -> FactId {
        let known_text = to_unquoted_text(self.node_text(text_node));
        if known_text.contains('\\') {
            return self.fact_builder.add_text(to_unescaped_text(known_text));
        }
        self.fact_builder.add_text(known_text)
    }

    /// Returns the value of a text that can hold values.
    pub(super) fn read_mixed_text(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut text_parts = self.list_text_parts(child_readings);
        self.open_escapes(&mut text_parts);
        self.fact_builder.join_text_parts(&text_parts)
    }

    /// Returns the value of a symbol that can hold values, such as `:"#{name}_id"`. A library takes it for a name and
    /// quotes it, so it is no text of a query.
    pub(super) fn read_mixed_symbol(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let symbol_text = self.read_mixed_text(child_readings);
        if self.fact_builder.file_facts.expression(symbol_text).is_written() {
            return symbol_text;
        }
        let symbol_call = Expression::Call {
            object_value: symbol_text,
            method_name: self.fact_builder.intern(SYMBOL_METHOD),
            argument_list: EMPTY_LIST,
        };
        self.fact_builder.share_expression(symbol_call)
    }

    /// Lists the known parts and the values of a text. The words and the escapes that follow each other are one part.
    fn list_text_parts(&mut self, child_readings: &[ChildReading<'tree>]) -> Vec<TextPart<'source>> {
        let mut text_parts = Vec::new();
        let is_text_word = |child_reading: &ChildReading<'_>| child_reading.kind == RubyKind::TextPart;

        // join the words that follow each other
        for part_children in
            child_readings.chunk_by(|child_reading, next_child| is_text_word(child_reading) && is_text_word(next_child))
        {
            let [first_child, ..] = part_children else {
                continue;
            };

            // add a value as it is
            if !is_text_word(first_child) {
                text_parts.push(self.read_text_part(first_child));
                continue;
            }

            // take the text from the first word to the last one
            let text_end = part_children
                .last()
                .map_or(0, |child_reading| child_reading.node.end_byte());

            // add it as one part
            let known_text = self
                .source_text
                .get(first_child.node.start_byte()..text_end)
                .unwrap_or_default();
            text_parts.push(self.read_known_part(known_text));
        }
        text_parts
    }

    /// Reads a child as one part of a joined text.
    pub(super) fn read_text_part(&mut self, part_child: &ChildReading<'tree>) -> TextPart<'source> {
        let source_text = self.node_text(part_child.node);
        TextPart {
            value: self.child_value(part_child),
            source_text: to_unquoted_text(source_text),
            has_known_text: matches!(
                part_child.kind,
                RubyKind::Text | RubyKind::HeredocBody | RubyKind::ChainedText
            ),
        }
    }

    /// Returns a part of a text whose words the code writes.
    pub(super) fn read_known_part(&mut self, known_text: &'source str) -> TextPart<'source> {
        let known_value = if known_text.contains('\\') {
            self.fact_builder.add_text(to_unescaped_text(known_text))
        } else {
            self.fact_builder.add_text(known_text)
        };
        TextPart {
            value: known_value,
            source_text: known_text,
            has_known_text: true,
        }
    }

    /// Reads the text that a sign such as `<<~SQL` starts. The text takes the place of its sign.
    pub(super) fn read_heredoc(&mut self, start_reading: ChildReading<'tree>) -> ChildReading<'tree> {
        let Some(body_node) = self.find_heredoc_body(start_reading.node) else {
            return start_reading;
        };
        let outer_body_id = std::mem::replace(&mut self.open_heredoc.heredoc_body_id, body_node.id());

        // read the text and take its value off the list of the read children
        self.open_heredoc.heredoc_depth += 1;
        let child_count = self.child_readings.len();
        self.read_tree(body_node);
        let body_reading = self.child_readings.pop();
        self.child_readings.truncate(child_count);

        // go on at the sign
        self.open_heredoc.heredoc_depth -= 1;
        self.open_heredoc.heredoc_body_id = outer_body_id;
        self.previous_end_line = to_end_line(start_reading.node);
        body_reading.map_or(start_reading, |body_reading| ChildReading {
            field: start_reading.field,
            ..body_reading
        })
    }

    /// Finds the text of a sign. It starts at the end of the sign's line, or where the text of the sign before it on
    /// the same line ends.
    fn find_heredoc_body(&mut self, start_node: Node<'tree>) -> Option<Node<'tree>> {
        if self.open_heredoc.heredoc_depth >= MAXIMUM_HEREDOC_DEPTH {
            return None;
        }

        // find the end of the line, and go on where the text of an earlier sign on it ends
        let text_after = self.source_text.get(start_node.end_byte()..)?;
        let sign_line_end = start_node.end_byte() + text_after.find('\n')?;
        let body_start = if sign_line_end == self.open_heredoc.sign_line_end {
            self.open_heredoc.heredoc_text_end
        } else {
            sign_line_end
        };

        // go up from the first node there to the whole text. a text that starts earlier holds the sign itself
        let first_node = self
            .root_node
            .named_descendant_for_byte_range(body_start, body_start + 1)?;
        let body_node = std::iter::successors(Some(first_node), Node::parent)
            .take_while(|outer_node| outer_node.start_byte() >= body_start)
            .find(|outer_node| to_ruby_kind(*outer_node) == RubyKind::HeredocBody)?;

        // remember where the text ends for the next sign on the line
        self.open_heredoc.sign_line_end = sign_line_end;
        self.open_heredoc.heredoc_text_end = body_node.end_byte();
        Some(body_node)
    }

    /// Reads a command in backticks as the call of a function that runs it.
    pub(super) fn read_shell_command(
        &mut self,
        command_node: Node<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let command_text = self.read_mixed_text(child_readings);
        let shell_function = self.fact_builder.intern(SHELL_FUNCTION);
        let call_expression = Expression::FunctionCall {
            function_name: shell_function,
            namespace_name: NO_FACT,
            argument_list: self.fact_builder.file_facts.add_list(&[command_text]),
        };
        let command_line = to_line_number(to_line(command_node));
        self.fact_builder.add_call(call_expression, command_line)
    }
}

/// Undoes the escapes of the quotes and of the backslash itself.
fn to_unescaped_text(known_text: &str) -> String {
    known_text
        .replace("\\\"", "\"")
        .replace("\\'", "'")
        .replace("\\\\", "\\")
}
