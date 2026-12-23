//! Says what the checks need to know about a value: whether it is fixed in the source, the text that it holds,
//! whether a query limits its rows and whether a command starts a shell.

use tree_sitter::Node;

use super::Reader;
use super::constant_values::list_branch_values;
use super::expressions::{
    to_called_node, to_literal_text, to_macro_literal, to_macro_name, to_method_chain, unwrap_value,
};
use super::names::Binding;
use crate::syntax_tree::{MAXIMUM_LINKS, MAXIMUM_VALUE_BYTES, to_syntax_child, to_text};

/// Lists the methods that return their receiver, what it holds or, for a query builder, a writer into its query.
pub(super) const PASS_THROUGH_METHODS: [&str; 17] = [
    "clone",
    "as_ref",
    "as_mut",
    "as_deref",
    "as_deref_mut",
    "borrow",
    "borrow_mut",
    "deref",
    "deref_mut",
    "lock",
    "unwrap",
    "expect",
    "to_owned",
    "get_ref",
    "get_mut",
    "into_inner",
    "separated",
];

/// Limits the text that the names of one file give to its checks, as a multiple of the file's length. Without the limit
/// a file whose calls all name one long query takes minutes.
pub(super) const NAMED_TEXT_RATIO: usize = 10;

/// Lists the calls that wrap their one argument: a constructor of a wrapper type or a variant of the prelude.
const WRAPPER_CALLS: [&str; 10] = [
    "Arc::new",
    "Rc::new",
    "Box::new",
    "Mutex::new",
    "RwLock::new",
    "RefCell::new",
    "Data::new",
    "Box::pin",
    "Some",
    "Ok",
];

/// Lists the programs that run a command line.
const SHELL_PROGRAMS: [&str; 12] = [
    "sh",
    "bash",
    "zsh",
    "dash",
    "ksh",
    "/bin/sh",
    "/bin/bash",
    "/usr/bin/bash",
    "cmd",
    "cmd.exe",
    "powershell",
    "pwsh",
];

/// Says whether a text holds the flag that makes a shell run its next argument as a command line.
pub(super) fn holds_shell_flag(argument_text: &str) -> bool {
    argument_text.contains("\"-c\"") || argument_text.contains("\"/C\"") || argument_text.contains("\"/c\"")
}

/// Says whether a chain limits its rows or reads one page.
pub(super) fn has_row_limit(chain_text: &str) -> bool {
    [".limit(", ".paginate(", ".take(", ".offset("]
        .iter()
        .any(|row_limit| chain_text.contains(row_limit))
}

/// Says whether a query's text limits its rows. A column named `limit`, as in `quotas.limit`, is no limit.
pub(super) fn has_limit_word(query_text: &str) -> bool {
    let lowered_text = query_text.to_ascii_lowercase();
    let has_limit = lowered_text
        .split(|character: char| !character.is_ascii_alphanumeric() && !['_', '.'].contains(&character))
        .any(|word| word == "limit");
    has_limit || lowered_text.contains("fetch first") || lowered_text.contains("fetch next")
}

impl Reader<'_> {
    /// Says what the checks need to know about a value that a name is bound to.
    pub(super) fn describe_value(&self, value_node: Node<'_>) -> Binding {
        let mut value_binding = Binding::default();
        if value_node.end_byte() - value_node.start_byte() > MAXIMUM_VALUE_BYTES {
            return value_binding;
        }

        // read the value inside its wrappers, the chain that leads to it and what the chain's first value is bound to
        let value_node = self.unwrap_wrappers(value_node);
        let method_chain = to_method_chain(value_node, self.source_text);
        let first_value_node = method_chain.first_value_node;
        let value_text = to_text(value_node, self.source_text);
        let first_value_binding = self.lookup_node(first_value_node);

        // a value keeps the origin of a name only through methods that return what the name holds
        let is_named_value = matches!(first_value_node.kind(), "identifier" | "field_expression");
        let keeps_origin = !is_named_value
            || method_chain
                .method_names
                .iter()
                .all(|method_name| PASS_THROUGH_METHODS.contains(method_name));

        // take the origin of the first value
        if let Some(first_value_origin) = self.to_first_value_origin(first_value_node).filter(|_| keeps_origin) {
            value_binding.set_origin(first_value_origin);
        }

        // keep what the value's text says: a literal, a query or a built text
        value_binding.is_constant = self.is_constant(value_node);
        value_binding.value_text = self.to_text_value(value_node);
        value_binding.is_built_text = self.is_built_text(value_node);

        // a query can be limited by its text too
        let has_text_limit = value_binding.value_text.as_deref().is_some_and(has_limit_word);
        value_binding.is_bounded = has_text_limit || self.is_limited_query(value_node);

        // a shell keeps the flag that takes a command line
        value_binding.is_shell = self.is_shell_start(first_value_node)
            || first_value_binding.is_some_and(|value_binding| value_binding.is_shell);
        let has_flag = holds_shell_flag(value_text)
            || first_value_binding.is_some_and(|value_binding| value_binding.has_shell_flag);
        value_binding.has_shell_flag = value_binding.is_shell && has_flag;
        value_binding
    }

    /// Says whether a query limits its rows by its chain or by the name that it starts from.
    pub(super) fn is_limited_query(&self, query_node: Node<'_>) -> bool {
        let query_node = self.unwrap_wrappers(query_node);
        let first_value_node = to_method_chain(query_node, self.source_text).first_value_node;
        let first_value_binding = self.lookup_node(first_value_node);
        has_row_limit(to_text(query_node, self.source_text))
            || first_value_binding.is_some_and(|name_binding| name_binding.is_bounded)
    }

    /// Returns the value inside the constructors of wrapper types, such as `client` in `Arc::new(client)`.
    fn unwrap_wrappers<'tree>(&self, value_node: Node<'tree>) -> Node<'tree> {
        let mut current_node = unwrap_value(value_node);
        for _ in 0..MAXIMUM_LINKS {
            // a wrapper call is a call to one of the wrapper constructors
            let called_node = (current_node.kind() == "call_expression")
                .then(|| to_called_node(current_node))
                .flatten();

            // compare the end of the path, so that a longer path to the wrapper fits too
            let is_wrapper_call = called_node.is_some_and(|called_node| {
                let called_text = to_text(called_node, self.source_text);
                WRAPPER_CALLS
                    .iter()
                    .any(|wrapper_call| called_text.ends_with(wrapper_call))
            });

            // take the call's first argument
            let wrapped_node = current_node
                .child_by_field_name("arguments")
                .filter(|_| is_wrapper_call)
                .and_then(|arguments_node| to_syntax_child(arguments_node, 0));

            // continue with the wrapped value
            let Some(wrapped_node) = wrapped_node else {
                break;
            };
            current_node = unwrap_value(wrapped_node);
        }
        current_node
    }

    /// Says whether a chain starts a shell, as `Command::new("sh")` does.
    pub(super) fn is_shell_start(&self, first_value_node: Node<'_>) -> bool {
        if first_value_node.kind() != "call_expression" {
            return false;
        }

        // read the program that the command starts
        let called_text =
            to_called_node(first_value_node).map_or("", |called_node| to_text(called_node, self.source_text));
        let program_node = first_value_node
            .child_by_field_name("arguments")
            .and_then(|arguments_node| to_syntax_child(arguments_node, 0));

        // a program that is no literal has no name to compare
        let program_name = program_node.and_then(|program_node| to_literal_text(program_node, self.source_text));
        called_text.ends_with("Command::new")
            && program_name.is_some_and(|program_name| SHELL_PROGRAMS.contains(&program_name))
    }

    /// Returns the text that a value holds: a string literal, the query of a query call or of a prepared statement,
    /// or a named text.
    pub(super) fn to_text_value(&self, value_node: Node<'_>) -> Option<String> {
        let mut current_node = value_node;
        for _ in 0..MAXIMUM_LINKS {
            // a prepared statement holds the text that its connection prepared
            let method_chain = to_method_chain(current_node, self.source_text);
            if let Some(prepared_text_node) = method_chain.prepared_text_node {
                current_node = prepared_text_node;
                continue;
            }
            let first_value_node = method_chain.first_value_node;
            match first_value_node.kind() {
                "string_literal" | "raw_string_literal" => {
                    return to_literal_text(first_value_node, self.source_text).map(str::to_owned);
                }
                "identifier" => return self.read_named_text(to_text(first_value_node, self.source_text)),
                "macro_invocation" => return to_macro_literal(first_value_node, self.source_text).map(str::to_owned),
                // a call such as `sqlx::query("...")` or `String::from("...")` holds the text of its first argument
                "call_expression" => {
                    current_node = to_syntax_child(first_value_node.child_by_field_name("arguments")?, 0)?;
                }
                _ => return None,
            }
        }
        None
    }

    /// Returns the text that a name holds, as long as the file's names have given less text than their limit.
    fn read_named_text(&self, text_name: &str) -> Option<String> {
        let named_text = self.lookup_name(text_name)?.value_text.as_ref()?;
        let remaining_bytes = self.remaining_text_bytes.get().checked_sub(named_text.len())?;
        self.remaining_text_bytes.set(remaining_bytes);
        Some(named_text.clone())
    }

    /// Says whether a text is built from values: a `format!`, a `+` or a `replace` with a changing value, a name that was
    /// built or a choice with such a text.
    pub(super) fn is_built_text(&self, value_node: Node<'_>) -> bool {
        let mut unread_nodes = vec![value_node];
        for _ in 0..MAXIMUM_LINKS {
            let Some(node) = unread_nodes.pop() else {
                return false;
            };

            // a `replace` fills a changing value into a text, or a constant into a changing one
            let method_chain = to_method_chain(node, self.source_text);
            let first_value_node = method_chain.first_value_node;
            let is_filled = method_chain.method_names.contains(&"replace") && !self.is_constant(node);
            if is_filled || self.is_first_value_built(first_value_node) {
                return true;
            }

            // an `if` or a `match` gives a built text if one of its branches does
            unread_nodes.extend(list_branch_values(first_value_node).unwrap_or_default());
        }
        false
    }

    /// Says whether the first value of a chain is a text that is built from values.
    fn is_first_value_built(&self, first_value_node: Node<'_>) -> bool {
        match first_value_node.kind() {
            "macro_invocation" => {
                let is_format = to_macro_name(first_value_node, self.source_text) == "format";
                is_format && !self.formats_constants(first_value_node)
            }
            // a `+` builds a text if either side changes
            "binary_expression" => {
                let operator_node = first_value_node.child_by_field_name("operator");
                let is_plus =
                    operator_node.is_some_and(|operator_node| to_text(operator_node, self.source_text) == "+");
                let side_nodes = [
                    first_value_node.child_by_field_name("left"),
                    first_value_node.child_by_field_name("right"),
                ];
                is_plus
                    && side_nodes
                        .into_iter()
                        .flatten()
                        .any(|side_node| !self.is_constant(side_node))
            }
            // a name holds a built text if a statement built it
            "identifier" => self
                .lookup_node(first_value_node)
                .is_some_and(|name_binding| name_binding.is_built_text),
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_row_limit_from_a_query() {
        assert!(has_limit_word("SELECT id FROM parcels ORDER BY id LIMIT $1"));
        assert!(has_limit_word("select id from parcels fetch first 10 rows only"));
        assert!(!has_limit_word("SELECT id, rate_limit_key FROM parcels"));
    }
}
