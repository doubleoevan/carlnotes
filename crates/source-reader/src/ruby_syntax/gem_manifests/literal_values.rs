//! Reads the values that a `Gemfile` or a gemspec writes out. A value that can change has no text.

use tree_sitter::Node;

use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::syntax_tree::{first_syntax_child, list_syntax_children, to_text};

/// Limits the bytes of a name, a version or a path.
const MAXIMUM_TEXT_BYTES: usize = 512;

/// Limits the code of one value, because a loop reads it again for each of its items.
const MAXIMUM_VALUE_BYTES: usize = 1024;

/// Limits the texts of one list. A loop over a longer list declares the gems of its first names.
const MAXIMUM_LIST_TEXTS: usize = 4096;

/// Starts a path that is counted from the file itself and not from its folder.
const PARENT_PATH_START: &str = "../";

/// Holds one item of the list that a loop goes over.
#[derive(Clone, Copy, Debug)]
pub(super) struct LoopItem<'block> {
    /// Names the variable that the loop gives the item.
    pub variable_name: &'block str,
    /// Holds the item.
    pub item_text: &'block str,
}

/// Holds the arguments of a call.
#[derive(Debug)]
pub(super) struct CallArguments<'source, 'tree> {
    /// Lists the arguments with no name.
    pub values: Vec<Node<'tree>>,
    /// Lists the arguments with a name.
    options: Vec<(&'source str, Node<'tree>)>,
    /// Says whether the call takes more arguments from a list or a hash.
    pub has_open_arguments: bool,
    /// Holds the file's text.
    source_text: &'source str,
}

impl<'source, 'tree> CallArguments<'source, 'tree> {
    /// Reads the arguments of a call.
    pub(super) fn read(call_node: Node<'tree>, source_text: &'source str) -> Self {
        let argument_list = to_field(call_node, RUBY_FIELDS.arguments);
        let mut call_arguments = Self {
            values: Vec::new(),
            options: Vec::new(),
            has_open_arguments: false,
            source_text,
        };

        for argument_node in argument_list.map(list_syntax_children).unwrap_or_default() {
            match to_ruby_kind(argument_node) {
                // read the name and the value of an option
                RubyKind::Pair => {
                    let option_name = to_field(argument_node, RUBY_FIELDS.key)
                        .map_or("", |key_node| to_unquoted_text(to_text(key_node, source_text)));
                    let option_value = to_field(argument_node, RUBY_FIELDS.value);
                    call_arguments
                        .options
                        .extend(option_value.map(|option_value| (option_name, option_value)));
                }

                // keep the arguments that have no name
                RubyKind::Splat => call_arguments.has_open_arguments = true,
                _ => call_arguments.values.push(argument_node),
            }
        }
        call_arguments
    }

    /// Finds the value of the first option that has one of the names.
    pub(super) fn find_option_value(&self, option_names: &[&str]) -> Option<Node<'tree>> {
        let mut call_options = self.options.iter();
        let found_option = call_options.find(|(option_name, _)| option_names.contains(option_name));
        found_option.map(|(_, option_value)| *option_value)
    }

    /// Returns the text of an option.
    pub(super) fn find_option_text(&self, option_name: &str) -> Option<String> {
        to_literal_text(self.find_option_value(&[option_name])?, self.source_text, None)
    }

    /// Lists the texts of the first option that has one of the names.
    pub(super) fn list_option_texts(&self, option_names: &[&str]) -> Vec<String> {
        let option_value = self.find_option_value(option_names);
        let option_texts =
            option_value.and_then(|option_value| list_literal_texts(option_value, self.source_text, None));
        option_texts.unwrap_or_default()
    }
}

/// Lists the texts of a list or of a call with several, or the only text of another value. Returns nothing if one of
/// them can change.
pub(super) fn list_literal_texts(
    value_node: Node<'_>,
    source_text: &str,
    loop_item: Option<LoopItem<'_>>,
) -> Option<Vec<String>> {
    let list_node = to_wrapped_value(value_node, source_text);
    let listed_nodes = match to_ruby_kind(list_node) {
        RubyKind::Array | RubyKind::TextList | RubyKind::Arguments => list_syntax_children(list_node),
        _ => vec![value_node],
    };
    let literal_texts = listed_nodes
        .into_iter()
        .take(MAXIMUM_LIST_TEXTS)
        .map(|listed_node| to_literal_text(listed_node, source_text, loop_item));
    literal_texts.collect()
}

/// Returns the text that a value stands for, or nothing if the value can change.
pub(super) fn to_literal_text(
    value_node: Node<'_>,
    source_text: &str,
    loop_item: Option<LoopItem<'_>>,
) -> Option<String> {
    if value_node.byte_range().len() > MAXIMUM_VALUE_BYTES {
        return None;
    }

    // read the value inside the calls around it
    let literal_node = to_wrapped_value(value_node, source_text);
    let written_text = to_text(literal_node, source_text);
    let to_loop_text = |variable_name: &str| {
        loop_item
            .filter(|loop_item| loop_item.variable_name == variable_name)
            .map(|loop_item| loop_item.item_text)
    };

    // read a name as the item that the loop around it gives it
    let literal_text = match to_ruby_kind(literal_node) {
        RubyKind::Symbol | RubyKind::BareText => to_unquoted_text(written_text).to_owned(),
        RubyKind::Identifier => to_loop_text(written_text)?.to_owned(),
        RubyKind::Text => {
            let mut joined_text = String::new();
            for part_node in list_syntax_children(literal_node) {
                let part_text = match to_ruby_kind(part_node) {
                    RubyKind::Interpolation => to_loop_text(
                        first_syntax_child(part_node).map_or("", |name_node| to_text(name_node, source_text)),
                    )?,
                    _ => to_text(part_node, source_text),
                };

                // stop before the text gets long
                if joined_text.len() + part_text.len() > MAXIMUM_TEXT_BYTES {
                    return None;
                }
                joined_text.push_str(part_text);
            }
            joined_text
        }
        _ => return None,
    };
    (literal_text.len() <= MAXIMUM_TEXT_BYTES).then_some(literal_text)
}

/// Returns the value inside the calls around it, as in `"fleet".freeze` and `Gem::Requirement.new(">= 3.2")`. Several
/// arguments stay together.
fn to_wrapped_value<'tree>(value_node: Node<'tree>, source_text: &str) -> Node<'tree> {
    let mut wrapped_node = value_node;
    while to_ruby_kind(wrapped_node) == RubyKind::Call {
        let method_name =
            to_field(wrapped_node, RUBY_FIELDS.method).map(|method_node| to_text(method_node, source_text));
        let inner_node =
            match method_name {
                Some("freeze") => to_field(wrapped_node, RUBY_FIELDS.receiver),
                Some("new") => to_field(wrapped_node, RUBY_FIELDS.arguments).map(|argument_list| {
                    match list_syntax_children(argument_list)[..] {
                        [only_argument] => only_argument,
                        _ => argument_list,
                    }
                }),
                _ => None,
            };

        // stop at any other call
        let Some(inner_node) = inner_node else {
            break;
        };
        wrapped_node = inner_node;
    }
    wrapped_node
}

/// Returns the path of a file from the folder of the file that names it: a text, a text after `#{__dir__}`, or what
/// `File.expand_path` and `File.join` build from texts.
pub(super) fn to_file_path(path_node: Node<'_>, source_text: &str) -> Option<String> {
    if let Some(literal_path) = to_literal_text(path_node, source_text, None) {
        return Some(literal_path);
    }
    let names_folder = |folder_node: Node<'_>| to_text(folder_node, source_text).contains("__dir__");
    let part_nodes = match to_ruby_kind(path_node) {
        RubyKind::Text => list_syntax_children(path_node),
        RubyKind::Call => {
            let method_name =
                to_field(path_node, RUBY_FIELDS.method).map(|method_node| to_text(method_node, source_text));
            let is_path_method = matches!(method_name, Some("expand_path" | "join"));
            let argument_list = to_field(path_node, RUBY_FIELDS.arguments).filter(|_| is_path_method)?;
            list_syntax_children(argument_list)
        }
        _ => return None,
    };

    // join the texts, and leave out the folder that they are counted from
    let mut joined_path = String::new();
    let mut is_counted_from_file = false;
    for part_node in part_nodes {
        match to_ruby_kind(part_node) {
            RubyKind::Identifier if to_text(part_node, source_text) == "__FILE__" => is_counted_from_file = true,
            RubyKind::TextPart => joined_path.push_str(to_text(part_node, source_text)),
            RubyKind::Text => {
                joined_path.push('/');
                joined_path.push_str(&to_literal_text(part_node, source_text, None)?);
            }
            RubyKind::Interpolation | RubyKind::Identifier if names_folder(part_node) => {}
            _ => return None,
        }
    }

    // take off the step from the file to its folder
    let file_path = joined_path.trim_start_matches('/');
    let folder_path = file_path
        .strip_prefix(PARENT_PATH_START)
        .filter(|_| is_counted_from_file);
    (joined_path.len() <= MAXIMUM_TEXT_BYTES).then(|| folder_path.unwrap_or(file_path).to_owned())
}
