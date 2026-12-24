//! Reads a JSON file with the line of each key. Accepts the comments and trailing commas of a `tsconfig.json`.

use ast_grep_core::AstGrep;
use tree_sitter::Node;

use crate::language::SyntaxLanguage;
use crate::syntax_tree::{
    PARSE_TIME_LIMIT, SyntaxDocument, first_syntax_child, list_syntax_children, parse_source, to_line, to_text,
    to_tree, unwrap_parentheses,
};

/// Holds a parsed JSON file.
pub struct JsonDocument {
    /// Holds the tree of the file's text inside parentheses. The parentheses make an object an expression.
    syntax_root: AstGrep<SyntaxDocument>,
}

/// Holds one value of a JSON file.
#[derive(Clone, Copy)]
pub struct JsonValue<'document> {
    /// Holds the value's node.
    node: Node<'document>,
    /// Holds the document's text.
    text: &'document str,
}

/// Holds one key of an object.
pub struct JsonEntry<'document> {
    /// Holds the key.
    pub key: String,
    /// Holds the key's line.
    pub line: usize,
    /// Holds the key's value.
    pub value: JsonValue<'document>,
}

impl JsonDocument {
    /// Parses a file. Returns nothing if the file's syntax is broken.
    pub fn parse(text: &str) -> Option<Self> {
        let expression_text = format!("({})", text.trim_start_matches('\u{feff}'));
        let syntax_root = parse_source(&expression_text, SyntaxLanguage::JavaScript, PARSE_TIME_LIMIT).ok()?;
        (!to_tree(&syntax_root).root_node().has_error()).then_some(Self { syntax_root })
    }

    /// Returns the file's top-level value.
    pub fn to_value(&self) -> Option<JsonValue<'_>> {
        let statement_node = first_syntax_child(to_tree(&self.syntax_root).root_node())?;
        Some(JsonValue {
            node: unwrap_parentheses(first_syntax_child(statement_node)?),
            text: self.syntax_root.source(),
        })
    }
}

impl<'document> JsonValue<'document> {
    /// Says whether the value is an object.
    pub fn is_object(self) -> bool {
        self.node.kind() == "object"
    }

    /// Lists an object's keys in file order. Returns an empty list for any other value.
    pub fn list_entries(self) -> Vec<JsonEntry<'document>> {
        if !self.is_object() {
            return Vec::new();
        }

        // keep the pairs whose key is readable
        let mut cursor = self.node.walk();
        self.node
            .named_children(&mut cursor)
            .filter_map(|pair_node| {
                let key_node = pair_node.child_by_field_name("key")?;
                Some(JsonEntry {
                    key: self.with_node(key_node).to_string_value()?,
                    line: to_line(key_node),
                    value: self.with_node(pair_node.child_by_field_name("value")?),
                })
            })
            .collect()
    }

    /// Returns the value of an object's key. The last of several equal keys wins, as in JavaScript's JSON.parse.
    pub fn get(self, key: &str) -> Option<Self> {
        self.list_entries()
            .into_iter()
            .rev()
            .find(|entry| entry.key == key)
            .map(|entry| entry.value)
    }

    /// Lists an array's values. Returns an empty list for any other value.
    pub fn list_array_values(self) -> Vec<Self> {
        if self.node.kind() != "array" {
            return Vec::new();
        }

        // leave out a comment in a settings file
        list_syntax_children(self.node)
            .into_iter()
            .map(|array_value_node| self.with_node(array_value_node))
            .collect()
    }

    /// Returns a string value without its quotes and escapes.
    pub fn to_string_value(self) -> Option<String> {
        if self.node.kind() != "string" {
            return None;
        }
        serde_json::from_str(to_text(self.node, self.text)).ok()
    }

    /// Lists a string or the strings of an array.
    pub fn list_strings(self) -> Vec<String> {
        self.to_string_value().map_or_else(
            || {
                self.list_array_values()
                    .into_iter()
                    .filter_map(Self::to_string_value)
                    .collect()
            },
            |text| vec![text],
        )
    }

    /// Returns another value of the same document.
    fn with_node(self, node: Node<'document>) -> Self {
        Self { node, text: self.text }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_keys_with_their_lines() {
        let document = JsonDocument::parse("{\n  \"name\": \"a\\u002fb\",\n  \"files\": [\"dist\", 1],\n}").unwrap();
        let entries = document.to_value().unwrap().list_entries();
        assert_eq!(
            entries
                .iter()
                .map(|entry| (entry.key.as_str(), entry.line))
                .collect::<Vec<_>>(),
            [("name", 2), ("files", 3)]
        );
        assert_eq!(entries[0].value.to_string_value().as_deref(), Some("a/b"));
        assert_eq!(entries[1].value.list_strings(), ["dist"]);
    }

    #[test]
    fn accepts_comments_and_refuses_broken_syntax() {
        let document = JsonDocument::parse("// settings\n{ /* paths */ \"paths\": {} }").unwrap();
        assert!(document.to_value().unwrap().get("paths").is_some());
        assert!(JsonDocument::parse("{ \"name\": ").is_none());
        assert!(JsonDocument::parse("").is_none_or(|document| document.to_value().is_none()));
    }
}
