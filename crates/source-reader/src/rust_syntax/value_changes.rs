//! Remembers what later code does to a named value: a text or a query that grows and a shell that gets its flag.

use tree_sitter::Node;

use super::Reader;
use super::expressions::{list_macro_arguments, unwrap_value};
use super::names::Binding;
use super::values::holds_shell_flag;
use crate::syntax_tree::{MAXIMUM_VALUE_BYTES, to_syntax_child, to_text};

impl Reader<'_> {
    /// Remembers what a method adds to a named value: a changing text, or the flag that makes a shell run a command.
    pub(super) fn note_method_change(
        &mut self,
        receiver_node: Node<'_>,
        method_name: &str,
        arguments_node: Option<Node<'_>>,
    ) {
        let is_text_change = matches!(method_name, "push_str" | "insert_str");
        let is_command_change = matches!(method_name, "arg" | "args");

        // read a change to a value that is one name
        let value_node = unwrap_value(receiver_node);
        if (!is_text_change && !is_command_change) || value_node.kind() != "identifier" {
            return;
        }
        let Some(arguments_node) = arguments_node else {
            return;
        };

        // skip a long argument, because each call that is nested in it would read it again
        let source_text = self.source_text;
        let arguments_text = to_text(arguments_node, source_text);
        if arguments_text.len() > MAXIMUM_VALUE_BYTES {
            return;
        }

        // read what the argument adds. `insert_str` takes the place of the text first
        let text_node = to_syntax_child(arguments_node, usize::from(method_name == "insert_str"));
        let adds_changing_text = text_node.is_some_and(|text_node| !self.is_constant(text_node));

        // remember the change on the named value
        if let Some(name_binding) = self.lookup_name_mut(to_text(value_node, source_text)) {
            name_binding.is_built_text |= is_text_change && adds_changing_text;
            name_binding.has_shell_flag |=
                is_command_change && name_binding.is_shell && holds_shell_flag(arguments_text);
        }
    }

    /// Remembers what `name = value` and `name += value` give a named value: a built text or a query's limit.
    pub(super) fn note_assignment(&mut self, node: Node<'_>) {
        let (Some(name_node), Some(value_node)) = (node.child_by_field_name("left"), node.child_by_field_name("right"))
        else {
            return;
        };

        // a field or an item of a list has no name of its own. a long value is skipped, as a long argument is
        let source_text = self.source_text;
        let name_node = unwrap_value(name_node);
        let value_length = value_node.end_byte() - value_node.start_byte();
        if name_node.kind() != "identifier" || value_length > MAXIMUM_VALUE_BYTES {
            return;
        }

        // a `+=` keeps the old value and builds a text if the text that it adds changes
        let is_addition = node.kind() == "compound_assignment_expr";
        let is_built_text = self.is_built_text(value_node) || (is_addition && !self.is_constant(value_node));
        let is_limited_query = self.is_limited_query(value_node);

        // a built text stays one, because the assignments can be in two branches. a limit goes with its query
        if let Some(name_binding) = self.lookup_name_mut(to_text(name_node, source_text)) {
            name_binding.is_built_text |= is_built_text;
            name_binding.is_bounded = is_limited_query || (is_addition && name_binding.is_bounded);
        }
    }

    /// Remembers that `write!(name, ...)` builds a named text from the values that it formats.
    pub(super) fn note_written_text(&mut self, macro_node: Node<'_>) {
        let source_text = self.source_text;
        let macro_arguments = list_macro_arguments(macro_node, source_text);

        // the text comes first, as in `write!(sql, ...)` and `write!(&mut sql, ...)`. a field has no name of its own
        let name_node = match macro_arguments.first().map(Vec::as_slice) {
            Some([name_node]) => *name_node,
            Some([mark_node, _, name_node]) if to_text(*mark_node, source_text) == "&" => *name_node,
            _ => return,
        };

        // `writeln!(sql)` adds the end of a line alone
        if macro_arguments.len() == 1 || self.formats_constants(macro_node) {
            return;
        }
        if let Some(name_binding) = self.lookup_name_mut(to_text(name_node, source_text)) {
            name_binding.is_built_text = true;
        }
    }
}

impl Binding {
    /// Forgets what later code makes wrong about a `let mut` value: that it is constant and that its text is whole.
    pub(super) fn forget_first_value(&mut self) {
        // a text and a query builder grow. a query and a prepared statement keep the text that they were given
        let is_growing_text = self.is_constant || self.is_built_text || self.qualified_path.ends_with("QueryBuilder");
        if is_growing_text {
            self.value_text = None;
        }
        self.is_constant = false;
    }
}
