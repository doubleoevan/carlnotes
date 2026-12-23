//! Reads a macro call by its name and its tokens. A macro is never expanded.

use tree_sitter::Node;

use super::Reader;
use super::attributes::list_key_value_pairs;
use super::expressions::{to_literal_text, to_token_tree};
use super::operations::Operation;
use super::path_resolution::{PathPosition, ResolvedPath, to_segments};
use super::scoped_names::NameUse;
use crate::repository_path::{join_path, to_folder};
use crate::syntax_tree::{to_line, to_text};

/// Limits the tokens that one macro call or one attribute gives. The walk stops at the group that passes the limit.
const MAXIMUM_TOKENS: usize = 20_000;

/// Lists the keywords that the grammar gives as names among tokens. A path such as `dyn ::codec::Read` starts after one.
const NAMELESS_KEYWORDS: [&str; 6] = ["dyn", "else", "extern", "in", "move", "ref"];

impl Reader<'_> {
    /// Reads a macro call: the macro that the path names, a file that the call includes and the paths in its tokens.
    pub(super) fn read_macro(&mut self, node: Node<'_>) {
        let item_facts = self.item_facts_by_node_id.remove(&node.id());
        let is_skipped_test = self.is_skipped_test(item_facts.is_some_and(|item_facts| item_facts.is_test));

        // read the call's tokens here. the walk skips them
        self.skipped_node_id = Some(node.id());
        self.skipped_test_depth += usize::from(is_skipped_test);
        self.read_macro_parts(node);
        self.skipped_test_depth -= usize::from(is_skipped_test);
    }

    /// Reads the path and the tokens of a macro call.
    fn read_macro_parts(&mut self, node: Node<'_>) {
        let Some(path_node) = node.child_by_field_name("macro") else {
            return;
        };

        // read the macro's path and its name
        let Some((path_segments, has_leading_colons)) = to_segments(path_node, self.source_text) else {
            return;
        };
        let macro_name = path_segments.last().copied().unwrap_or_default();
        let line = to_line(node);

        // a macro with a bare name that nothing imports is a shipped macro or a macro of the file itself
        let mut resolved_path = if path_segments.len() > 1 {
            self.resolve_path(&path_segments, has_leading_colons, PathPosition::Call)
        } else {
            self.lookup_use(macro_name, NameUse::Macro)
                .map_or_else(ResolvedPath::unlisted, |macro_binding| {
                    self.resolve_binding(macro_binding, &[])
                })
        };

        // name the macro with its `!` and list what its path uses
        if !resolved_path.qualified_path.is_empty() {
            resolved_path.qualified_path.push('!');
        }
        self.note_use(&resolved_path, &path_segments, line, PathPosition::Call);

        // an included file is an import. the output of a build script is code that the selection does not hold
        let token_tree_node = to_token_tree(node);
        match macro_name {
            "include" => self.read_include(token_tree_node),
            "include_proto" => self.note_unknown_code(),
            // a macro that writes adds values to a text
            "write" | "writeln" => self.note_written_text(node),
            _ => {}
        }

        // check the macro as an operation
        let operation_name = format!("{macro_name}!");
        self.check_operation(&Operation {
            qualified_path: Some(&resolved_path.qualified_path),
            ..Operation::new(node, line, &operation_name)
        });

        // read the paths among the tokens without expanding the macro
        if let Some(token_tree_node) = token_tree_node {
            self.read_tokens(token_tree_node, TokenRole::MacroCall);
        }
    }

    /// Reads the paths in the bodies of a `macro_rules!` definition.
    pub(super) fn read_macro_definition(&mut self, node: Node<'_>) {
        self.item_facts_by_node_id.remove(&node.id());
        self.skipped_node_id = Some(node.id());

        // read the body of each rule. a rule's pattern names nothing
        let mut cursor = node.walk();
        for rule_node in node.named_children(&mut cursor) {
            if let Some(body_node) = rule_node.child_by_field_name("right") {
                self.read_tokens(body_node, TokenRole::Plain);
            }
        }
    }

    /// Lists a file that `include!` names with a literal path as an import. Any other included code is unknown.
    fn read_include(&mut self, token_tree_node: Option<Node<'_>>) {
        let source_text = self.source_text;
        let literal_path = token_tree_node.and_then(|token_tree_node| {
            let mut cursor = token_tree_node.walk();
            let mut token_nodes = token_tree_node.named_children(&mut cursor);
            let literal_node = token_nodes.next().filter(|_| token_nodes.next().is_none())?;
            to_literal_text(literal_node, source_text)
        });

        // a literal path starts at the folder of the file that includes it
        let included_file = literal_path
            .and_then(|literal_path| join_path(to_folder(&self.file_path), literal_path))
            .filter(|included_file| self.import_resolver.is_selected(included_file));
        match included_file {
            Some(included_file) if !self.is_in_skipped_test() => self.add_reference(&included_file),
            Some(_) => {}
            None => self.note_unknown_code(),
        }
    }

    /// Marks a file with code that this read does not see, such as the output of a build script.
    fn note_unknown_code(&mut self) {
        if !self.is_in_skipped_test() {
            self.file_reading.source_file.has_unknown_package_use = true;
        }
    }

    /// Declares each `mod name;` among a macro call's tokens, as `cfg_if!` wraps them.
    pub(super) fn declare_token_modules(&mut self, macro_node: Node<'_>) {
        let source_text = self.source_text;
        let Some(token_tree_node) = to_token_tree(macro_node) else {
            return;
        };

        // read each group of tokens up to the token limit
        for tokens in TokenGroups::new(token_tree_node) {
            for (token_index, token) in tokens.iter().enumerate() {
                // a declaration is the keyword, a name and a semicolon
                let name_node = tokens
                    .get(token_index + 1)
                    .filter(|next_token| next_token.kind() == "identifier");
                let has_semicolon = tokens
                    .get(token_index + 2)
                    .is_some_and(|end_token| to_text(*end_token, source_text) == ";");

                // declare the module that the three tokens name
                if let (true, Some(name_node), true) = (to_text(*token, source_text) == "mod", name_node, has_semicolon)
                {
                    let path_attribute = find_path_attribute(&tokens[..token_index], source_text);
                    self.declare_module_file(to_text(*name_node, source_text), path_attribute, &[]);
                }
            }
        }
    }

    /// Reads the paths among tokens.
    pub(super) fn read_tokens(&mut self, token_tree_node: Node<'_>, token_role: TokenRole) {
        let mut token_groups = TokenGroups::new(token_tree_node);

        // read each group of tokens up to the token limit
        for tokens in token_groups.by_ref() {
            // read each path where it starts
            let mut token_index = 0;
            while token_index < tokens.len() {
                // continue after the path, or at the next token
                token_index = if is_path_token(tokens[token_index], self.source_text) {
                    self.read_token_path(&tokens, token_index, token_role)
                } else {
                    token_index + 1
                };
            }
        }

        // the tokens past the limit can name what the file uses
        if token_groups.is_cut() {
            self.note_unknown_code();
        }
    }

    /// Reads the path that starts at a token and returns the index of the first token after it.
    fn read_token_path(&mut self, tokens: &[Node<'_>], start_index: usize, token_role: TokenRole) -> usize {
        let source_text = self.source_text;
        let has_leading_colons = to_text(tokens[start_index], source_text) == "::";
        let mut token_index = start_index + usize::from(has_leading_colons);
        let mut path_segments = Vec::new();

        // take each segment and the colons that lead to another segment
        while let Some(path_segment) = tokens
            .get(token_index)
            .and_then(|token| to_token_segment(*token, source_text))
        {
            path_segments.push(path_segment);
            token_index += 1;

            // find the colons and the segment after them
            let has_colons = tokens
                .get(token_index)
                .is_some_and(|token| to_text(*token, source_text) == "::");
            let next_segment = tokens
                .get(token_index + 1)
                .and_then(|token| to_token_segment(*token, source_text));

            // stop at the last segment
            if !has_colons || next_segment.is_none() {
                break;
            }
            token_index += 1;
        }

        // a path after a dot is a field or a method. colons after a closed type or a macro variable lead to a member
        let previous_token = start_index.checked_sub(1).map(|previous_index| tokens[previous_index]);
        let is_member = previous_token.is_some_and(|previous_token| match to_text(previous_token, source_text) {
            "." => !has_leading_colons,
            ">" | ">>" => has_leading_colons,
            _ => has_leading_colons && previous_token.kind() == "metavariable",
        });
        let Some(first_segment) = path_segments.first().copied().filter(|_| !is_member) else {
            return token_index.max(start_index + 1);
        };

        // a call has its arguments or a macro's `!` right after the path
        let next_token = tokens.get(token_index);
        let has_arguments = next_token.is_some_and(|next_token| {
            next_token.kind() == "token_tree" && to_text(*next_token, source_text).starts_with('(')
        });
        let is_macro = next_token.is_some_and(|next_token| to_text(*next_token, source_text) == "!");
        let is_derive = token_role == TokenRole::Derive;

        // leave out a single name that is no use
        if path_segments.len() == 1 {
            // one name is a use only as a call to something bound or, in a macro call, to a glob import's name.
            // a derive uses each bound trait that it names
            let is_keyword = matches!(first_segment, "crate" | "self" | "super");
            let is_bound = self.lookup_name(first_segment).is_some();
            let is_listed = is_bound || (token_role == TokenRole::MacroCall && has_arguments);
            let is_use = is_listed && (has_arguments || is_derive);
            if has_leading_colons || is_keyword || !is_use {
                return token_index;
            }
        }

        // read the path as a derive's trait, as a call or as a plain path
        let path_position = match (is_derive, has_arguments || is_macro) {
            (true, _) => PathPosition::Attribute,
            (false, true) => PathPosition::Call,
            (false, false) => PathPosition::Path,
        };

        // resolve the path and list what it uses
        let mut resolved_path = self.resolve_path(&path_segments, has_leading_colons, path_position);
        if is_macro && !resolved_path.qualified_path.is_empty() {
            resolved_path.qualified_path.push('!');
        }
        self.note_use(
            &resolved_path,
            &path_segments,
            to_line(tokens[start_index]),
            path_position,
        );
        token_index
    }
}

/// Walks the groups of tokens of a macro call or an attribute, each nested group after the group that holds it.
/// The walk ends at the token limit.
pub(super) struct TokenGroups<'tree> {
    /// Holds the groups that are not read yet. The last group is read next.
    unread_trees: Vec<Node<'tree>>,
    /// Counts the tokens of every group that the walk took.
    token_count: usize,
}

impl<'tree> TokenGroups<'tree> {
    /// Starts at one group of tokens.
    pub(super) fn new(token_tree_node: Node<'tree>) -> Self {
        Self {
            unread_trees: vec![token_tree_node],
            token_count: 0,
        }
    }

    /// Says whether the walk ended at the token limit and left tokens unread.
    fn is_cut(&self) -> bool {
        self.token_count > MAXIMUM_TOKENS
    }
}

impl<'tree> Iterator for TokenGroups<'tree> {
    type Item = Vec<Node<'tree>>;

    fn next(&mut self) -> Option<Self::Item> {
        let tree_node = self.unread_trees.pop()?;
        let mut cursor = tree_node.walk();
        let tokens: Vec<Node<'tree>> = tree_node.children(&mut cursor).collect();

        // end the walk at the token limit
        self.token_count += tokens.len();
        if self.is_cut() {
            return None;
        }

        // read each nested group after this one. a macro's body repeats the tokens of a `$(...)*` group
        let nested_trees = tokens
            .iter()
            .filter(|token| matches!(token.kind(), "token_tree" | "token_repetition"));
        self.unread_trees.extend(nested_trees);
        Some(tokens)
    }
}

/// Says what a group of tokens belongs to.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum TokenRole {
    /// Holds the arguments of a macro call. A bare call among them can name an item of a glob import.
    MacroCall,
    /// Holds the traits of a `derive`. Each bound trait is a use.
    Derive,
    /// Holds the body of a macro definition or the arguments of any other attribute.
    Plain,
}

/// Says whether a token is a part of a path: a segment or the colons before one.
pub(super) fn is_path_token(token: Node<'_>, source_text: &str) -> bool {
    to_text(token, source_text) == "::" || to_token_segment(token, source_text).is_some()
}

/// Returns the path segment that a token is. `$crate` in a macro's body is the crate root.
fn to_token_segment<'text>(token: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let token_text = to_text(token, source_text);
    match token.kind() {
        "identifier" => Some(token_text).filter(|token_text| !NAMELESS_KEYWORDS.contains(token_text)),
        "primitive_type" | "crate" | "self" | "super" | "default" | "gen" | "union" => Some(token_text),
        "metavariable" if token_text == "$crate" => Some("crate"),
        _ => None,
    }
}

/// Returns the file that a `path` attribute names among the tokens right before a `mod` declaration.
fn find_path_attribute<'text>(earlier_tokens: &[Node<'_>], source_text: &'text str) -> Option<&'text str> {
    // an attribute is a `#` and a group in brackets. a visibility can follow it
    let attribute_tokens = earlier_tokens.iter().rev().take_while(|token| match token.kind() {
        "#" | "pub" => true,
        token_kind => token_kind == "token_tree" && !to_text(**token, source_text).starts_with('{'),
    });
    let mut key_value_pairs = attribute_tokens.flat_map(|token| list_key_value_pairs(*token, source_text));
    key_value_pairs.find(|(key, _)| *key == "path").map(|(_, path)| path)
}
