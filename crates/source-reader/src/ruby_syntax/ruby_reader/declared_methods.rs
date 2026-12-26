//! Reads the methods that a Ruby file declares, with `def` or through a call such as `define_method`.

use tree_sitter::Node;

use super::visibility::HiddenMethods;
use super::{ChildReading, OpenCode, RubyReader, find_child};
use crate::read_result::{SymbolKind, to_line_number};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::syntax_tree::{first_syntax_child, to_line};
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Marks a class whose method `call` handles a request, as the middleware of a Rack app does.
pub(crate) const REQUEST_HANDLER_MARK: &str = "call(env)";

/// Starts the name that the facts give a class method, because an object's method can have the same name.
pub(crate) const CLASS_METHOD_START: &str = "::";

/// Starts the name that the facts give a method in a block outside every type, because only its own file can call it.
pub(crate) const BLOCK_METHOD_START: &str = "do::";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Enters a method. A class method is private only where the code hides class methods.
    pub(super) fn enter_method(&mut self, method_node: Node<'tree>, node_kind: RubyKind) {
        let is_class_method = node_kind == RubyKind::SingletonMethod;
        let method_name = to_field(method_node, RUBY_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        if let Some(name_node) = to_field(method_node, RUBY_FIELDS.name) {
            let hiding_kind = match is_class_method {
                true => HiddenMethods::ClassMethods,
                false => HiddenMethods::InstanceMethods,
            };
            self.add_method(method_node, name_node, method_name, hiding_kind);
        }

        // give a class method, and a method in a block outside every type, a name of its own
        let is_class_method = is_class_method || self.code_context.declares_class_methods;
        let function_name = match self.open_types.is_empty() {
            false if is_class_method => self.intern_class_method(method_name),
            true if self.code_context.declares_block_methods => {
                self.fact_builder.intern(format!("{BLOCK_METHOD_START}{method_name}"))
            }
            _ => self.fact_builder.intern(method_name),
        };

        // let the calls of the method go to the class or to its object
        self.code_context.own_value = match self.open_types.last() {
            Some(open_type) if is_class_method => {
                let own_class = Expression::OwnClass(open_type.type_id);
                self.fact_builder.share_expression(own_class)
            }
            _ => self.share_own_object(),
        };

        // open the method with variables of its own, whose types a comment or a signature can name
        self.fact_builder.current_context = NO_FACT;
        self.scoped_variables.open_scope(false);
        let return_type = self.read_declared_types(method_node);
        let function_id = self.add_function(function_name, return_type);

        // remember a method that handles a request of Rack
        let is_request_method = method_name == "call" && self.has_request_parameter(method_node);
        if is_request_method {
            self.add_type_attribute(REQUEST_HANDLER_MARK, EMPTY_LIST, to_line_number(to_line(method_node)));
        }
        self.fact_builder.current_function = function_id;
        self.open_code.push(OpenCode {
            function_id,
            has_named_parameters: true,
            is_request_method,
            ..OpenCode::default()
        });
    }

    /// Says whether the first parameter of a method is the request of a Rack app.
    fn has_request_parameter(&self, method_node: Node<'tree>) -> bool {
        let first_parameter =
            to_field(method_node, RUBY_FIELDS.parameters).and_then(|parameter_list| parameter_list.named_child(0));
        first_parameter.is_some_and(|parameter_node| self.node_text(parameter_node) == "env")
    }

    /// Closes a method. It returns the value of its last statement.
    pub(super) fn leave_method(&mut self, child_readings: &[ChildReading<'tree>]) {
        let method_body = find_child(child_readings, RUBY_FIELDS.body);
        let returned_value = method_body.map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));
        let closed_code = self.leave_code();
        self.fact_builder
            .add_returned_value(closed_code.function_id, returned_value);
    }

    /// Returns what the methods around the walk's position run on: the class itself in `class << self`, or else an object
    /// of it.
    pub(super) fn share_method_owner(&mut self) -> FactId {
        if self.code_context.declares_class_methods {
            return self.code_context.own_value;
        }
        self.share_own_object()
    }

    /// Returns the object of the type around the walk's position, or the unknown value outside every type.
    pub(super) fn share_own_object(&mut self) -> FactId {
        self.open_types.last().map_or(UNKNOWN_EXPRESSION, |open_type| {
            self.fact_builder
                .share_expression(Expression::OwnObject(open_type.type_id))
        })
    }

    /// Returns the class or the module around the walk's position, or the unknown value outside every type.
    pub(super) fn share_own_class(&mut self) -> FactId {
        self.open_types.last().map_or(UNKNOWN_EXPRESSION, |open_type| {
            self.fact_builder
                .share_expression(Expression::OwnClass(open_type.type_id))
        })
    }

    /// Says whether a name holds the class around the walk's position, as `base` does in `def self.included(base)`.
    pub(super) fn names_own_class(&self, name_child: &ChildReading<'tree>) -> bool {
        let named_value = self.fact_builder.file_facts.expression(name_child.value);
        name_child.kind == RubyKind::Identifier
            && matches!((named_value, self.open_types.last()), (Expression::OwnClass(type_id), Some(open_type))
                if type_id == open_type.type_id)
    }

    /// Returns the name that the facts give a class method.
    pub(super) fn intern_class_method(&mut self, method_name: &str) -> FactId {
        self.fact_builder.intern(format!("{CLASS_METHOD_START}{method_name}"))
    }

    /// Enters a call. A class body can hide a method or declare one through `define_method`.
    pub(super) fn enter_call(&mut self, call_node: Node<'tree>) {
        let Some(macro_name) = self.to_macro_name(call_node) else {
            return;
        };
        self.enter_hiding_call(macro_name);
        self.read_hidden_names(macro_name, call_node);

        // list a declared method if the code writes its name out
        if matches!(macro_name, "define_method" | "define_singleton_method")
            && let Some(name_node) = to_field(call_node, RUBY_FIELDS.arguments).and_then(first_syntax_child)
            && let Some(method_name) = self.to_literal_name(name_node)
        {
            let hiding_kind = match macro_name {
                "define_singleton_method" => HiddenMethods::ClassMethods,
                _ => HiddenMethods::InstanceMethods,
            };
            self.add_method(call_node, name_node, method_name, hiding_kind);
        }
    }

    /// Returns the name of a called method if the call names no object, as each call does that configures a class.
    pub(super) fn to_macro_name(&self, call_node: Node<'tree>) -> Option<&'source str> {
        let method_node = to_field(call_node, RUBY_FIELDS.method)?;
        let has_receiver = method_node.start_byte() > call_node.start_byte();
        (!has_receiver).then(|| self.node_text(method_node))
    }

    /// Returns the name that a symbol or a text holds, or nothing for a text that the code builds.
    pub(super) fn to_literal_name(&self, literal_node: Node<'tree>) -> Option<&'source str> {
        match to_ruby_kind(literal_node) {
            RubyKind::Symbol | RubyKind::BareText => Some(self.to_symbol_name(literal_node)),
            RubyKind::Text => {
                let literal_text = to_unquoted_text(self.node_text(literal_node));
                (!literal_text.is_empty() && !self.has_inner_code(literal_node)).then_some(literal_text)
            }
            _ => None,
        }
    }

    /// Lists a method, or a function if no type is around it.
    fn add_method(
        &mut self,
        method_node: Node<'tree>,
        name_node: Node<'tree>,
        method_name: &str,
        hiding_kind: HiddenMethods,
    ) {
        let symbol_kind = if self.open_types.is_empty() {
            SymbolKind::Function
        } else {
            SymbolKind::Method
        };
        self.add_symbol(method_node, name_node, method_name, symbol_kind);

        // hide the method if the code around it hides its kind
        if let Some(method_symbol) = self.file_symbols.last_mut() {
            method_symbol.exported = self.code_context.hidden_methods != hiding_kind;
        }
    }
}
