//! Reads a call and a path outside a call and lists what the call or the path uses.
//! Checks the operation that a call names and remembers what the call does with a closure and with a named value.

use tree_sitter::Node;

use super::expressions::{to_called_node, unwrap_value};
use super::names::{self, BindingKind, ValueOrigin};
use super::operations::Operation;
use super::path_resolution::PathPosition;
use super::{ClosureKind, ClosureRole, Reader, grammar_fields};
use crate::syntax_tree::{MAXIMUM_VALUE_BYTES, to_line, to_text};

/// Lists what an iterator or a stream starts with.
const ITERATOR_SOURCES: [&str; 8] = [
    ".iter()",
    ".into_iter()",
    ".iter_mut()",
    "stream::iter(",
    ".par_iter()",
    ".into_par_iter()",
    ".chunks(",
    ".drain(",
];

impl Reader<'_> {
    /// Reads a call: a path call names an item or a crate's function, a method call names an operation on a value.
    pub(super) fn read_call(&mut self, node: Node<'_>) {
        let Some(called_node) = to_called_node(node) else {
            return;
        };
        if self.should_read_packages {
            *self.call_counts.entry(to_line(node)).or_default() += 1;
        }
        match called_node.kind() {
            "identifier" | "scoped_identifier" => self.read_path_call(node, called_node),
            "field_expression" => self.read_method_call(node, called_node),
            _ => {}
        }
    }

    /// Reads a call to a path: lists what the path uses and checks the operation that the path names.
    fn read_path_call(&mut self, node: Node<'_>, path_node: Node<'_>) {
        let Some((path_segments, resolved_path)) =
            self.resolve_and_note_path(path_node, to_line(node), PathPosition::Call)
        else {
            return;
        };
        self.last_path_start_byte = Some(path_node.start_byte());

        // a closure for a blocking thread is no async code
        let function_name = path_segments.last().copied().unwrap_or_default();
        let is_thread_start =
            function_name == "spawn" && names::has_path_prefix(&resolved_path.qualified_path, "std::thread");
        let closure_kind = if is_thread_start || matches!(function_name, "spawn_blocking" | "block_in_place") {
            ClosureKind::Offloaded
        } else {
            ClosureKind::Plain
        };

        // a closure of the call takes a value of the type that the path names, as `Python::with_gil(|py| ...)` does
        let arguments_node = node.child_by_field_id(*grammar_fields::ARGUMENTS);
        self.note_closures(arguments_node, closure_kind, self.to_value_origin(node));

        // check the function or the type that the path names
        let type_name = path_segments
            .len()
            .checked_sub(2)
            .map(|type_index| path_segments[type_index]);
        self.check_operation(&Operation {
            type_name,
            qualified_path: Some(&resolved_path.qualified_path),
            arguments_node,
            ..Operation::new(node, to_line(node), function_name)
        });
    }

    /// Reads a call to a method: checks the operation on the value that the receiver comes from.
    fn read_method_call(&mut self, node: Node<'_>, field_node: Node<'_>) {
        let (Some(name_node), Some(receiver_node)) = (
            field_node.child_by_field_id(*grammar_fields::FIELD),
            field_node.child_by_field_id(*grammar_fields::VALUE),
        ) else {
            return;
        };
        let method_name = to_text(name_node, self.source_text);
        let line = to_line(name_node);
        let arguments_node = node.child_by_field_id(*grammar_fields::ARGUMENTS);
        let receiver_origin = self.to_value_origin(receiver_node);

        // list what the call says about its file and about the value that it changes
        self.add_method_call_site(receiver_node, method_name, line);
        self.note_route(method_name, arguments_node, line);
        self.note_method_change(receiver_node, method_name, arguments_node);

        // a closure runs once for each item of an iterator and off the executor on a blocking thread
        let closure_kind = if self.is_iterator_method(method_name, receiver_node) {
            ClosureKind::Iterator
        } else if matches!(method_name, "spawn_blocking" | "block_in_place") {
            ClosureKind::Offloaded
        } else {
            ClosureKind::Plain
        };
        self.note_closures(arguments_node, closure_kind, receiver_origin.clone());

        // check the method as an operation on the value that the receiver comes from
        self.check_operation(&Operation {
            receiver_origin: receiver_origin.as_ref(),
            receiver_node: Some(receiver_node),
            arguments_node,
            ..Operation::new(node, line, method_name)
        });
    }

    /// Remembers what a call does with each closure that it is given.
    fn note_closures(
        &mut self,
        arguments_node: Option<Node<'_>>,
        closure_kind: ClosureKind,
        argument_origin: Option<ValueOrigin>,
    ) {
        let Some(arguments_node) = arguments_node else {
            return;
        };
        if closure_kind == ClosureKind::Plain && argument_origin.is_none() {
            return;
        }

        // give each closure among the arguments its role
        let mut cursor = arguments_node.walk();
        for argument_node in arguments_node.named_children(&mut cursor) {
            if argument_node.kind() == "closure_expression" {
                let closure_role = ClosureRole {
                    closure_kind,
                    argument_origin: argument_origin.clone(),
                };
                self.closure_roles_by_node_id.insert(argument_node.id(), closure_role);
            }
        }
    }

    /// Lists a method call on a value of a declared crate as a use of that crate.
    fn add_method_call_site(&mut self, receiver_node: Node<'_>, method_name: &str, line: usize) {
        if !self.should_read_packages || self.is_in_skipped_test() {
            return;
        }

        // read a receiver that is one name
        let source_text = self.source_text;
        let value_node = unwrap_value(receiver_node);
        if value_node.kind() != "identifier" {
            return;
        }

        // find the declared crate that the name's value comes from
        let symbol_name = to_text(value_node, source_text);
        let Some(receiver_binding) = self.lookup_name(symbol_name) else {
            return;
        };
        let is_value = matches!(
            receiver_binding.binding_kind,
            BindingKind::Variable | BindingKind::LocalValue
        );
        let Some(package_name) = receiver_binding.package_name.clone().filter(|_| is_value) else {
            return;
        };

        // name the use by the path of the value's type and the method
        let qualified_path = format!("{}::{method_name}", receiver_binding.qualified_path);
        self.add_call_site(&package_name, symbol_name, &qualified_path, line);
    }

    /// Lists a router's `route` call with a literal path as a route.
    fn note_route(&mut self, method_name: &str, arguments_node: Option<Node<'_>>, line: usize) {
        // a route's path is a text that starts with a slash
        let first_argument = arguments_node.and_then(|arguments_node| arguments_node.named_child(0));
        let is_route_path = first_argument
            .filter(|argument_node| argument_node.kind() == "string_literal")
            .is_some_and(|argument_node| to_text(argument_node, self.source_text).starts_with("\"/"));
        if method_name == "route" && is_route_path && !self.is_in_skipped_test() {
            self.file_reading.source_file.routes.push(line);
        }
    }

    /// Says whether a method's closure runs once for each item of an iterator or a stream.
    fn is_iterator_method(&self, method_name: &str, receiver_node: Node<'_>) -> bool {
        match method_name {
            "for_each"
            | "try_for_each"
            | "for_each_concurrent"
            | "try_for_each_concurrent"
            | "filter_map"
            | "flat_map"
            | "fold"
            | "try_fold" => true,
            // an `Option` and a future have these methods too, so the receiver has to start as an iterator
            "map" | "then" | "and_then" | "filter" | "map_ok" | "inspect" | "any" | "all" | "find" | "find_map"
            | "position" | "take_while" | "skip_while" => {
                let receiver_text = to_text(receiver_node, self.source_text);
                let is_short = receiver_text.len() <= MAXIMUM_VALUE_BYTES;
                is_short
                    && ITERATOR_SOURCES
                        .iter()
                        .any(|iterator_source| receiver_text.contains(iterator_source))
            }
            _ => false,
        }
    }

    /// Reads a path outside a call as an import. The shorter paths inside a path are not read again.
    pub(super) fn read_path(&mut self, node: Node<'_>) {
        if self.last_path_start_byte == Some(node.start_byte()) {
            return;
        }
        self.last_path_start_byte = Some(node.start_byte());
        self.resolve_and_note_path(node, to_line(node), PathPosition::Path);
    }
}
