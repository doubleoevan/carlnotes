//! Says whether a value is constant: a literal, a constant, or a choice, a list or a conversion of such values.

use std::collections::HashSet;

use tree_sitter::Node;

use super::Reader;
use super::expressions::{list_macro_arguments, to_called_node, to_literal_text, to_macro_name, unwrap_value};
use super::macros::is_path_token;
use super::names::is_constant_name;
use crate::syntax_tree::{MAXIMUM_LINKS, list_syntax_children, to_text};

/// Lists the functions that turn a constant argument into another constant.
const CONVERSION_FUNCTIONS: [&str; 6] = [
    "Path::new",
    "PathBuf::from",
    "String::from",
    "OsStr::new",
    "OsString::from",
    "Url::parse",
];

/// Lists the methods that turn a constant into another one. A lock is none of them, because its value changes.
const CONVERSION_METHODS: [&str; 13] = [
    "to_string",
    "to_owned",
    "into",
    "as_str",
    "as_ref",
    "as_deref",
    "as_bytes",
    "as_path",
    "to_path_buf",
    "clone",
    "parse",
    "unwrap",
    "expect",
];

/// Lists the methods that put their arguments into a constant.
const JOINING_METHODS: [&str; 4] = ["join", "with_extension", "with_file_name", "replace"];

/// Lists the macros whose result is fixed when the code is compiled.
const CONSTANT_MACROS: [&str; 7] = [
    "concat",
    "env",
    "include_str",
    "stringify",
    "file",
    "line",
    "module_path",
];

/// Lists the macros that leave the function and so give no value.
const LEAVING_MACROS: [&str; 5] = ["bail", "panic", "todo", "unimplemented", "unreachable"];

impl Reader<'_> {
    /// Says whether a value is fixed in the source.
    pub(super) fn is_constant(&self, value_node: Node<'_>) -> bool {
        let mut unread_nodes = vec![value_node];
        let mut node_count = 0;
        while let Some(node) = unread_nodes.pop() {
            node_count += 1;
            if node_count > MAXIMUM_LINKS {
                return false;
            }

            // a value is constant if each part that decides it is constant
            match self.list_deciding_values(unwrap_value(node)) {
                Some(deciding_nodes) => unread_nodes.extend(deciding_nodes),
                None => return false,
            }
        }
        true
    }

    /// Lists the values that have to be constant for a value to be constant: none for a literal, and each branch of a
    /// choice. Returns nothing for a value that can change.
    fn list_deciding_values<'tree>(&self, node: Node<'tree>) -> Option<Vec<Node<'tree>>> {
        match node.kind() {
            // a literal is constant. a branch that leaves the function gives no value
            "string_literal"
            | "raw_string_literal"
            | "integer_literal"
            | "float_literal"
            | "boolean_literal"
            | "char_literal"
            | "return_expression"
            | "break_expression"
            | "continue_expression" => Some(Vec::new()),
            // a name is constant if it is written as a constant is or bound to a constant value
            "identifier" => self.names_constant(to_text(node, self.source_text)).then(Vec::new),
            "scoped_identifier" => {
                let last_name = to_text(node, self.source_text).rsplit("::").next();
                last_name.is_some_and(is_constant_name).then(Vec::new)
            }
            "array_expression" | "tuple_expression" => Some(list_syntax_children(node)),
            "macro_invocation" => self.is_constant_macro(node).then(Vec::new),
            "call_expression" => self.list_converted_values(node),
            _ => list_branch_values(node),
        }
    }

    /// Says whether a name is a constant's name or is bound to a constant value.
    fn names_constant(&self, value_name: &str) -> bool {
        is_constant_name(value_name)
            || self
                .lookup_name(value_name)
                .is_some_and(|name_binding| name_binding.is_constant)
    }

    /// Lists the values that a call makes its constant from: a method's receiver with what the method puts into it, or
    /// the argument of a function.
    fn list_converted_values<'tree>(&self, call_node: Node<'tree>) -> Option<Vec<Node<'tree>>> {
        let called_node = to_called_node(call_node)?;
        let mut deciding_nodes = list_syntax_children(call_node.child_by_field_name("arguments")?);

        // a method starts from its receiver
        if called_node.kind() == "field_expression" {
            let method_name = to_text(called_node.child_by_field_name("field")?, self.source_text);
            let receiver_node = called_node.child_by_field_name("value")?;
            if CONVERSION_METHODS.contains(&method_name) {
                return Some(vec![receiver_node]);
            }

            // a method that joins texts puts its arguments into the constant
            deciding_nodes.push(receiver_node);
            return JOINING_METHODS.contains(&method_name).then_some(deciding_nodes);
        }

        // a function starts from its argument
        let called_text = to_text(called_node, self.source_text);
        let is_conversion = CONVERSION_FUNCTIONS
            .iter()
            .any(|conversion_function| called_text.ends_with(conversion_function));
        is_conversion.then_some(deciding_nodes)
    }

    /// Says whether a macro gives a constant, or no value at all.
    fn is_constant_macro(&self, macro_node: Node<'_>) -> bool {
        match to_macro_name(macro_node, self.source_text) {
            "format" => self.formats_constants(macro_node),
            "vec" => {
                let macro_arguments = list_macro_arguments(macro_node, self.source_text);
                macro_arguments
                    .iter()
                    .all(|token_nodes| self.is_constant_argument(token_nodes))
            }
            macro_name => CONSTANT_MACROS.contains(&macro_name) || LEAVING_MACROS.contains(&macro_name),
        }
    }

    /// Says whether a macro such as `format!` or `write!` puts nothing but constants into its text.
    pub(super) fn formats_constants(&self, macro_node: Node<'_>) -> bool {
        let source_text = self.source_text;
        let macro_arguments = list_macro_arguments(macro_node, source_text);
        let mut arguments_left = macro_arguments.iter().map(Vec::as_slice);
        let format_text = arguments_left.find_map(|token_nodes| to_literal_text(*token_nodes.first()?, source_text));
        let Some(format_text) = format_text else {
            return false;
        };

        // read the arguments after the text. one can have a name, as in `host = ADDRESS`
        let mut argument_names = HashSet::new();
        for token_nodes in arguments_left {
            let value_nodes = match token_nodes {
                [name_node, mark_node, value_nodes @ ..] if to_text(*mark_node, source_text) == "=" => {
                    argument_names.insert(to_text(*name_node, source_text));
                    value_nodes
                }
                _ => token_nodes,
            };

            // one changing argument makes the text a changing one
            if !self.is_constant_argument(value_nodes) {
                return false;
            }
        }

        // read the names between braces. a number or nothing there stands for an argument, and `{{` is a literal brace
        let format_text = format_text.replace("{{", "");
        format_text.split('{').skip(1).all(|placeholder_text| {
            let placeholder_name = placeholder_text.split(['}', ':']).next().unwrap_or_default();
            let is_argument =
                argument_names.contains(placeholder_name) || placeholder_name.bytes().all(|byte| byte.is_ascii_digit());
            is_argument || self.names_constant(placeholder_name)
        })
    }

    /// Says whether an argument of a macro is constant: a literal, a constant macro or the path of a constant. A field
    /// and a call can change.
    fn is_constant_argument(&self, token_nodes: &[Node<'_>]) -> bool {
        let source_text = self.source_text;

        // a reference or a sign before a value changes nothing
        let mark_count = token_nodes
            .iter()
            .take_while(|token_node| matches!(token_node.kind(), "&" | "-"))
            .count();
        match &token_nodes[mark_count..] {
            // a comma can end the arguments
            [] => true,
            [name_node] if name_node.kind() == "identifier" => self.names_constant(to_text(*name_node, source_text)),
            [literal_node] => literal_node.kind().ends_with("_literal"),
            // a macro such as `env!` gives a constant
            [name_node, mark_node, _] if to_text(*mark_node, source_text) == "!" => {
                CONSTANT_MACROS.contains(&to_text(*name_node, source_text))
            }
            // modules and types lead to the name of a constant, as in `config::ADDRESS` and `Self::TABLE`
            [path_nodes @ .., name_node] => {
                let mut path_tokens = path_nodes.iter();
                is_constant_name(to_text(*name_node, source_text))
                    && path_tokens.all(|path_token| is_path_token(*path_token, source_text))
            }
        }
    }
}

/// Lists the values that an `if`, a `match` or a block can give. Returns nothing for any other value.
pub(super) fn list_branch_values(node: Node<'_>) -> Option<Vec<Node<'_>>> {
    match node.kind() {
        "if_expression" => Some(vec![
            node.child_by_field_name("consequence")?,
            node.child_by_field_name("alternative")?,
        ]),
        "match_expression" => {
            let arm_nodes = list_syntax_children(node.child_by_field_name("body")?);
            let value_nodes = arm_nodes
                .into_iter()
                .map(|arm_node| arm_node.child_by_field_name("value"));
            value_nodes.collect()
        }
        // a block gives its last expression
        "block" | "else_clause" | "expression_statement" => list_syntax_children(node).pop().map(|node| vec![node]),
        _ => None,
    }
}
