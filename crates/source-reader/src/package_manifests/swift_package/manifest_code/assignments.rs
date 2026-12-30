//! Track changes to manifest variables and package members without executing Swift.

use super::ManifestCode;
use crate::package_manifests::swift_package::manifest_nodes::suffix_name;
use crate::package_manifests::swift_package::manifest_values::{ManifestValue, add_member_value, append_items};
use tree_sitter::Node;

impl<'text, 'tree> ManifestCode<'text, 'tree> {
    /// Follows `name = value` and `name += value`.
    pub(super) fn run_assignment(&mut self, assignment: Node<'tree>, is_conditional: bool) {
        let mut cursor = assignment.walk();
        let parts: Vec<Node<'tree>> = assignment.children(&mut cursor).collect();
        let (Some(target_node), Some(value_node)) = (parts.first(), parts.last()) else {
            return;
        };

        // Evaluate the right side before updating a name it might reference.
        let is_addition = parts.iter().any(|part| part.kind() == "+=");
        let value = self.evaluate(*value_node);
        // `_ = Package(…)` keeps the package without a name
        if self.text_of(*target_node) == "_" {
            if let Some(scope) = self.scopes.last_mut() {
                scope.insert("_".to_owned(), value);
            }
            return;
        }

        // change a value that the manifest knows
        let Some(changed_value) = self.changed_value(*target_node) else {
            return;
        };
        if is_addition {
            add_member_value(changed_value, value);
        } else {
            // keep both values if the condition is not known
            let earlier_value = std::mem::replace(changed_value, ManifestValue::Unknown);
            *changed_value = if is_conditional {
                earlier_value.or(value)
            } else {
                value
            };
        }
    }

    /// Follows a call that stands alone, such as `package.targets.append(…)`.
    pub(super) fn run_call(&mut self, call: Node<'tree>) {
        let Some((receiver, method_name)) = self.method_call(call) else {
            // Follow file helpers that update a package without a receiver.
            if let Some(name_node) = call.named_child(0).filter(|node| node.kind() == "simple_identifier") {
                self.evaluate_named_call(name_node, call);
            }
            return;
        };
        match method_name {
            "append" | "insert" => {
                let arguments = self.evaluate_arguments(call);
                let Some((label, value)) = arguments.into_iter().next() else {
                    return;
                };
                let Some(changed_value) = self.changed_value(receiver) else {
                    return;
                };

                // `append(contentsOf:)` adds the items of a list, and `append` adds one item
                if label.as_deref() == Some("contentsOf") {
                    add_member_value(changed_value, value);
                } else {
                    append_items(changed_value, vec![value]);
                }
            }

            // a closure can change a name of the code around it
            "forEach" => {
                let list_value = self.evaluate(receiver);
                self.run_closure_for_items(call, &list_value);
            }
            // a method of the file can change the package that it is called on
            _ => {
                let arguments = self.evaluate_arguments(call);
                let Some(helper_function) = self.fitting_helper(method_name, &arguments) else {
                    return;
                };

                // write back what the method made of its own value
                let ManifestValue::Call(receiver_call) = self.evaluate(receiver) else {
                    return;
                };
                let (_, changed_receiver) = self.call_helper(helper_function, arguments, Some(&receiver_call));

                // put the changed copy in the place of the value
                if let (Some(changed_receiver), Some(value)) = (changed_receiver, self.changed_value(receiver)) {
                    *value = changed_receiver;
                }
            }
        }
    }

    /// Finds the value that a statement changes, such as `package.targets`.
    pub(super) fn changed_value(&mut self, target_node: Node<'tree>) -> Option<&mut ManifestValue> {
        let mut path: Vec<&'text str> = Vec::new();
        let mut node = target_node;
        loop {
            match node.kind() {
                "directly_assignable_expression" => node = node.named_child(0)?,
                "navigation_expression" => {
                    path.push(self.text_of(suffix_name(node)?));
                    node = node.named_child(0)?;
                }
                "simple_identifier" | "self_expression" => {
                    path.push(self.text_of(node));
                    break;
                }
                _ => return None,
            }
        }
        // inside a method, `targets` alone means `self.targets`
        let is_known = |name: &str| self.scopes.iter().any(|scope| scope.contains_key(name));

        // start at the first name of the path
        let mut name = path.pop()?;
        if !is_known(name) && is_known("self") {
            path.push(name);
            name = "self";
        }

        // go from the innermost scope along the labels of the path
        let mut value = self.scopes.iter_mut().rev().find_map(|scope| scope.get_mut(name))?;
        while let Some(label) = path.pop() {
            value = match value {
                ManifestValue::Call(call) => call.list_of_label(label),
                _ => return None,
            };
        }
        Some(value)
    }
}
