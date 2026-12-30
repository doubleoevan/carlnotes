//! Finds the members and helpers that a manifest declares, and reads what they give back.

use std::collections::HashMap;

use tree_sitter::Node;

use crate::package_manifests::swift_package::manifest_code::ManifestCode;
use crate::package_manifests::swift_package::manifest_nodes::{
    child_of_kind, declared_value, only_statement, suffix_name,
};
use crate::package_manifests::swift_package::manifest_values::{ManifestCall, ManifestValue};

impl<'text, 'tree> ManifestCode<'text, 'tree> {
    /// Reads `.name`: a constant that the file adds to a type, or a word of the manifest's own language.
    pub(super) fn evaluate_member(&mut self, expression: Node<'tree>) -> ManifestValue {
        let Some(name_node) = child_of_kind(expression, "simple_identifier") else {
            return ManifestValue::Unknown;
        };

        // leave out a name with an owner, which `evaluate_property` reads
        if !self.text_of(expression).starts_with('.') {
            return ManifestValue::Unknown;
        }
        self.named_member(name_node)
    }

    /// Reads a member by its name.
    pub(super) fn named_member(&mut self, name_node: Node<'tree>) -> ManifestValue {
        let name = self.text_of(name_node);
        match self.type_members.get(name).cloned() {
            Some(members) => self.declared_members(&members, None),
            None => self.new_call(name, Vec::new(), name_node),
        }
    }

    /// Reads the values of all members with one name. The place where the name stands takes the value that fits: a
    /// list of targets takes a target, and a name takes a text.
    pub(super) fn declared_members(
        &mut self,
        members: &[Node<'tree>],
        own_value: Option<&ManifestCall>,
    ) -> ManifestValue {
        let mut values: Vec<ManifestValue> = Vec::new();
        for member in members {
            values.push(self.declared_member(*member, own_value));
        }

        // one member stands for its own value
        if values.len() == 1 {
            return values.remove(0);
        }
        // the members that are being read have no value of their own yet
        values.retain(|value| !matches!(value, ManifestValue::Unknown));
        ManifestValue::OneOf(values)
    }

    /// Reads the value of a member: the one behind its sign, or what its body returns.
    pub(super) fn declared_member(&mut self, member: Node<'tree>, own_value: Option<&ManifestCall>) -> ManifestValue {
        // a member that needs itself has no value
        if self.open_helpers.contains(&member.id()) {
            return ManifestValue::Unknown;
        }
        self.open_helpers.push(member.id());

        // read the value behind the sign, or follow the body
        let value = match (declared_value(member), child_of_kind(member, "computed_property")) {
            (Some(value_node), _) => self.with_own_scope(scope_of(own_value), |code| code.evaluate(value_node)),
            (None, Some(computed_property)) => {
                self.with_own_scope(scope_of(own_value), |code| code.evaluate_body(computed_property))
            }
            (None, None) => ManifestValue::Unknown,
        };
        self.open_helpers.pop();
        value
    }

    /// Reads `receiver.name`: an argument of a known call, such as `package.name`, or a member of a type.
    pub(super) fn evaluate_property(&mut self, expression: Node<'tree>) -> ManifestValue {
        let (Some(receiver), Some(name_node)) = (expression.named_child(0), suffix_name(expression)) else {
            return ManifestValue::Unknown;
        };
        if self.is_type_name(receiver) {
            return self.named_member(name_node);
        }

        // read the value before the dot
        let receiver_value = self.evaluate(receiver);
        self.member_of_value(&receiver_value, self.text_of(name_node))
    }

    /// Reads one member of a known value.
    pub(super) fn member_of_value(&mut self, value: &ManifestValue, name: &str) -> ManifestValue {
        match value {
            // an enum's entry has a text
            ManifestValue::Call(call) if name == "rawValue" && call.arguments().next().is_none() => {
                self.enum_text(&call.name)
            }

            // an argument of the call hides a member of its type
            ManifestValue::Call(call) => match (call.value(name), self.type_members.get(name).cloned()) {
                (Some(argument), _) => argument.clone(),
                (None, Some(members)) => self.declared_members(&members, Some(call)),
                (None, None) => ManifestValue::Unknown,
            },

            // read the member of each value that is possible
            ManifestValue::OneOf(values) => {
                ManifestValue::OneOf(values.iter().map(|value| self.member_of_value(value, name)).collect())
            }
            _ => ManifestValue::Unknown,
        }
    }

    /// Returns the text of an enum's entry: the one behind its sign, or its name.
    pub(super) fn enum_text(&self, entry_name: &str) -> ManifestValue {
        let Some(entry) = self.enum_entries.get(entry_name).copied() else {
            return ManifestValue::Unknown;
        };

        // go to the part behind the entry's name
        let mut cursor = entry.walk();
        let mut parts = entry
            .named_children(&mut cursor)
            .skip_while(|part| self.text_of(*part) != entry_name)
            .skip(1);

        // take the literal behind the name
        match parts.next() {
            Some(literal) if literal.kind() == "line_string_literal" => {
                ManifestValue::Text(self.text_of(literal).trim_matches('"').to_owned())
            }
            _ => ManifestValue::Text(entry_name.to_owned()),
        }
    }

    /// Follows code that sees the names of the file and those given, but not those of the code around the call.
    pub(super) fn with_own_scope<T>(
        &mut self,
        scope: HashMap<String, ManifestValue>,
        follow: impl FnOnce(&mut Self) -> T,
    ) -> T {
        let mut outer_scopes = std::mem::take(&mut self.scopes);
        let file_scope = outer_scopes.first_mut().map(std::mem::take).unwrap_or_default();

        // follow the code, and give the names of the file back to the scopes around it
        self.scopes = vec![file_scope, scope];
        let result = follow(self);
        if let (Some(outer_file_scope), Some(file_scope)) = (outer_scopes.first_mut(), self.scopes.first_mut()) {
            *outer_file_scope = std::mem::take(file_scope);
        }
        self.scopes = outer_scopes;
        result
    }

    /// Finds the helper that a call means. A helper can have the name of a word of the manifest's language, such as
    /// `target`. Then its labels tell the two apart, and inside the helper the word is always the language's own.
    pub(super) fn fitting_helper(
        &self,
        name: &str,
        arguments: &[(Option<String>, ManifestValue)],
    ) -> Option<Node<'tree>> {
        self.helper_functions
            .get(name)?
            .iter()
            .copied()
            .find(|helper_function| {
                // Skip recursive calls to an active helper.
                if self.open_helpers.contains(&helper_function.id()) {
                    return false;
                }
                // Match labels in declaration order. Only a default can fill a skipped parameter.
                let mut remaining = arguments.iter().peekable();
                let mut cursor = helper_function.walk();
                let mut needs_default = false;
                // Walk parameters in declaration order.
                for part in helper_function.children(&mut cursor) {
                    match part.kind() {
                        "parameter" => {
                            if needs_default {
                                return false;
                            }
                            // Compare the next argument label with the external parameter name.
                            let label = part
                                .named_child(0)
                                .map(|node| self.text_of(node))
                                .filter(|word| *word != "_");
                            // Require a default value for a skipped parameter.
                            needs_default = remaining
                                .next_if(|(argument, _)| argument.as_deref() == label)
                                .is_none();
                        }
                        "=" => needs_default = false,
                        _ => {}
                    }
                }
                !needs_default && remaining.next().is_none()
            })
    }

    /// Follows a helper function with the values of a call. A method also sees the value that it belongs to, and can
    /// change it. Returns what the helper gives back and that value.
    pub(super) fn call_helper(
        &mut self,
        function: Node<'tree>,
        arguments: Vec<(Option<String>, ManifestValue)>,
        own_value: Option<&ManifestCall>,
    ) -> (ManifestValue, Option<ManifestValue>) {
        let mut scope = scope_of(own_value);
        let mut waiting_arguments = arguments;
        let mut default_values = HashMap::new();

        // read the parameters with the default values that stand behind them
        let mut cursor = function.walk();
        let mut parameter_name: Option<String> = None;
        for part in function.children(&mut cursor) {
            if part.kind() == "parameter" {
                // the outer name is the label, and the inner one is the name in the body
                let mut name_cursor = part.walk();
                let names: Vec<&str> = part
                    .children(&mut name_cursor)
                    .take_while(|child| child.kind() != ":")
                    .filter(|child| child.kind() == "simple_identifier" || child.kind() == "wildcard_pattern")
                    .map(|child| self.text_of(child))
                    .collect();

                // give the inner name the argument with the outer one
                let (Some(outer_name), Some(inner_name)) = (names.first(), names.last()) else {
                    continue;
                };

                // look for the argument with that label
                let label = (*outer_name != "_").then(|| (*outer_name).to_owned());
                if let Some(index) = waiting_arguments
                    .iter()
                    .position(|(argument_label, _)| *argument_label == label)
                {
                    scope.insert((*inner_name).to_owned(), waiting_arguments.remove(index).1);
                }

                // keep the name for a default value
                parameter_name = Some((*inner_name).to_owned());
            } else if part.is_named() && !matches!(part.kind(), "function_body" | "modifiers" | "simple_identifier") {
                // a default value stands behind its parameter
                if let Some(parameter_name) = parameter_name.take() {
                    default_values.insert(parameter_name, part);
                }
            }
        }
        // only a parameter without an argument takes its default value
        default_values.retain(|name, _| !scope.contains_key(name));
        for (name, value_node) in default_values {
            scope.insert(name, self.evaluate(value_node));
        }
        let Some(body) = child_of_kind(function, "function_body") else {
            return (ManifestValue::Unknown, None);
        };

        self.open_helpers.push(function.id());

        // take the value of the body and what the method made of its own value
        let result = self.with_own_scope(scope, |code| {
            let value = code.evaluate_body(body);
            (
                value,
                code.scopes.get_mut(1).and_then(|own_scope| own_scope.remove("self")),
            )
        });
        self.open_helpers.pop();
        result
    }

    /// Follows a body and returns its value: what `return` gives back, or its only expression.
    pub(super) fn evaluate_body(&mut self, body: Node<'tree>) -> ManifestValue {
        let Some(block) = child_of_kind(body, "statements") else {
            return ManifestValue::Unknown;
        };
        // only a body with one statement gives back its value without a `return`
        let has_block_values = only_statement(block).is_some();
        let had_block_values = std::mem::replace(&mut self.has_block_values, has_block_values);

        // the names of the body end with it
        self.scopes.push(HashMap::new());
        let value = self.run_statements(block, false).unwrap_or(ManifestValue::Unknown);
        self.scopes.pop();
        self.has_block_values = had_block_values;
        value
    }
}

/// Creates the names that a method starts with: only the value that it belongs to.
fn scope_of(own_value: Option<&ManifestCall>) -> HashMap<String, ManifestValue> {
    own_value
        .map(|call| ("self".to_owned(), ManifestValue::Call(Box::new(call.clone()))))
        .into_iter()
        .collect()
}
