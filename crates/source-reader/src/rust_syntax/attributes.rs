//! Reads what an attribute says: test code, the file of a module, a route, a registration and the paths that its
//! arguments name as tokens or as text.

use tree_sitter::Node;

use super::Reader;
use super::expressions::to_literal_text;
use super::items::LeadingAttributes;
use super::macros::{TokenGroups, TokenRole};
use super::operations::Operation;
use super::path_resolution::PathPosition;
use crate::syntax_tree::{to_line, to_text};

/// Lists the attribute names that declare a route of a web framework.
const ROUTE_ATTRIBUTES: [&str; 8] = ["get", "post", "put", "patch", "delete", "head", "options", "route"];

/// Lists the keys whose text is a name or a note for people. A path in the text uses nothing.
const PLAIN_TEXT_KEYS: [&str; 7] = ["name", "target", "alias", "rename", "note", "reason", "doc"];

impl Reader<'_> {
    /// Reads what one attribute says about the item that follows it: test code or the file of a module.
    pub(super) fn read_leading_attribute(
        &self,
        attribute_item_node: Node<'_>,
        leading_attributes: &mut LeadingAttributes<'_>,
    ) {
        let Some((attribute_node, path_node)) = to_attribute_parts(attribute_item_node) else {
            return;
        };

        // read the attribute's path and the last name of the path
        let path_text = to_text(path_node, self.source_text);
        let last_segment = path_text.rsplit("::").next().unwrap_or(path_text).trim();

        // `cfg(test)` and `cfg(all(test, ...))` compile the item for tests only. so do the test and bench attributes
        if path_text == "cfg" {
            let condition_node = attribute_node.child_by_field_name("arguments");
            leading_attributes.is_test |=
                condition_node.is_some_and(|node| is_test_condition(to_text(node, self.source_text)));
        } else if path_text == "path" {
            // `#[path = "file.rs"]` names the file of the module that follows
            let value_node = attribute_node.child_by_field_name("value");
            let path_value = value_node.map(|node| to_text(node, self.source_text).trim_matches('"'));
            leading_attributes.path_attribute = path_value.map(str::to_owned);
        } else if path_text == "cfg_attr" {
            // `#[cfg_attr(unix, path = "unix.rs")]` names a file of the module for one condition
            let arguments_node = attribute_node.child_by_field_name("arguments");
            let key_value_pairs = arguments_node.map(|node| list_key_value_pairs(node, self.source_text));

            // keep the file of each condition
            for (_, conditional_path) in key_value_pairs
                .into_iter()
                .flatten()
                .filter(|(attribute_key, _)| *attribute_key == "path")
            {
                leading_attributes.conditional_paths.push(conditional_path.to_owned());
            }
        } else if matches!(last_segment, "test" | "bench") {
            // `#[test]`, `#[tokio::test]` and `#[bench]` mark a function that only a test build compiles
            leading_attributes.is_test = true;
        }
    }

    /// Reads an attribute as a use of the crate or the macro that it names, as a route or as a registration.
    pub(super) fn read_attribute(&mut self, attribute_item_node: Node<'_>, item_line: usize) {
        let Some((attribute_node, path_node)) = to_attribute_parts(attribute_item_node) else {
            return;
        };

        // resolve the attribute's path and list what the path uses
        let attribute_line = to_line(attribute_item_node);
        let Some((path_segments, resolved_path)) =
            self.resolve_and_note_path(path_node, attribute_line, PathPosition::Attribute)
        else {
            return;
        };
        let attribute_name = path_segments.last().copied().unwrap_or_default();

        // a route attribute starts with the route's path
        let arguments_node = attribute_node.child_by_field_name("arguments");
        let first_argument = arguments_node.and_then(|arguments_node| arguments_node.named_child(0));
        let has_route_path = first_argument
            .filter(|argument_node| argument_node.kind() == "string_literal")
            .is_some_and(|argument_node| to_text(argument_node, self.source_text).starts_with("\"/"));
        if ROUTE_ATTRIBUTES.contains(&attribute_name) && has_route_path && !self.is_in_skipped_test() {
            self.file_reading.source_file.routes.push(item_line);
        }

        // check the attribute as an operation
        self.check_operation(&Operation {
            qualified_path: Some(&resolved_path.qualified_path),
            ..Operation::new(attribute_item_node, item_line, attribute_name)
        });

        // a derive uses each trait that it names
        let token_role = if attribute_name == "derive" {
            TokenRole::Derive
        } else {
            TokenRole::Plain
        };

        // read the paths in the attribute's arguments and in the texts among them
        if let Some(arguments_node) = arguments_node {
            self.read_tokens(arguments_node, token_role);
            for (argument_key, argument_text) in list_key_value_pairs(arguments_node, self.source_text) {
                self.note_text_paths(argument_key, argument_text, attribute_line);
            }
        }
    }

    /// Lists what the text of an attribute's key uses, as in serde's `default = "crate::limits::weight"`.
    fn note_text_paths(&mut self, argument_key: &str, argument_text: &str, line: usize) {
        if PLAIN_TEXT_KEYS.contains(&argument_key) {
            return;
        }

        // serde calls two functions of the module that `with` names
        let is_one_path = argument_text.chars().all(is_path_character);
        if argument_key == "with" && is_one_path {
            for function_name in ["serialize", "deserialize"] {
                self.note_text_path(&format!("{argument_text}::{function_name}"), line, PathPosition::Call);
            }
            return;
        }

        // a text that is one path names what the macro calls. a longer text only names its paths, as in
        // `as = "Vec<codec::Weight>"`
        let path_position = if is_one_path {
            PathPosition::Call
        } else {
            PathPosition::Path
        };

        // read each path of the text
        for path_text in argument_text.split(|character: char| !is_path_character(character)) {
            self.note_text_path(path_text, line, path_position);
        }
    }

    /// Lists what one path in a text uses. A name alone is no path.
    fn note_text_path(&mut self, path_text: &str, line: usize, path_position: PathPosition) {
        let path_segments: Vec<&str> = path_text.trim_start_matches("::").split("::").collect();
        let is_path = path_segments.len() > 1 && path_segments.iter().all(|segment| is_name(segment));

        // resolve the path and list its use
        if is_path {
            let resolved_path = self.resolve_path(&path_segments, path_text.starts_with("::"), path_position);
            self.note_use(&resolved_path, &path_segments, line, path_position);
        }
    }
}

/// Returns the attribute inside an attribute item and the path that names the attribute.
fn to_attribute_parts(attribute_item_node: Node<'_>) -> Option<(Node<'_>, Node<'_>)> {
    let attribute_node = attribute_item_node.named_child(0)?;
    Some((attribute_node, attribute_node.named_child(0)?))
}

/// Lists each `key = "text"` among the tokens of a group and of every group inside it.
pub(super) fn list_key_value_pairs<'text>(
    token_tree_node: Node<'_>,
    source_text: &'text str,
) -> Vec<(&'text str, &'text str)> {
    let mut key_value_pairs = Vec::new();
    for tokens in TokenGroups::new(token_tree_node) {
        for (token_index, token) in tokens.iter().enumerate().skip(2) {
            // a text follows its key and an equals sign
            let is_after_equals_sign = to_text(tokens[token_index - 1], source_text) == "=";
            if let Some(value_text) = to_literal_text(*token, source_text).filter(|_| is_after_equals_sign) {
                key_value_pairs.push((to_text(tokens[token_index - 2], source_text), value_text));
            }
        }
    }
    key_value_pairs
}

/// Says whether a text is one name of a path.
fn is_name(segment_text: &str) -> bool {
    segment_text.starts_with(|first: char| is_name_character(first) && !first.is_numeric())
        && segment_text.chars().all(is_name_character)
}

/// Says whether a name can hold a character.
fn is_name_character(character: char) -> bool {
    character.is_alphanumeric() || character == '_'
}

/// Says whether a path can hold a character.
fn is_path_character(character: char) -> bool {
    is_name_character(character) || character == ':'
}

/// Says whether a `cfg` condition holds only in a test build: `test`, or `all(...)` with `test` among its arguments.
fn is_test_condition(condition_text: &str) -> bool {
    let condition_without_spaces: String = condition_text
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect();
    if condition_without_spaces == "(test)" {
        return true;
    }

    // read the arguments of `all(...)`
    let Some(all_arguments) = condition_without_spaces
        .strip_prefix("(all(")
        .and_then(|arguments_text| arguments_text.strip_suffix("))"))
    else {
        return false;
    };

    // split the arguments at the commas outside any nested condition
    let mut nesting_depth = 0_usize;
    let mut argument_start = 0;
    for (character_index, character) in all_arguments.char_indices() {
        match character {
            '(' => nesting_depth += 1,
            ')' => nesting_depth = nesting_depth.saturating_sub(1),
            ',' if nesting_depth == 0 => {
                if &all_arguments[argument_start..character_index] == "test" {
                    return true;
                }
                argument_start = character_index + 1;
            }
            // any other character is part of an argument
            _ => {}
        }
    }

    // read the argument after the last comma
    &all_arguments[argument_start..] == "test"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_test_condition() {
        assert!(is_test_condition("(test)"));
        assert!(is_test_condition("(all(test, feature = \"slow\"))"));
        assert!(is_test_condition("(all(unix, test))"));
    }

    #[test]
    fn reads_a_condition_that_includes_tests_as_production() {
        assert!(!is_test_condition("(any(test, feature = \"testing\"))"));
        assert!(!is_test_condition("(not(test))"));
        assert!(!is_test_condition("(all(not(test), unix))"));
        assert!(!is_test_condition("(all(any(test, unix), windows))"));
    }

    #[test]
    fn tells_a_name_from_other_text() {
        assert!(["codec", "_weight", "Weight2"].into_iter().all(is_name));
        assert!(!["", "2kg", "T:", "a b"].into_iter().any(is_name));
    }
}
