//! Walks a tree and keeps the nodes around the current one. A node looks for its parent from the root of the tree, so
//! asking each node of a deeply nested file takes the square of its depth.

use tree_sitter::Node;

use crate::syntax_tree::{MAXIMUM_LINKS, SyntaxWalk, WalkStep};

/// Goes into every node of a tree and knows the nodes around it.
pub struct NestedWalk<'tree> {
    /// Goes through the tree.
    syntax_walk: SyntaxWalk<'tree>,
    /// Holds the nodes from the root to the current one.
    open_nodes: Vec<Node<'tree>>,
}

impl<'tree> NestedWalk<'tree> {
    /// Starts a walk at a node.
    pub fn new(root_node: Node<'tree>) -> Self {
        Self {
            syntax_walk: SyntaxWalk::new(root_node),
            open_nodes: Vec::new(),
        }
    }

    /// Goes into the next node.
    pub fn next_node(&mut self) -> Option<Node<'tree>> {
        loop {
            // a node stays open until the walk leaves it
            match self.syntax_walk.next()? {
                WalkStep::Enter(node) => {
                    self.open_nodes.push(node);
                    return Some(node);
                }
                // the node before it is the current one again
                WalkStep::Leave(_) => {
                    self.open_nodes.pop();
                }
            }
        }
    }

    /// Returns the nodes from the root to the current one.
    pub fn open_nodes(&self) -> &[Node<'tree>] {
        &self.open_nodes
    }

    /// Returns the node that is a number of steps around the current one.
    pub fn find_ancestor(&self, levels_up: usize) -> Option<Node<'tree>> {
        list_ancestors(&self.open_nodes).nth(levels_up - 1)
    }
}

/// Lists the nodes around the last open node, from the inside.
pub fn list_ancestors<'tree>(open_nodes: &[Node<'tree>]) -> impl Iterator<Item = Node<'tree>> {
    open_nodes.iter().rev().skip(1).take(MAXIMUM_LINKS).copied()
}
