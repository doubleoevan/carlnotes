//! Follows which methods a Ruby class hides from the code outside it.

use std::collections::HashSet;

use tree_sitter::Node;

use super::RubyReader;
use crate::read_result::{SourceSymbol, to_line_number};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{first_syntax_child, list_syntax_children, to_line};
use crate::untyped_languages::facts::EMPTY_LIST;

/// Names the call that lets a module call its own methods.
pub(crate) const MODULE_FUNCTION_MACRO: &str = "module_function";

/// Says which methods the class body hides at the walk's position.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum HiddenMethods {
    /// Marks code whose methods are public.
    None,
    /// Marks code whose instance methods are private or protected.
    InstanceMethods,
    /// Marks code whose class methods are private.
    ClassMethods,
}

/// Holds the names that a file makes private after their declarations, as `private :total` does.
#[derive(Default)]
pub(super) struct HiddenNames<'source> {
    /// Holds each name after the name of its class.
    names_by_class: HashSet<(Option<&'source str>, &'source str)>,
}

impl HiddenNames<'_> {
    /// Marks each symbol with a hidden name as private.
    pub(super) fn hide_symbols(&self, file_symbols: &mut [SourceSymbol]) {
        if self.names_by_class.is_empty() {
            return;
        }

        // find each symbol by its class and its name
        for source_symbol in file_symbols {
            let symbol_key = (source_symbol.container.as_deref(), &*source_symbol.name);
            source_symbol.exported &= !self.names_by_class.contains(&symbol_key);
        }
    }
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Reads `private` as a statement of its own, which hides each method below it in the same body. After
    /// `module_function` the module itself can call its methods too.
    pub(super) fn read_visibility_name(&mut self, name_node: Node<'tree>, written_name: &'source str) {
        if self.outer_kind() != RubyKind::Body {
            return;
        }

        // hide the methods below, or share them with the module
        self.enter_hiding_call(written_name);
        if written_name == MODULE_FUNCTION_MACRO {
            self.add_type_attribute(written_name, EMPTY_LIST, to_line_number(to_line(name_node)));
        }
    }

    /// Hides or shows the methods that follow the name of a call, as `private` does. `module_function` makes a method
    /// that the module itself can call.
    pub(super) fn enter_hiding_call(&mut self, macro_name: &str) {
        self.code_context.hidden_methods = match macro_name {
            "private" | "protected" => HiddenMethods::InstanceMethods,
            "private_class_method" => HiddenMethods::ClassMethods,
            "public" | MODULE_FUNCTION_MACRO => HiddenMethods::None,
            _ => return,
        };
    }

    /// Reads the names that a call such as `private :total, :rate` hides.
    pub(super) fn read_hidden_names(&mut self, macro_name: &str, call_node: Node<'tree>) {
        let hides_names = matches!(
            macro_name,
            "private" | "protected" | "private_class_method" | "private_constant"
        );
        let argument_list = to_field(call_node, RUBY_FIELDS.arguments).filter(|_| hides_names);
        for argument_node in argument_list.map(list_syntax_children).unwrap_or_default() {
            // take the names out of a list such as `*%i[total rate]`
            let listed_names = match to_ruby_kind(argument_node) {
                RubyKind::Splat => first_syntax_child(argument_node).map(list_syntax_children),
                _ => None,
            };

            // keep each name with its class
            let class_name = self.current_type_name();
            for name_node in listed_names.unwrap_or_else(|| vec![argument_node]) {
                // leave out a name that a call returns
                let hidden_name = self
                    .to_literal_name(name_node)
                    .map(|method_name| (class_name, method_name));
                self.hidden_names.names_by_class.extend(hidden_name);
            }
        }
    }
}
