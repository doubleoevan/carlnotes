//! Finds the comment and decorator lines that lead each declaration.

use tree_sitter::Node;

use crate::syntax_tree::{to_end_line, to_line};

/// Follows the comments and decorators before the next declaration among one node's children.
#[derive(Clone, Copy, Debug, Default)]
pub struct LeadingLines {
    /// Holds the first and last line of any comments and decorators that lead the next child.
    leading_line_range: Option<(usize, usize)>,
    /// Holds the last line of the previous child.
    previous_end_line: usize,
}

impl LeadingLines {
    /// Starts at the children of a node that only wraps a declaration, such as an export.
    pub fn inside_wrapper(wrapper_node: Node<'_>, start_line: usize) -> Self {
        Self {
            leading_line_range: Some((start_line, to_line(wrapper_node))),
            previous_end_line: 0,
        }
    }

    /// Passes one child and returns the first line that leads the child.
    pub fn pass(&mut self, child_node: Node<'_>) -> usize {
        let child_line = to_line(child_node);
        if is_leading_kind(child_node.kind()) {
            self.extend(child_node);
            return child_line;
        }

        // punctuation keeps the leading lines, except the parenthesis that opens a group of declarations
        if !child_node.is_named() {
            if child_node.kind() == "(" {
                self.leading_line_range = None;
            }
            return child_line;
        }

        // return the first leading line unless a blank line separates the leading lines from the child
        self.previous_end_line = to_end_line(child_node);
        match self.leading_line_range.take() {
            Some((first_line, last_line)) if child_line <= last_line + 1 => first_line.min(child_line),
            _ => child_line,
        }
    }

    /// Adds a comment or a decorator to the leading lines or starts new leading lines.
    fn extend(&mut self, leading_node: Node<'_>) {
        // skip a comment after code on the same line. the comment belongs to that code
        let leading_line = to_line(leading_node);
        if leading_line == self.previous_end_line {
            return;
        }
        let first_line = match self.leading_line_range {
            Some((first_line, last_line)) if leading_line <= last_line + 1 => first_line,
            _ => leading_line,
        };
        self.leading_line_range = Some((first_line, to_end_line(leading_node)));
    }
}

/// Says whether a node of this kind leads the declaration after it. Java and Kotlin name their comments by form.
fn is_leading_kind(node_kind: &str) -> bool {
    matches!(
        node_kind,
        "comment" | "html_comment" | "decorator" | "line_comment" | "block_comment" | "multiline_comment"
    )
}

/// Returns the line that a declaration itself starts on, after its own decorators and comments.
pub fn to_declaration_line(declaration_node: Node<'_>) -> usize {
    let mut cursor = declaration_node.walk();
    declaration_node
        .children(&mut cursor)
        .find(|child_node| !matches!(child_node.kind(), "decorator" | "comment"))
        .map_or_else(|| to_line(declaration_node), to_line)
}
