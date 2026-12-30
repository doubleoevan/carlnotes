//! Reads the values of a manifest's expressions.

use std::collections::HashMap;

use tree_sitter::Node;

use crate::package_manifests::swift_package::manifest_code::{DEPTH_LIMIT, ManifestCode};
use crate::package_manifests::swift_package::manifest_nodes::{
    child_of_kind, closure_parameter, last_named_child, last_word, suffix_name,
};
use crate::package_manifests::swift_package::manifest_values::{
    ManifestCall, ManifestValue, add_member_value, change_text,
};

impl<'text, 'tree> ManifestCode<'text, 'tree> {
    /// Reads the value of an expression.
    pub(super) fn evaluate(&mut self, expression: Node<'tree>) -> ManifestValue {
        if self.depth > DEPTH_LIMIT || !self.take_steps(1) {
            self.has_stopped = true;
            return ManifestValue::Unknown;
        }

        // go one level deeper for the parts of the expression
        self.depth += 1;
        let value = self.evaluate_kind(expression);
        self.depth -= 1;
        value
    }

    /// Reads the value of an expression by its kind.
    pub(super) fn evaluate_kind(&mut self, expression: Node<'tree>) -> ManifestValue {
        let mut cursor = expression.walk();
        match expression.kind() {
            "line_string_literal" | "multi_line_string_literal" | "raw_string_literal" => {
                self.evaluate_text(expression)
            }
            "integer_literal" | "boolean_literal" => ManifestValue::Text(self.text_of(expression).to_owned()),

            // read every item of a list
            "array_literal" => {
                let items = expression
                    .named_children(&mut cursor)
                    .filter(|item| !item.is_extra())
                    .collect::<Vec<_>>();
                ManifestValue::List(items.into_iter().map(|item| self.evaluate(item)).collect())
            }
            "simple_identifier" | "self_expression" => self.known_value(self.text_of(expression)),
            "prefix_expression" => self.evaluate_member(expression),
            "navigation_expression" => self.evaluate_property(expression),
            "call_expression" => self.evaluate_call(expression),

            // join texts and lists
            "additive_expression" => {
                let parts: Vec<Node<'tree>> = expression.named_children(&mut cursor).collect();
                let mut values = parts.into_iter().map(|part| self.evaluate(part));

                // add the later parts to the first one
                let mut sum = values.next().unwrap_or(ManifestValue::Unknown);
                for value in values {
                    add_member_value(&mut sum, value);
                }
                sum
            }

            // read `isServer ? first : second`
            "ternary_expression" => {
                let parts: Vec<Node<'tree>> = expression.named_children(&mut cursor).collect();
                let [condition, first_choice, second_choice] = parts[..] else {
                    return ManifestValue::Unknown;
                };

                // take the value that the manifest itself decides on
                match self.truth_of(condition) {
                    Some(true) => self.evaluate(first_choice),
                    Some(false) => self.evaluate(second_choice),
                    // both values count if only a run could decide it
                    None => self.evaluate(first_choice).or(self.evaluate(second_choice)),
                }
            }
            // the second value stands for a first one that is nothing
            "nil_coalescing_expression" => {
                let parts: Vec<Node<'tree>> = expression.named_children(&mut cursor).collect();
                let [first_node, second_node] = parts[..] else {
                    return ManifestValue::Unknown;
                };

                // a value that is not known can be there or not
                match self.evaluate(first_node) {
                    ManifestValue::Nothing => self.evaluate(second_node),
                    ManifestValue::Unknown => self.evaluate(second_node).or(ManifestValue::Unknown),
                    first_value => first_value,
                }
            }

            // `..<` leaves its upper bound out, and `...` holds it
            "nil_literal" => ManifestValue::Nothing,
            "range_expression" => {
                let bounds: Vec<Node<'tree>> = expression.named_children(&mut cursor).collect();
                let [lower_node, upper_node] = bounds[..] else {
                    return ManifestValue::Unknown;
                };

                // read the sign between the bounds
                let is_closed = !self.source_text[lower_node.end_byte()..upper_node.start_byte()].contains('<');
                let lower_bound = self.evaluate(lower_node);
                ManifestValue::Range(Box::new(lower_bound), Box::new(self.evaluate(upper_node)), is_closed)
            }
            // these hold one value that is the whole value
            "as_expression" | "tuple_expression" | "try_expression" | "await_expression" => expression
                .named_children(&mut cursor)
                .find(|child| !matches!(child.kind(), "as_operator" | "try_operator"))
                .map_or(ManifestValue::Unknown, |inner_node| self.evaluate(inner_node)),
            _ => ManifestValue::Unknown,
        }
    }

    /// Reads a text and puts the known values into its `\(…)` parts.
    pub(super) fn evaluate_text(&mut self, literal: Node<'tree>) -> ManifestValue {
        let mut text = String::new();
        let mut cursor = literal.walk();
        for part in literal.named_children(&mut cursor) {
            match part.kind() {
                "line_str_text" | "multi_line_str_text" | "raw_str_part" | "raw_str_end_part" => {
                    text.push_str(self.text_of(part).trim_matches(['#', '"']));
                }

                // write the character that an escape stands for
                "str_escaped_char" => text.push_str(match self.text_of(part) {
                    "\\n" => "\n",
                    "\\t" => "\t",
                    escaped_text => escaped_text.trim_start_matches('\\'),
                }),

                // a part with no known value makes the whole text unknown
                "interpolated_expression" => {
                    let inner_node = last_named_child(part);
                    let Some(inner_text) = inner_node.and_then(|inner_node| self.evaluate(inner_node).to_text()) else {
                        return ManifestValue::Unknown;
                    };

                    // add the text to what stands before it
                    if !self.take_steps(1 + inner_text.len() / 64)
                        || text.len() + inner_text.len()
                            > self
                                .source_text
                                .len()
                                .saturating_mul(crate::syntax_tree::BUILT_TEXT_RATIO)
                    // Stop before expanding a large interpolation.
                    {
                        return ManifestValue::Unknown;
                    }
                    // Append the validated fragment.
                    text.push_str(&inner_text);
                }
                _ => {}
            }
        }
        ManifestValue::Text(text)
    }

    /// Reads a call: one of the manifest's own language, a helper of the file or a method of a list.
    pub(super) fn evaluate_call(&mut self, call: Node<'tree>) -> ManifestValue {
        let Some(callee) = call.named_child(0) else {
            return ManifestValue::Unknown;
        };
        // `list[0]` is written like a call
        if child_of_kind(call, "call_suffix").is_some_and(|suffix| self.text_of(suffix).starts_with('[')) {
            return ManifestValue::Unknown;
        }
        match callee.kind() {
            // `{ … }()` runs a closure where it stands
            "lambda_literal" => return self.evaluate_body(callee),
            "simple_identifier" => return self.evaluate_named_call(callee, call),
            "prefix_expression" if self.text_of(callee).starts_with('.') => {
                return child_of_kind(callee, "simple_identifier").map_or(ManifestValue::Unknown, |name_node| {
                    self.evaluate_named_call(name_node, call)
                });
            }
            "navigation_expression" => {}
            _ => return ManifestValue::Unknown,
        }

        // read `receiver.name(…)`
        let (Some(receiver), Some(name_node)) = (callee.named_child(0), suffix_name(callee)) else {
            return ManifestValue::Unknown;
        };
        if self.is_type_name(receiver) {
            return match self.evaluate_named_call(name_node, call) {
                // `Package.init(…)` is `Package(…)`
                ManifestValue::Call(mut call) if call.name == "init" => {
                    call.name = last_word(self.text_of(receiver)).to_owned();
                    ManifestValue::Call(call)
                }
                value => value,
            };
        }

        // read the methods of lists and texts that a manifest uses
        let receiver_value = self.evaluate(receiver);
        match self.text_of(name_node) {
            "map" | "flatMap" | "compactMap" => self.run_closure_for_items(call, &receiver_value),
            "filter" | "sorted" | "reversed" | "shuffled" => receiver_value,
            "lowercased" => change_text(&receiver_value, str::to_lowercase),
            "uppercased" => change_text(&receiver_value, str::to_uppercase),
            // a method of a type that the manifest declares sees the values that the type holds
            method_name => match &receiver_value {
                ManifestValue::Call(receiver_call) => {
                    let arguments = self.evaluate_arguments(call);
                    match self.fitting_helper(method_name, &arguments) {
                        Some(helper_function) => self.call_helper(helper_function, arguments, Some(receiver_call)).0,
                        None => ManifestValue::Unknown,
                    }
                }
                _ => ManifestValue::Unknown,
            },
        }
    }

    /// Reads a call by the name of what it calls.
    pub(super) fn evaluate_named_call(&mut self, name_node: Node<'tree>, call: Node<'tree>) -> ManifestValue {
        let name = self.text_of(name_node);
        let arguments = self.evaluate_arguments(call);
        if let Some(helper_function) = self.fitting_helper(name, &arguments) {
            return self.call_helper(helper_function, arguments, None).0;
        }
        // a copy of a list is the list
        if matches!(name, "Array" | "Set" | "String") && arguments.len() == 1 {
            return arguments
                .into_iter()
                .next()
                .map_or(ManifestValue::Unknown, |(_, value)| value);
        }
        self.new_call(name, arguments, name_node)
    }

    /// Creates a call of the manifest's own language.
    pub(super) fn new_call(
        &mut self,
        name: &str,
        arguments: Vec<(Option<String>, ManifestValue)>,
        node: Node<'tree>,
    ) -> ManifestValue {
        let line = u32::try_from(node.start_position().row + 1).unwrap_or(u32::MAX);
        ManifestValue::Call(Box::new(ManifestCall::new(name.to_owned(), arguments, line)))
    }

    /// Reads the arguments of a call with their labels.
    pub(super) fn evaluate_arguments(&mut self, call: Node<'tree>) -> Vec<(Option<String>, ManifestValue)> {
        let argument_list =
            child_of_kind(call, "call_suffix").and_then(|suffix| child_of_kind(suffix, "value_arguments"));
        let Some(argument_list) = argument_list else {
            return Vec::new();
        };

        // keep each value beside its label
        let mut arguments = Vec::new();
        let mut cursor = argument_list.walk();
        for argument in argument_list.named_children(&mut cursor) {
            if argument.kind() != "value_argument" {
                continue;
            }

            // a trailing value has no label
            let label = child_of_kind(argument, "value_argument_label").map(|label| self.text_of(label).to_owned());
            if let Some(value_node) = last_named_child(argument) {
                arguments.push((label, self.evaluate(value_node)));
            }
        }
        arguments
    }

    /// Follows a closure, or a named helper, once for each item of a list and returns the list of its values.
    pub(super) fn run_closure_for_items(&mut self, call: Node<'tree>, list_value: &ManifestValue) -> ManifestValue {
        let Some(suffix) = child_of_kind(call, "call_suffix") else {
            return ManifestValue::Unknown;
        };

        // the closure stands behind the brackets or as the first argument
        let closure = child_of_kind(suffix, "lambda_literal").or_else(|| {
            let first_argument = child_of_kind(child_of_kind(suffix, "value_arguments")?, "value_argument")?;
            ["lambda_literal", "simple_identifier", "navigation_expression"]
                .into_iter()
                .find_map(|kind| child_of_kind(first_argument, kind))
        });

        // leave out a call with neither
        let Some(closure) = closure else {
            return ManifestValue::Unknown;
        };

        // make one value of each item
        let mut values = Vec::new();
        for item in list_value.list_items() {
            if !self.take_steps(1 + item.size()) {
                break;
            }
            // `\.name` names a member of each item
            if closure.kind() == "navigation_expression" {
                let member_name = suffix_name(closure).map_or("self", |name_node| self.text_of(name_node));
                values.push(match member_name {
                    "self" => item.clone(),
                    _ => self.member_of_value(item, member_name),
                });
                continue;
            }

            // a name stands for a helper of the file
            if closure.kind() == "simple_identifier" {
                let arguments = vec![(None, item.clone())];
                values.push(match self.fitting_helper(self.text_of(closure), &arguments) {
                    Some(helper_function) => self.call_helper(helper_function, arguments, None).0,
                    None => ManifestValue::Unknown,
                });
                continue;
            }

            // a closure sees the item under the name that it gives it, or as `$0`
            let item_name = closure_parameter(closure).map_or("$0", |name_node| self.text_of(name_node));
            self.scopes.push(HashMap::from([(item_name.to_owned(), item.clone())]));
            values.push(self.evaluate_body(closure));
            self.scopes.pop();
        }
        // `flatMap` opens the lists of its closure, and `map` of a list in a list is rare
        ManifestValue::List(values.iter().flat_map(ManifestValue::list_items).cloned().collect())
    }

    /// Finds the value of a name.
    pub(super) fn known_value(&mut self, name: &str) -> ManifestValue {
        let value = self.scopes.iter().rev().find_map(|scope| scope.get(name)).cloned();
        match value {
            Some(value) => {
                // Limit the size of repeated expansions.
                if self.take_steps(value.size()) {
                    value
                } else {
                    ManifestValue::Unknown
                }
            }

            // read a value that the file computes, or a member of the open type
            None => match self.computed_values.get(name).copied() {
                Some(computed_value) => self.declared_member(computed_value, None),
                None if name != "self" => match self.known_value("self") {
                    // inside a method, a name can be a member of the value that it belongs to
                    ManifestValue::Unknown => ManifestValue::Unknown,
                    own_value => self.member_of_value(&own_value, name),
                },
                None => ManifestValue::Unknown,
            },
        }
    }

    /// Says whether an expression is the name of a type, such as `Target.Dependency`.
    pub(super) fn is_type_name(&self, expression: Node<'tree>) -> bool {
        let text = self.text_of(expression);
        matches!(
            expression.kind(),
            "simple_identifier" | "navigation_expression" | "user_type"
        ) && text.split('.').all(|part| {
            part.starts_with(|character: char| character.is_ascii_uppercase())
                && part
                    .chars()
                    .all(|character| character.is_alphanumeric() || character == '_')
        })
    }
}
