//! Reads the classes and the modules that a Ruby file declares.

use tree_sitter::Node;

use super::names::TOP_LEVEL_SIGN;
use super::type_names::to_body_mark;
use super::visibility::HiddenMethods;
use super::{ChildReading, OpenCode, OpenNode, OpenType, RubyReader, find_child};
use crate::read_result::{SourceSymbol, SymbolKind, to_container_text, to_line_number, to_start_line};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;
use crate::syntax_tree::{to_end_line, to_line};
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId, NO_FACT, TypeFact, TypeKind, to_fact_id};

/// Stands between two types that a constant is looked for in.
pub(crate) const SCOPE_SEPARATOR: char = ' ';

/// Stands before the name of the class that a class extends.
pub(crate) const PARENT_CLASS_SIGN: &str = "< ";

/// Stands for a parent class or a module that the code takes from a call. No constant has the name.
const UNKNOWN_TYPE_NAME: &str = "?";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Enters a class or a module.
    pub(super) fn enter_type(&mut self, type_node: Node<'tree>, node_kind: RubyKind) {
        let symbol_kind = if node_kind == RubyKind::Module {
            SymbolKind::Module
        } else {
            SymbolKind::Class
        };

        // open the type unless broken code leaves its name out
        if let Some(name_node) = to_field(type_node, RUBY_FIELDS.name) {
            let written_name = self.node_text(name_node);
            let scope_name = self.to_scope_name(written_name);
            let type_name = written_name.trim_start_matches(TOP_LEVEL_SIGN);
            self.add_symbol(type_node, name_node, type_name, symbol_kind);
            self.open_type(name_node, symbol_kind);
            self.open_type_scope(&scope_name);
        }

        // give the body variables of its own
        self.open_code.push(OpenCode::default());
        self.scoped_variables.open_scope(false);
        self.fact_builder.current_function = NO_FACT;
        self.fact_builder.current_context = NO_FACT;
    }

    /// Lets the constants in the body of a class or a module be looked for in the type first.
    fn open_type_scope(&mut self, scope_name: &str) {
        let inner_scopes = match self.code_context.constant_scopes {
            NO_FACT => scope_name.to_owned(),
            outer_scopes => format!(
                "{}{SCOPE_SEPARATOR}{scope_name}",
                self.fact_builder.name_text(outer_scopes)
            ),
        };
        let inner_scopes = self.fact_builder.intern(inner_scopes);
        if let Some(open_type) = self.open_types.last_mut() {
            open_type.constant_scopes = inner_scopes;
        }
    }

    /// Enters the body of the innermost type, whose calls with no receiver go to the class itself. Its methods are
    /// public until the body says otherwise.
    pub(super) fn enter_type_body(&mut self) {
        let Some(open_type) = self.open_types.last().copied() else {
            return;
        };
        self.code_context.constant_scopes = open_type.constant_scopes;
        self.code_context.declares_class_methods = false;
        self.code_context.hidden_methods = HiddenMethods::None;

        // let the calls go to the class
        self.code_context.own_value = self
            .fact_builder
            .share_expression(Expression::OwnClass(open_type.type_id));
    }

    /// Enters `class << self`, whose methods are public class methods. `class << server` gives its methods to one object.
    pub(super) fn enter_singleton_class(&mut self, class_node: Node<'tree>) {
        self.code_context.hidden_methods = HiddenMethods::None;
        let object_node = to_field(class_node, RUBY_FIELDS.value);
        self.code_context.declares_block_methods |=
            object_node.is_some_and(|object_node| to_ruby_kind(object_node) != RubyKind::OwnObject);
    }

    /// Enters a class that a constant takes from a call, such as `Price = Struct.new(:cents)`.
    pub(super) fn enter_assigned_type(&mut self, assignment_node: Node<'tree>) {
        let name_node = to_field(assignment_node, RUBY_FIELDS.left)
            .filter(|name_node| matches!(to_ruby_kind(*name_node), RubyKind::Constant | RubyKind::ScopedConstant));

        // expect a call that creates a class or a module
        let created_kind =
            to_field(assignment_node, RUBY_FIELDS.right).and_then(|call_node| self.to_created_kind(call_node));
        if let (Some(name_node), Some(symbol_kind)) = (name_node, created_kind) {
            let type_name = self.node_text(name_node).trim_start_matches(TOP_LEVEL_SIGN);
            self.add_symbol(assignment_node, name_node, type_name, symbol_kind);
            self.open_type(name_node, symbol_kind);
        }
    }

    /// Gives a class such as `NotFound = Class.new(StandardError)` its parent.
    pub(super) fn leave_assigned_type(&mut self, created_value: FactId) {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::New { argument_list, .. } = file_facts.expression(created_value) else {
            return;
        };

        // take the first argument as the parent
        if let Some(parent_value) = file_facts.list_values(argument_list).first() {
            self.add_parent_class(*parent_value);
        }
    }

    /// Says what a call creates if it creates a class or a module.
    fn to_created_kind(&self, call_node: Node<'tree>) -> Option<SymbolKind> {
        if to_ruby_kind(call_node) != RubyKind::Call {
            return None;
        }

        // compare the object and the method of the call
        let receiver_text = self.node_text(to_field(call_node, RUBY_FIELDS.receiver)?);
        let method_name = self.node_text(to_field(call_node, RUBY_FIELDS.method)?);
        match (receiver_text.trim_start_matches(TOP_LEVEL_SIGN), method_name) {
            ("Struct" | "Class", "new") | ("Data", "define") => Some(SymbolKind::Class),
            ("Module", "new") => Some(SymbolKind::Module),
            _ => None,
        }
    }

    /// Opens a class again that a call such as `Rental.class_eval do` names.
    pub(super) fn reopen_type(&mut self, name_node: Node<'tree>) {
        self.open_type(name_node, SymbolKind::Class);
    }

    /// Opens a type. The constants in its body are looked for in the types around it.
    fn open_type(&mut self, name_node: Node<'tree>, symbol_kind: SymbolKind) {
        let written_name = self.node_text(name_node);
        let full_name = self.to_full_name(written_name);
        let full_name = self.fact_builder.intern(full_name);
        let type_id = self.find_type(full_name, symbol_kind, name_node);
        self.open_types.push(OpenType {
            name: written_name.trim_start_matches(TOP_LEVEL_SIGN),
            type_id,
            constant_scopes: self.code_context.constant_scopes,
        });
    }

    /// Finds the file's type with a name, or adds a new one. A file can open one type more than once.
    fn find_type(&mut self, full_name: FactId, symbol_kind: SymbolKind, name_node: Node<'tree>) -> FactId {
        if let Some(type_id) = self.type_ids.get(&full_name) {
            return *type_id;
        }
        let file_types = &mut self.fact_builder.file_facts.types;
        file_types.push(TypeFact {
            name: full_name,
            kind: if symbol_kind == SymbolKind::Module {
                TypeKind::Trait
            } else {
                TypeKind::Class
            },
            line: to_line_number(to_line(name_node)),
            ancestor_names: Vec::new(),
            can_write_any_property: true,
        });

        // find the type again by its name
        let type_id = to_fact_id(file_types.len() - 1);
        self.type_ids.insert(full_name, type_id);
        type_id
    }

    /// Closes a class or a module. A class looks for a method in its parent last.
    pub(super) fn leave_type(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) {
        if self.open_types.len() > open_node.outer_type_count {
            self.mark_queued_class();
        }

        // add the parent class after the modules
        self.leave_code();
        if let Some(parent_class_child) = find_child(child_readings, RUBY_FIELDS.superclass) {
            self.add_parent_class(parent_class_child.value);
            return;
        }

        // mark a type that the file only opens
        let body_mark = to_body_mark(open_node.node).filter(|_| self.open_types.len() > open_node.outer_type_count);
        if let Some(body_mark) = body_mark {
            self.add_type_attribute(body_mark, EMPTY_LIST, to_line_number(to_line(open_node.node)));
        }
    }

    /// Adds the parent class of the innermost type, or the class whose call creates the parent, as in
    /// `ActiveRecord::Migration[7.1]`.
    fn add_parent_class(&mut self, parent_value: FactId) {
        let class_value = match self.fact_builder.file_facts.expression(parent_value) {
            Expression::Call {
                object_value,
                method_name,
                ..
            } => self
                .find_class_function(object_value, method_name)
                .unwrap_or(object_value),
            Expression::New { class_value, .. } => class_value,
            _ => parent_value,
        };
        let parent_name = self.add_ancestor_name(class_value);

        // mark the name, because a module that the type includes stands in the same list
        let parent_name = format!("{PARENT_CLASS_SIGN}{}", self.fact_builder.name_text(parent_name));
        let parent_name = self.fact_builder.intern(parent_name);
        let open_type = self.open_types.last().map(|open_type| open_type.type_id as usize);
        if let Some(type_fact) = open_type.and_then(|type_index| self.fact_builder.file_facts.types.get_mut(type_index))
        {
            type_fact.ancestor_names.push(parent_name);
        }
    }

    /// Returns the class behind a method that has the name of one, as `Sequel::Model(:rentals)` has.
    fn find_class_function(&mut self, module_value: FactId, method_name: FactId) -> Option<FactId> {
        let Expression::ConstantName {
            constant_name,
            namespace_name,
        } = self.fact_builder.file_facts.expression(module_value)
        else {
            return None;
        };
        let method_text = self.fact_builder.name_text(method_name);
        if !method_text.starts_with(|first_character: char| first_character.is_ascii_uppercase()) {
            return None;
        }

        // put the method's name after the module's name
        let module_name = self.fact_builder.name_text(constant_name);
        let class_name = format!("{module_name}{MODULE_SEPARATOR}{method_text}");
        let constant_name = self.fact_builder.intern(class_name);
        Some(self.fact_builder.share_expression(Expression::ConstantName {
            constant_name,
            namespace_name,
        }))
    }

    /// Returns the name of a parent class or a module for the list of a type.
    pub(super) fn add_ancestor_name(&mut self, class_value: FactId) -> FactId {
        let scoped_name = self.read_scoped_name(class_value);
        scoped_name.unwrap_or_else(|| self.fact_builder.intern(UNKNOWN_TYPE_NAME))
    }

    /// Returns the name of a constant after the types that it is looked for in, as one text.
    pub(super) fn read_scoped_name(&mut self, constant_value: FactId) -> Option<FactId> {
        let Expression::ConstantName {
            constant_name,
            namespace_name,
        } = self.fact_builder.file_facts.expression(constant_value)
        else {
            return None;
        };
        if namespace_name == NO_FACT {
            return Some(constant_name);
        }
        let scoped_name = format!(
            "{}{SCOPE_SEPARATOR}{}",
            self.fact_builder.name_text(namespace_name),
            self.fact_builder.name_text(constant_name)
        );
        Some(self.fact_builder.intern(scoped_name))
    }

    /// Lists a public symbol at the line of its name.
    pub(super) fn add_symbol(
        &mut self,
        declaration_node: Node<'tree>,
        name_node: Node<'tree>,
        symbol_name: &str,
        symbol_kind: SymbolKind,
    ) {
        let symbol_line = to_line(name_node);
        let start_line = self.leading_comments.to_start_line(declaration_node);
        self.file_symbols.push(SourceSymbol {
            name: symbol_name.into(),
            kind: symbol_kind,
            container: to_container_text(self.current_type_name()),
            start_line: to_start_line(start_line, symbol_line),
            line: to_line_number(symbol_line),
            end_line: to_line_number(to_end_line(declaration_node)),
            exported: true,
        });
    }

    /// Returns the name of the type around the walk's position.
    pub(super) fn current_type_name(&self) -> Option<&'source str> {
        self.open_types.last().map(|open_type| open_type.name)
    }

    /// Says whether the walk is in the body of a class or a module, outside every method and every block that a call
    /// runs.
    pub(super) fn is_in_class_body(&self) -> bool {
        let is_body = |open_code: &OpenCode| open_code.function_id == NO_FACT && open_code.closure_id == NO_FACT;
        !self.open_types.is_empty() && self.open_code.last().is_some_and(is_body)
    }
}
