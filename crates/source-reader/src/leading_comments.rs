//! Follows the comments that stand right before a walk's position.

use std::ops::Range;

use tree_sitter::Node;

use crate::syntax_tree::{to_end_line, to_line};

/// Holds the comments before the next node, with no code and no blank line between them.
#[derive(Clone, Debug, Default)]
pub struct LeadingComments {
    /// Holds the first and the last line of the comments.
    line_range: Option<(usize, usize)>,
    /// Holds where the last of the comments starts and ends in the file.
    last_comment: Range<usize>,
    /// Holds where the first of the comments starts in the file.
    first_comment_offset: usize,
}

impl LeadingComments {
    /// Adds a comment. A comment that shares its line with the code before it belongs to that code.
    pub fn add(&mut self, comment_node: Node<'_>, previous_end_line: usize) {
        let comment_line = to_line(comment_node);
        if comment_line == previous_end_line {
            *self = Self::default();
            return;
        }

        // go on with the comment before this one or start again after a blank line
        let first_line = match self.line_range {
            Some((first_line, last_line)) if comment_line <= last_line + 1 => first_line,
            _ => {
                self.first_comment_offset = comment_node.start_byte();
                comment_line
            }
        };
        self.line_range = Some((first_line, to_end_line(comment_node)));
        self.last_comment = comment_node.byte_range();
    }

    /// Returns the doc comment that ends the comments, or no text if they end with another one.
    pub fn to_doc_comment<'source>(&self, source_text: &'source str) -> &'source str {
        let comment_text = source_text.get(self.last_comment.clone()).unwrap_or_default();
        if comment_text.starts_with("/**") {
            comment_text
        } else {
            ""
        }
    }

    /// Returns the text of all comments that lead a node, or no text.
    pub fn to_comment_text<'source>(&self, declaration_node: Node<'_>, source_text: &'source str) -> &'source str {
        let has_comment = self
            .line_range
            .is_some_and(|(_, last_line)| to_line(declaration_node) <= last_line + 1);

        // return the text from the first comment to the last one
        source_text
            .get(self.first_comment_offset..self.last_comment.end)
            .filter(|_| has_comment)
            .unwrap_or_default()
    }

    /// Returns the line where the last comment starts.
    pub fn last_comment_start_line(&self, source_text: &str) -> usize {
        // count back from the line where the comments end
        let comment_text = source_text.get(self.last_comment.clone()).unwrap_or_default();
        let end_line = self.line_range.map_or(0, |(_, last_line)| last_line);
        end_line.saturating_sub(comment_text.matches('\n').count())
    }

    /// Returns the first line of the comments that lead a node, or the node's own line.
    pub fn to_start_line(&self, declaration_node: Node<'_>) -> usize {
        let node_line = to_line(declaration_node);
        match self.line_range {
            Some((first_line, last_line)) if node_line <= last_line + 1 => first_line,
            _ => node_line,
        }
    }
}
