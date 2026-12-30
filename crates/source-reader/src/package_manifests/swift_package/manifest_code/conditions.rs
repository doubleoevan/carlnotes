//! Decides conditions that a manifest's own values decide. Only a run could tell the others, so both sides count.

use tree_sitter::Node;

use crate::package_manifests::swift_package::manifest_code::ManifestCode;
use crate::package_manifests::swift_package::manifest_nodes::{child_of_kind, last_named_child};
use crate::package_manifests::swift_package::manifest_values::ManifestValue;

impl<'text, 'tree> ManifestCode<'text, 'tree> {
    /// Follows an `if`: one side if the manifest itself decides it, and otherwise both.
    pub(super) fn run_condition(&mut self, statement: Node<'tree>) -> Option<ManifestValue> {
        let Some(is_true) = self.known_condition(statement) else {
            return self.run_parts(statement);
        };

        // list the blocks of both sides
        let mut cursor = statement.walk();
        let blocks: Vec<Node<'tree>> = statement
            .named_children(&mut cursor)
            .filter(|part| matches!(part.kind(), "statements" | "if_statement"))
            .collect();
        let has_first_block = child_of_kind(statement, "statements").is_some_and(|block| {
            // an empty first block has no node, so the block behind `else` would stand first
            !child_of_kind(statement, "else").is_some_and(|word| word.start_byte() < block.start_byte())
        });

        // take the block of the side that holds
        let block = match (is_true, has_first_block) {
            (true, true) | (false, false) => blocks.first(),
            (true, false) => None,
            (false, true) => blocks.get(1),
        }?;
        match block.kind() {
            "statements" => self.run_statements(*block, false),
            _ => self.run_statement(*block, false),
        }
    }

    /// Follows a `switch`: one case if the manifest itself names the value, and otherwise all.
    pub(super) fn run_switch(&mut self, statement: Node<'tree>) -> Option<ManifestValue> {
        let subject_word = statement
            .named_child(0)
            .and_then(|subject| self.evaluate(subject).to_word());
        let Some(subject_word) = subject_word else {
            return self.run_parts(statement);
        };

        // list the cases
        let mut cursor = statement.walk();
        let entries: Vec<Node<'tree>> = statement
            .named_children(&mut cursor)
            .filter(|part| part.kind() == "switch_entry")
            .collect();

        // look for the case with the word, and then for the default one
        let has_wanted_word = |entry: &&Node<'tree>| {
            let mut pattern_cursor = entry.walk();
            entry
                .named_children(&mut pattern_cursor)
                .any(|part| part.kind() == "switch_pattern" && self.text_of(part).trim_matches('"') == subject_word)
        };
        let is_default = |entry: &&Node<'tree>| child_of_kind(**entry, "default_keyword").is_some();

        // follow the code of the case that was found
        let entry = entries
            .iter()
            .find(has_wanted_word)
            .or_else(|| entries.iter().find(is_default))?;
        child_of_kind(*entry, "statements").and_then(|block| self.run_statements(block, false))
    }

    /// Says whether the condition of an `if`, a `guard` or a `? :` holds, if the manifest's own values decide it.
    pub(super) fn known_condition(&mut self, statement: Node<'tree>) -> Option<bool> {
        let mut cursor = statement.walk();
        let conditions: Vec<Node<'tree>> = statement
            .named_children(&mut cursor)
            .take_while(|part| !matches!(part.kind(), "statements" | "else"))
            .filter(|part| !part.is_extra())
            .collect();

        // several conditions, or one that binds a name, need a run
        match conditions[..] {
            [condition] => self.truth_of(condition),
            _ => None,
        }
    }

    /// Reads one condition: a comparison, `list.contains(…)`, `true`, `false` or a name for one of them.
    pub(super) fn truth_of(&mut self, condition: Node<'tree>) -> Option<bool> {
        match condition.kind() {
            "prefix_expression" if self.text_of(condition).starts_with('!') => {
                // Read negation without treating the operand as a positive flag.
                let operand =
                    condition.named_child(u32::try_from(condition.named_child_count().checked_sub(1)?).ok()?)?;
                if operand.kind() == "prefix_expression" {
                    return None;
                }
                match self.evaluate(operand).to_word()?.as_str() {
                    "true" => Some(false),
                    "false" => Some(true),
                    _ => None,
                }
            }
            "equality_expression" | "infix_expression" => {
                let (left_node, right_node) = (condition.named_child(0)?, last_named_child(condition)?);
                let sign = self
                    .source_text
                    .get(left_node.end_byte()..right_node.start_byte())?
                    .trim();

                // compare the words of both sides
                let left_word = self.evaluate(left_node).to_word()?;
                let right_word = self.evaluate(right_node).to_word()?;
                match sign {
                    "==" => Some(left_word == right_word),
                    "!=" => Some(left_word != right_word),
                    _ => None,
                }
            }
            "call_expression" => {
                let (receiver, method_name) = self.method_call(condition)?;
                if method_name != "contains" {
                    return None;
                }

                // a list with an unknown item can hold any word
                let list_value = self.evaluate(receiver);
                let words: Vec<String> = match &list_value {
                    ManifestValue::List(items) => items.iter().map(ManifestValue::to_word).collect::<Option<_>>()?,
                    _ => return None,
                };
                let searched_word = self.evaluate_arguments(condition).first()?.1.to_word()?;
                Some(words.contains(&searched_word))
            }
            _ => match self.evaluate(condition).to_word()?.as_str() {
                "true" => Some(true),
                "false" => Some(false),
                _ => None,
            },
        }
    }
}
