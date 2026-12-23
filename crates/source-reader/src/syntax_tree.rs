//! Parses one file under a time limit and walks its tree without recursion. Deep nesting cannot overflow a stack.

use std::cell::RefCell;
use std::collections::VecDeque;
use std::ops::ControlFlow;
use std::rc::Rc;
use std::time::{Duration, Instant};

use ast_grep_core::AstGrep;
use ast_grep_core::tree_sitter::{LanguageExt, StrDoc};
use ast_grep_language::SupportLang;
use tree_sitter::{Node, ParseOptions, ParseState, Parser, Tree, TreeCursor};

use crate::language::SyntaxLanguage;
use crate::read_result::UnreadReason;

/// Holds a parsed file, its text and its grammar.
pub type SyntaxDocument = StrDoc<SupportLang>;

/// Limits how long one file can parse. The largest inspectable file takes a small part of that time.
pub const PARSE_TIME_LIMIT: Duration = Duration::from_secs(10);

/// Limits the text of a value that the checks of a Python or a Rust file read. A longer value says nothing.
pub const MAXIMUM_VALUE_BYTES: usize = 8192;

/// Limits the calls of one chain and the values that one check of a Python or a Rust file follows.
pub const MAXIMUM_LINKS: usize = 64;

/// Parses a file's text or says why the text could not be read.
pub fn parse_source(
    source_text: &str,
    language: SyntaxLanguage,
    time_limit: Duration,
) -> Result<AstGrep<SyntaxDocument>, UnreadReason> {
    let grammar = language.to_grammar();
    let mut parser = Parser::new();
    parser
        .set_language(&grammar.get_ts_language())
        .map_err(|_| UnreadReason::ParseFailure)?;

    // stop past the time limit. the parser asks whether to continue every few thousand steps
    let started_at = Instant::now();
    let mut check_time_limit = |_: &ParseState| {
        if started_at.elapsed() < time_limit {
            ControlFlow::Continue(())
        } else {
            ControlFlow::Break(())
        }
    };

    // return the rest of the text from the offset that the parser asks for
    let source_bytes = source_text.as_bytes();
    let mut read_chunk = |byte_offset: usize, _| source_bytes.get(byte_offset..).unwrap_or_default();

    // parse the text. a parser that stopped early returns no tree
    let parse_options = ParseOptions::new().progress_callback(&mut check_time_limit);
    let tree = parser
        .parse_with_options(&mut read_chunk, None, Some(parse_options))
        .ok_or(UnreadReason::ParseTimeLimit)?;
    Ok(AstGrep::doc(StrDoc {
        src: source_text.to_owned(),
        lang: grammar,
        tree,
    }))
}

// Bound syntax reuse by both file count and source bytes per reader thread.
thread_local! {
    static PYTHON_TREES:RefCell<VecDeque<Rc<AstGrep<SyntaxDocument>>>>=const {RefCell::new(VecDeque::new())};
}

/// Reuse only identical syntax. Resolve paths, bindings and candidates in each file's own context.
pub fn parse_file(source: &str, language: SyntaxLanguage) -> Result<Rc<AstGrep<SyntaxDocument>>, UnreadReason> {
    if language != SyntaxLanguage::Python || source.len() > 48 * 1024 {
        return parse_source(source, language, PARSE_TIME_LIMIT).map(Rc::new);
    }
    PYTHON_TREES.with_borrow_mut(|trees| {
        if let Some(tree) = trees.iter().find(|tree| tree.root().get_doc().src == source) {
            return Ok(Rc::clone(tree));
        }
        // Discard old trees before accepting another syntax tree.
        if trees.len() >= 8 {
            trees.pop_front();
        }
        let tree = Rc::new(parse_source(source, language, PARSE_TIME_LIMIT)?);
        trees.push_back(Rc::clone(&tree));
        Ok(tree)
    })
}

/// Returns the tree of a parsed file.
pub fn to_tree(syntax_root: &AstGrep<SyntaxDocument>) -> &Tree {
    &syntax_root.root().get_doc().tree
}

/// Marks one step of a walk. A step goes into a node or out of the node after its children.
#[derive(Clone, Copy, Debug)]
pub enum WalkStep<'tree> {
    /// Goes into a node.
    Enter(Node<'tree>),
    /// Goes out of a node.
    Leave(Node<'tree>),
}

/// Walks a root and every node below the root in source order.
pub struct SyntaxWalk<'tree> {
    /// Holds the position in the tree.
    cursor: TreeCursor<'tree>,
    /// Holds what the walk does next.
    next_move: WalkMove<'tree>,
}

/// Says what a walk does next.
enum WalkMove<'tree> {
    /// Goes into the node at the cursor.
    Enter,
    /// Goes to the first child of the node at the cursor, or out of the node if it has none.
    Descend(Node<'tree>),
    /// Goes to the node's next sibling, or out of the node's parent, and stops at the walk's root.
    Advance,
}

impl<'tree> SyntaxWalk<'tree> {
    /// Starts a walk at a node.
    pub fn new(root_node: Node<'tree>) -> Self {
        Self {
            cursor: root_node.walk(),
            next_move: WalkMove::Enter,
        }
    }
}

impl<'tree> SyntaxWalk<'tree> {
    /// Goes into the node at the cursor.
    fn enter(&mut self) -> WalkStep<'tree> {
        let node = self.cursor.node();
        self.next_move = WalkMove::Descend(node);
        WalkStep::Enter(node)
    }
}

impl<'tree> Iterator for SyntaxWalk<'tree> {
    type Item = WalkStep<'tree>;

    fn next(&mut self) -> Option<Self::Item> {
        match self.next_move {
            WalkMove::Enter => Some(self.enter()),
            // go into the first child or leave a node without children at once
            WalkMove::Descend(node) => {
                if self.cursor.goto_first_child() {
                    return Some(self.enter());
                }
                // leave the node and go on
                self.next_move = WalkMove::Advance;
                Some(WalkStep::Leave(node))
            }
            WalkMove::Advance => {
                // go into the next sibling
                if self.cursor.goto_next_sibling() {
                    return Some(self.enter());
                }
                // leave the parent after the last sibling or end at the walk's root. the cursor cannot leave that root
                self.cursor.goto_parent().then(|| WalkStep::Leave(self.cursor.node()))
            }
        }
    }
}

/// Returns a node's text.
pub fn to_text<'text>(node: Node<'_>, source_text: &'text str) -> &'text str {
    source_text.get(node.byte_range()).unwrap_or_default()
}

/// Returns a node's first line, counted from one.
pub fn to_line(node: Node<'_>) -> usize {
    node.start_position().row + 1
}

/// Returns a node's last line, counted from one.
pub fn to_end_line(node: Node<'_>) -> usize {
    node.end_position().row + 1
}

/// Returns the expression inside any parentheses.
pub fn unwrap_parentheses(node: Node<'_>) -> Node<'_> {
    let mut inner_node = node;

    // unwrap each pair of parentheses. empty parentheses have nothing inside
    while inner_node.kind() == "parenthesized_expression" {
        let Some(child_node) = first_syntax_child(inner_node) else {
            return inner_node;
        };
        inner_node = child_node;
    }
    inner_node
}

/// Returns a node's first named child that is not a comment.
pub fn first_syntax_child(node: Node<'_>) -> Option<Node<'_>> {
    to_syntax_child(node, 0)
}

/// Returns a node's named child at a place, without counting comments.
pub fn to_syntax_child(node: Node<'_>, child_index: usize) -> Option<Node<'_>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor)
        .filter(|child_node| !child_node.is_extra())
        .nth(child_index)
}

/// Lists a node's named children that are not comments.
pub fn list_syntax_children(node: Node<'_>) -> Vec<Node<'_>> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor)
        .filter(|child_node| !child_node.is_extra())
        .collect()
}

/// Returns the text inside a string literal's quotes, or nothing if the node is no plain string.
pub fn to_string_value<'text>(node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let is_string = matches!(
        node.kind(),
        "string" | "interpreted_string_literal" | "raw_string_literal"
    );

    // skip everything but a named string. TypeScript's `string` type is an unnamed node of the same kind
    if !is_string || !node.is_named() {
        return None;
    }
    let quoted_text = to_text(node, source_text);
    quoted_text.get(1..quoted_text.len().checked_sub(1)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the kinds that a walk goes into and out of.
    fn to_steps(source_text: &str) -> Vec<String> {
        let syntax_root = parse_source(source_text, SyntaxLanguage::JavaScript, PARSE_TIME_LIMIT).unwrap();
        SyntaxWalk::new(to_tree(&syntax_root).root_node())
            .map(|walk_step| match walk_step {
                WalkStep::Enter(node) => format!("+{}", node.kind()),
                WalkStep::Leave(node) => format!("-{}", node.kind()),
            })
            .collect()
    }

    #[test]
    fn walks_in_source_order() {
        assert_eq!(
            to_steps("run"),
            [
                "+program",
                "+expression_statement",
                "+identifier",
                "-identifier",
                "-expression_statement",
                "-program"
            ]
        );
    }

    #[test]
    fn walks_only_below_its_root() {
        let syntax_root = parse_source("run\nstop", SyntaxLanguage::JavaScript, PARSE_TIME_LIMIT).unwrap();
        let first_statement = first_syntax_child(to_tree(&syntax_root).root_node()).unwrap();
        assert_eq!(SyntaxWalk::new(first_statement).count(), 4);
    }

    #[test]
    fn walks_deep_nesting_without_a_deep_stack() {
        let source_text = format!("{}1{}", "(".repeat(50_000), ")".repeat(50_000));
        assert!(to_steps(&source_text).len() > 200_000);
    }

    #[test]
    fn stops_at_the_parse_time_limit() {
        let source_text = "const value = [1, 2, 3];\n".repeat(20_000);
        let unread_reason = parse_source(&source_text, SyntaxLanguage::JavaScript, Duration::ZERO).err();
        assert_eq!(unread_reason, Some(UnreadReason::ParseTimeLimit));
    }

    #[test]
    fn parses_java_and_kotlin_with_no_error() {
        for (source_text, language) in [
            (
                "package com.acme;\nimport java.util.List;\npublic record Order(long id, List<String> items) {}\n",
                SyntaxLanguage::Java,
            ),
            (
                "package com.acme\nimport kotlinx.coroutines.delay\nsuspend fun load(id: Long): Order? = null\n",
                SyntaxLanguage::Kotlin,
            ),
        ] {
            let syntax_root = parse_source(source_text, language, PARSE_TIME_LIMIT).unwrap();
            assert!(!to_tree(&syntax_root).root_node().has_error(), "{language:?}");
        }
    }

    #[test]
    fn returns_a_tree_for_broken_syntax() {
        let syntax_root = parse_source("function open( {", SyntaxLanguage::TypeScript, PARSE_TIME_LIMIT).unwrap();
        assert!(to_tree(&syntax_root).root_node().has_error());
    }
}
