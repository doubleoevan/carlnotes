//! Gives the parameters and the result of a Ruby method the types that the code above the method names.

use tree_sitter::Node;

use super::RubyReader;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::type_comments::{WrittenType, read_signature_types, read_type_comment};
use crate::syntax_tree::list_syntax_children;
use crate::untyped_languages::facts::{DeclaredType, FactId, NO_FACT};

/// Names the call that gives the next method its types.
const SIGNATURE_MACRO: &str = "sig";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Keeps the text of a `sig { … }` for the next method and reads the constants in it. Says whether a call is one.
    pub(super) fn read_signature(&mut self, call_node: Node<'tree>) -> bool {
        let is_signature = self.node_text(call_node).starts_with(SIGNATURE_MACRO)
            && self.to_macro_name(call_node) == Some(SIGNATURE_MACRO)
            && to_field(call_node, RUBY_FIELDS.block).is_some();
        if !is_signature {
            return false;
        }
        self.signature_text = self.node_text(call_node);

        // read each constant, because the file depends on it
        let mut open_nodes = vec![call_node];
        while let Some(open_node) = open_nodes.pop() {
            match to_ruby_kind(open_node) {
                RubyKind::Constant | RubyKind::ScopedConstant => {
                    self.read_constant(open_node);
                }
                _ => open_nodes.extend(list_syntax_children(open_node)),
            }
        }
        true
    }

    /// Gives the parameters of a method their types from the comment or the signature above it, and returns the type of
    /// the method's result.
    pub(super) fn read_declared_types(&mut self, method_node: Node<'tree>) -> DeclaredType {
        // take the comments away, because a method inside this one can start on the same line
        let leading_comments = std::mem::take(&mut self.leading_comments);
        let comment_types = read_type_comment(leading_comments.to_comment_text(method_node, self.source_text));
        let signature_types = read_signature_types(std::mem::take(&mut self.signature_text));

        // let a signature decide before a comment
        let mut return_type = DeclaredType::NONE;
        for (method_types, is_checked_type) in [(comment_types, false), (signature_types, true)] {
            for (parameter_name, written_type) in method_types.parameter_types {
                let declared_type = self.read_written_type(written_type, is_checked_type);
                self.scoped_variables
                    .set_doc_comment_type(parameter_name, declared_type);
            }

            // keep the type that the method returns
            if let Some(written_type) = method_types.return_type {
                return_type = self.read_written_type(written_type, is_checked_type);
            }
        }
        return_type
    }

    /// Turns a written type into a declared one, whose classes are looked for in the types around the method. A number
    /// that only a comment names is none for a Security check, because a visitor can send a text for it. Sorbet checks the
    /// values of a signature while the program runs.
    fn read_written_type(&mut self, written_type: WrittenType<'source>, is_checked_type: bool) -> DeclaredType {
        let (class_name, item_class) = match written_type {
            WrittenType::Number if self.trusts_checks && !is_checked_type => return DeclaredType::NONE,
            WrittenType::Number => {
                return DeclaredType {
                    is_number: true,
                    ..DeclaredType::NONE
                };
            }
            WrittenType::Class(class_name) => (Some(class_name), None),
            WrittenType::ListOf(item_class) => (None, Some(item_class)),
            WrittenType::ClassOf { list_class, item_class } => (Some(list_class), Some(item_class)),
        };
        DeclaredType {
            class_name: class_name.map_or(NO_FACT, |class_name| self.add_scoped_class(class_name)),
            element_class_name: item_class.map_or(NO_FACT, |item_class| self.add_scoped_class(item_class)),
            ..DeclaredType::NONE
        }
    }

    /// Returns the name of a class after the types that it is looked for in, as one text.
    fn add_scoped_class(&mut self, class_name: &'source str) -> FactId {
        let class_value = self.read_constant_name(class_name);
        self.read_scoped_name(class_value).unwrap_or(NO_FACT)
    }
}
