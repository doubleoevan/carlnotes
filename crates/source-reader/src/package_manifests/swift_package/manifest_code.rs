//! Follows the code of a manifest from its first statement to its last one. No part of it runs: a call that is not in
//! the manifest itself has no known value, and both sides of a condition count.

mod assignments;
mod conditions;
mod expressions;
mod members;

use std::collections::HashMap;

use tree_sitter::Node;

use crate::package_manifests::swift_package::manifest_nodes::{
    child_of_kind, declared_value, last_named_child, last_word, only_statement, property_name, suffix_name,
};
use crate::package_manifests::swift_package::manifest_values::{ManifestCall, ManifestValue, append_items};

/// Limits the work for one manifest, so that a small file with nested loops can't take minutes.
const STEP_LIMIT: usize = 300_000;
/// Limits how deep expressions, conditions and helper calls can stand in each other.
const DEPTH_LIMIT: usize = 200;
/// Limits how deep a helper can stand in the types and the blocks of the file.
const HELPER_DEPTH: usize = 4;

/// Holds what is known while the statements are followed.
pub struct ManifestCode<'text, 'tree> {
    /// Holds the manifest's text.
    source_text: &'text str,
    /// Holds the names of the file first and then those of each open helper, loop and closure.
    scopes: Vec<HashMap<String, ManifestValue>>,
    /// Holds the helper functions by name, also the static ones of an extension.
    helper_functions: HashMap<&'text str, Vec<Node<'tree>>>,
    /// Holds the constants and computed values of extensions and types by name. Several types can have the same one.
    type_members: HashMap<&'text str, Vec<Node<'tree>>>,
    /// Cache computed values by name for forward references.
    computed_values: HashMap<&'text str, Node<'tree>>,
    /// Holds the entries of the file's enums by name. An entry with no text of its own has its name as its text.
    enum_entries: HashMap<&'text str, Node<'tree>>,
    /// Lists the helpers that are being followed.
    open_helpers: Vec<usize>,
    /// Counts the steps that are left.
    remaining_steps: usize,
    /// Counts how deep the walk stands.
    depth: usize,
    /// Says whether the walk had to stop early.
    has_stopped: bool,
    /// Says whether the blocks of a condition stand for its value, as in `{ if isMac { [first] } else { [] } }`.
    has_block_values: bool,
}

impl<'text, 'tree> ManifestCode<'text, 'tree> {
    /// Starts with a manifest's text.
    pub fn new(source_text: &'text str) -> Self {
        Self {
            source_text,
            scopes: vec![HashMap::new()],
            helper_functions: HashMap::new(),
            type_members: HashMap::new(),
            computed_values: HashMap::new(),
            enum_entries: HashMap::new(),
            open_helpers: Vec::new(),
            remaining_steps: STEP_LIMIT,
            depth: 0,
            has_stopped: false,
            has_block_values: false,
        }
    }

    /// Follows the whole file.
    pub fn run_file(&mut self, root_node: Node<'tree>) {
        self.collect_helpers(root_node, 0);
        self.run_statements(root_node, false);
    }

    /// Says whether the limit ended the walk.
    pub fn has_unknown_parts(&self) -> bool {
        self.has_stopped
    }

    /// Takes the package that the statements leave. With two packages in the sides of a condition, their lists are
    /// joined.
    pub fn take_package(&mut self) -> Option<ManifestCall> {
        let file_names = self.scopes.first_mut()?;
        let mut package_calls: Vec<ManifestCall> = Vec::new();
        let named_first = file_names.remove("package").into_iter();
        let other_values: Vec<ManifestValue> = file_names.drain().map(|(_, value)| value).collect();

        // collect every call of `Package`, also the ones in both sides of a condition
        for value in named_first.chain(other_values) {
            let is_package =
                |item: &&ManifestValue| matches!(item, ManifestValue::Call(call) if call.name == "Package");

            // Keep the original calls intact for the second pass.
            for item in value.list_items().into_iter().filter(is_package) {
                if let ManifestValue::Call(call) = item {
                    package_calls.push((**call).clone());
                }
            }
        }

        // add the lists of the others to the first one
        let mut package_calls = package_calls.into_iter();
        let mut first_call = package_calls.next()?;
        for other_call in package_calls {
            for (label, value) in other_call.labeled_values() {
                if matches!(label, "dependencies" | "products" | "targets") {
                    append_items(
                        first_call.list_of_label(label),
                        value.list_items().into_iter().cloned().collect(),
                    );
                }
            }
        }
        Some(first_call)
    }

    /// Collect helper declarations before resolving their calls.
    fn collect_helpers(&mut self, node: Node<'tree>, depth: usize) {
        if depth > HELPER_DEPTH {
            return;
        }
        let mut cursor = node.walk();
        for child in node.named_children(&mut cursor) {
            match child.kind() {
                // Keep overloads with distinct argument labels.
                "function_declaration" => {
                    if let Some(name) = child_of_kind(child, "simple_identifier") {
                        self.helper_functions.entry(self.text_of(name)).or_default().push(child);
                    }
                }

                // keep a value that other code can name
                "property_declaration" => {
                    let Some(name) = property_name(child).map(|name| self.text_of(name)) else {
                        continue;
                    };
                    // a member of a type is found by its name after a dot, and a value of the file by its name alone
                    if depth > 0 {
                        self.type_members.entry(name).or_default().push(child);
                    } else if child_of_kind(child, "computed_property").is_some() {
                        self.computed_values.entry(name).or_insert(child);
                    }
                }

                // one line of an enum can declare several entries
                "enum_entry" => {
                    let mut entry_cursor = child.walk();
                    for name in child.named_children(&mut entry_cursor) {
                        if name.kind() == "simple_identifier" {
                            self.enum_entries.entry(self.text_of(name)).or_insert(child);
                        }
                    }
                }

                // look into a type, and into the branches of an `#if`
                "class_declaration" | "class_body" | "enum_class_body" => self.collect_helpers(child, depth + 1),
                "statements" => self.collect_helpers(child, depth),
                _ => {}
            }
        }
    }

    /// Follows the statements of a block. Returns the value that a `return` gives back.
    fn run_statements(&mut self, block: Node<'tree>, is_conditional: bool) -> Option<ManifestValue> {
        if self.has_block_values
            && let Some(value_node) = only_statement(block).filter(|statement| self.is_value(*statement))
        {
            return Some(self.evaluate(value_node));
        }

        // follow one statement after the other
        let mut returned_value: Option<ManifestValue> = None;
        let mut conditional_depth = 0usize;
        let mut cursor = block.walk();
        for statement in block.named_children(&mut cursor) {
            if !self.take_steps(1) {
                break;
            }

            // keep the value of each `return` that only a run could rule out
            if statement.kind() == "directive" {
                match self.text_of(statement).split_whitespace().next() {
                    Some("#if") => conditional_depth += 1,
                    Some("#endif") => conditional_depth = conditional_depth.saturating_sub(1),
                    _ => {}
                }
            }
            let statement_value = self.run_statement(statement, is_conditional || conditional_depth > 0);
            if let Some(statement_value) = statement_value {
                returned_value = Some(match returned_value {
                    Some(earlier_value) => earlier_value.or(statement_value),
                    None => statement_value,
                });
            }
            // nothing behind a return runs
            if conditional_depth == 0
                && (statement.kind() == "control_transfer_statement"
                    || statement.kind() == "guard_statement" && returned_value.is_some())
            {
                break;
            }
        }
        // Keep the value common to every possible branch.
        returned_value
    }

    /// Follows one statement. Returns the value of a `return` in it.
    fn run_statement(&mut self, statement: Node<'tree>, is_conditional: bool) -> Option<ManifestValue> {
        if self.depth > DEPTH_LIMIT {
            self.has_stopped = true;
            return None;
        }
        self.depth += 1;

        // the first three change a name, and the others can give back a value
        let returned_value = match statement.kind() {
            "property_declaration" => {
                self.run_declaration(statement);
                None
            }

            // an assignment in a condition can leave the earlier value in place
            "assignment" => {
                self.run_assignment(statement, is_conditional);
                None
            }
            "call_expression" => {
                self.run_call(statement);
                None
            }

            // a statement that holds others gives back what they return
            "for_statement" => self.run_loop(statement),
            "control_transfer_statement" => last_named_child(statement).map(|value| self.evaluate(value)),
            "if_statement" => self.run_condition(statement),
            "switch_statement" => self.run_switch(statement),
            "guard_statement" if self.known_condition(statement) == Some(false) => {
                child_of_kind(statement, "statements").and_then(|block| self.run_statements(block, false))
            }
            "do_statement" | "catch_block" | "switch_entry" => self.run_parts(statement),
            _ => None,
        };
        self.depth -= 1;
        returned_value
    }

    /// Follow every possible branch of the statement.
    fn run_parts(&mut self, statement: Node<'tree>) -> Option<ManifestValue> {
        let mut returned_value: Option<ManifestValue> = None;
        let mut cursor = statement.walk();
        for part in statement.named_children(&mut cursor) {
            let part_value = match part.kind() {
                "statements" => self.run_statements(part, true),
                "if_statement" | "switch_entry" | "catch_block" => self.run_statement(part, true),
                _ => None,
            };

            // join the values of the blocks
            returned_value = match (returned_value, part_value) {
                (Some(earlier_value), Some(part_value)) => Some(earlier_value.or(part_value)),
                (earlier_value, part_value) => earlier_value.or(part_value),
            };
        }
        returned_value
    }

    /// Follows `let name = value`. A name that both sides of an `#if` declare keeps both values.
    fn run_declaration(&mut self, declaration: Node<'tree>) {
        if child_of_kind(declaration, "computed_property").is_some() {
            return;
        }
        let Some(name_node) = child_of_kind(declaration, "pattern") else {
            return;
        };

        // read the value and the type
        let name = self.text_of(name_node).to_owned();
        let value = declared_value(declaration).map_or(ManifestValue::Unknown, |value_node| self.evaluate(value_node));
        // the type before the sign names what `.init(…)` creates
        let type_name = child_of_kind(declaration, "type_annotation")
            .and_then(|annotation| child_of_kind(annotation, "user_type"))
            .map(|user_type| self.text_of(user_type));
        let value = match (value, type_name) {
            (ManifestValue::Call(mut call), Some(type_name)) if call.name == "init" => {
                call.name = last_word(type_name).to_owned();
                ManifestValue::Call(call)
            }
            (value, _) => value,
        };

        // keep the value under its name
        if let Some(scope) = self.scopes.last_mut() {
            let value = match scope.remove(&name) {
                Some(earlier_value) => earlier_value.or(value),
                None => value,
            };
            scope.insert(name, value);
        }
    }

    /// Follows the body of a loop once for each element of a known list.
    fn run_loop(&mut self, loop_node: Node<'tree>) -> Option<ManifestValue> {
        let mut cursor = loop_node.walk();
        let parts: Vec<Node<'tree>> = loop_node.named_children(&mut cursor).collect();
        let name_node = parts
            .iter()
            .find(|part| part.kind() == "pattern")
            .and_then(|pattern| child_of_kind(*pattern, "simple_identifier"));

        // the list is the one part that is no name, no type, no condition and no body
        let list_node = parts.iter().find(|part| {
            !matches!(
                part.kind(),
                "pattern" | "type_annotation" | "where_clause" | "statements"
            )
        })?;
        let body = parts.iter().find(|part| part.kind() == "statements")?;

        // give the name each element in turn
        let list_value = self.evaluate(*list_node);
        let mut returned_value = None;
        for (index, item) in list_value.list_items().into_iter().enumerate() {
            if !self.take_steps(1 + item.size()) {
                break;
            }

            // name the element for the body
            let mut scope = HashMap::new();
            if let Some(name_node) = name_node {
                scope.insert(self.text_of(name_node).to_owned(), item.clone());
            }

            // follow the body with the names of this round
            self.scopes.push(scope);
            returned_value = self.run_statements(*body, true).or(returned_value);
            let Some(mut locals) = self.scopes.pop() else {
                break;
            };
            // SwiftPM targets are classes. Preserve mutations through a direct loop binding.
            if let Some(name_node) = name_node
                && let ManifestValue::Call(original) = item
                && matches!(
                    original.name.as_str(),
                    "target"
                        | "testTarget"
                        | "executableTarget"
                        | "macro"
                        | "plugin"
                        | "binaryTarget"
                        | "systemLibrary"
                )
                && let Some(updated) = locals.remove(self.text_of(name_node))
                && let Some(ManifestValue::List(items)) = self.changed_value(*list_node)
                && let Some(bound) = items.get_mut(index)
            {
                *bound = updated;
            }
        }
        // Return a result only when this helper supplied one.
        returned_value
    }

    /// Splits `receiver.name(…)`.
    fn method_call(&self, call: Node<'tree>) -> Option<(Node<'tree>, &'text str)> {
        let callee = call
            .named_child(0)
            .filter(|callee| callee.kind() == "navigation_expression")?;
        Some((callee.named_child(0)?, self.text_of(suffix_name(callee)?)))
    }

    /// Says whether a statement stands for a value. A call that changes a list doesn't.
    fn is_value(&self, statement: Node<'tree>) -> bool {
        match statement.kind() {
            "simple_identifier" => true,
            "call_expression" => !self
                .method_call(statement)
                .is_some_and(|(_, method_name)| matches!(method_name, "append" | "insert" | "forEach")),
            kind => kind.ends_with("_expression") || kind.ends_with("_literal"),
        }
    }

    /// Returns the text of a node.
    fn text_of(&self, node: Node<'tree>) -> &'text str {
        self.source_text.get(node.byte_range()).unwrap_or_default()
    }

    /// Takes steps from the limit. Says no once nothing is left.
    fn take_steps(&mut self, step_count: usize) -> bool {
        self.remaining_steps = self.remaining_steps.saturating_sub(step_count);
        if self.remaining_steps == 0 {
            self.has_stopped = true;
        }
        !self.has_stopped
    }
}
