//! Reads the names and the literals of a Ruby file at their places in the code.

use tree_sitter::Node;

use super::{ChildReading, OpenNode, RubyReader, RubySource, is_assigned_node};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field};
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, NO_FACT, TRUE_TEXT, UNKNOWN_EXPRESSION,
};

/// Starts a name at the top level.
pub(super) const TOP_LEVEL_SIGN: &str = "::";

/// Lists the names that Ruby itself knows and that say nothing about a value or a call of the project.
const IGNORED_NAMES: [&str; 22] = [
    "abort",
    "binding",
    "block_given?",
    "caller",
    "exit",
    "fail",
    "gets",
    "loop",
    "module_function",
    "p",
    "pp",
    "print",
    "private",
    "private_class_method",
    "protected",
    "public",
    "puts",
    "raise",
    "rand",
    "sleep",
    "srand",
    "warn",
];

/// Lists the names that a block gives its parameters if the code names none.
const UNNAMED_PARAMETERS: [(&str, u32); 4] = [("it", 0), ("_1", 0), ("_2", 1), ("_3", 2)];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Says whether the walk reads a node at once: a name, a literal, or a text and a constant with no code inside.
    pub(super) fn is_single_value(&self, syntax_node: Node<'tree>, node_kind: RubyKind) -> bool {
        match node_kind {
            RubyKind::Identifier
            | RubyKind::Constant
            | RubyKind::InstanceVariable
            | RubyKind::GlobalVariable
            | RubyKind::OwnObject
            | RubyKind::TrueWord
            | RubyKind::Literal
            | RubyKind::OwnPath
            | RubyKind::Symbol
            | RubyKind::TextPart
            | RubyKind::HeredocStart => true,
            RubyKind::Text | RubyKind::BareText => !self.has_inner_code(syntax_node),
            RubyKind::ScopedConstant => is_constant_path(self.node_text(syntax_node)),
            _ => false,
        }
    }

    /// Reads a node with a single value. A literal gets its value once the node around it asks for it.
    pub(super) fn read_single_value(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'tree> {
        let name_node = open_node.node;
        let mut child_reading = ChildReading {
            node: name_node,
            kind: open_node.kind,
            field: open_node.field,
            value: UNKNOWN_EXPRESSION,
            key: UNKNOWN_EXPRESSION,
        };

        // read a name that the code declares or uses
        match open_node.kind {
            RubyKind::Identifier if self.is_declared_name(open_node.field) => self.declare_name(name_node),
            RubyKind::Identifier => {
                child_reading.value = self.read_identifier(name_node);
                self.limit_checked_value(&mut child_reading);
            }

            // read a constant, and a property of the own object
            RubyKind::Constant | RubyKind::ScopedConstant if !self.is_declared_constant(open_node.field) => {
                child_reading.value = self.read_constant(name_node);
            }
            RubyKind::InstanceVariable if !is_assigned_node(self.outer_kind(), open_node.field) => {
                child_reading.value = self.read_instance_variable(self.node_text(name_node));
                self.limit_checked_value(&mut child_reading);
            }

            // read a global variable, and the text of a heredoc
            RubyKind::GlobalVariable if !is_assigned_node(self.outer_kind(), open_node.field) => {
                child_reading.value = self.read_global_variable(self.node_text(name_node));
            }
            RubyKind::HeredocStart => return self.read_heredoc(child_reading),

            // declare the variable of a pattern such as `{ day: }`, whose key has no value after it
            RubyKind::Symbol if self.is_pattern_key_without_value(open_node.field) => {
                let variable_name = self.to_symbol_name(name_node);
                self.scoped_variables.set_variable(variable_name, UNKNOWN_EXPRESSION);
            }
            _ => {}
        }
        child_reading
    }

    /// Returns the value of a read child.
    pub(super) fn child_value(&mut self, child_reading: &ChildReading<'tree>) -> FactId {
        let single_value = match child_reading.kind {
            RubyKind::BareText if self.has_inner_code(child_reading.node) => return child_reading.value,
            RubyKind::Symbol | RubyKind::BareText => {
                let symbol_name = self.fact_builder.intern(self.to_symbol_name(child_reading.node));
                Expression::Text(symbol_name)
            }
            RubyKind::Text if !self.has_inner_code(child_reading.node) => {
                return self.read_known_text(child_reading.node);
            }
            RubyKind::TrueWord => return self.fact_builder.add_text(TRUE_TEXT),
            RubyKind::Literal => return CONSTANT_EXPRESSION,
            RubyKind::OwnObject => return self.code_context.own_value,
            RubyKind::OwnPath => Expression::OwnPath,
            _ => return child_reading.value,
        };
        self.fact_builder.share_expression(single_value)
    }

    /// Says whether a text has code in it that adds a value, as `"Bike #{name}"` has.
    pub(super) fn has_inner_code(&self, text_node: Node<'tree>) -> bool {
        self.node_text(text_node).contains("#{")
    }

    /// Returns the name of a symbol such as `:total`, of an argument such as `total:` and of a word in `%i[total]`.
    pub(super) fn to_symbol_name(&self, symbol_node: Node<'tree>) -> &'source str {
        let symbol_text = self.node_text(symbol_node);
        symbol_text.strip_prefix(':').unwrap_or(symbol_text)
    }

    /// Returns the value of a name: a variable, a parameter with no name, or a call of a method with no argument.
    fn read_identifier(&mut self, name_node: Node<'tree>) -> FactId {
        let written_name = self.node_text(name_node);
        if let Some(variable_value) = self.scoped_variables.find_variable(written_name) {
            return variable_value;
        }
        if let Some(parameter_value) = self.find_unnamed_parameter(written_name) {
            return parameter_value;
        }

        // leave out what says nothing about the project. the name `private` hides the methods below it
        self.read_visibility_name(name_node, written_name);
        if IGNORED_NAMES.contains(&written_name) {
            return UNKNOWN_EXPRESSION;
        }
        match written_name {
            "__dir__" => self.fact_builder.share_expression(Expression::OwnFolder),
            "__FILE__" => self.fact_builder.share_expression(Expression::OwnPath),
            "__LINE__" | "__method__" | "__ENCODING__" => CONSTANT_EXPRESSION,
            _ => self.read_bare_name(name_node, written_name),
        }
    }

    /// Returns the value of a name that is no variable of the code. In a template it can be a variable that the code
    /// around the template passes.
    pub(super) fn read_bare_name(&mut self, name_node: Node<'tree>, written_name: &'source str) -> FactId {
        if self.is_in_class_body() {
            self.mix_in_library_module(written_name);
        }

        // take the call alone outside a template
        let call_value = self.add_own_method_call(name_node, written_name, EMPTY_LIST);
        let can_be_passed = matches!(self.ruby_source, RubySource::Template { .. })
            && self.code_context.own_value == UNKNOWN_EXPRESSION
            && !written_name.ends_with(['?', '!']);
        if !can_be_passed {
            return call_value;
        }

        // keep both values, and read the next place that names the variable as the same choice
        let variable_name = self.fact_builder.intern(written_name);
        let passed_value = self
            .fact_builder
            .share_expression(Expression::PassedVariable(variable_name));
        let named_value = self.fact_builder.add_choice(&[passed_value, call_value]);
        self.scoped_variables.set_variable(written_name, named_value);
        named_value
    }

    /// Writes down a call of a method on the own object, or of a function outside every type.
    pub(super) fn add_own_method_call(
        &mut self,
        name_node: Node<'tree>,
        method_name: &'source str,
        argument_list: FactId,
    ) -> FactId {
        let method_name = self.fact_builder.intern(method_name);
        let own_value = self.code_context.own_value;
        let call_expression = if own_value == UNKNOWN_EXPRESSION {
            Expression::FunctionCall {
                function_name: method_name,
                namespace_name: NO_FACT,
                argument_list,
            }
        } else {
            Expression::Call {
                object_value: own_value,
                method_name,
                argument_list,
            }
        };

        // keep one value for all calls with no argument, because each one returns the same
        let call_line = to_line_number(to_line(name_node));
        if argument_list != EMPTY_LIST {
            return self.fact_builder.add_call(call_expression, call_line);
        }
        let call_value = self.fact_builder.share_expression(call_expression);
        self.fact_builder.add_operation(call_value, call_line);
        call_value
    }

    /// Returns the value of a constant and keeps its line, because the file depends on what declares it.
    pub(super) fn read_constant(&mut self, constant_node: Node<'tree>) -> FactId {
        let constant_value = self.read_constant_name(self.node_text(constant_node));
        let constant_line = to_line_number(to_line(constant_node));
        self.fact_builder.add_operation(constant_value, constant_line);
        constant_value
    }

    /// Returns the value of a constant's name. The link step finds what it names, because any file can declare it.
    pub(super) fn read_constant_name(&mut self, written_name: &'source str) -> FactId {
        let (constant_name, constant_scopes) = match written_name.strip_prefix(TOP_LEVEL_SIGN) {
            Some(constant_name) => (constant_name, NO_FACT),
            None => (written_name, self.code_context.constant_scopes),
        };
        let constant_name = self.fact_builder.intern(constant_name);
        self.fact_builder.share_expression(Expression::ConstantName {
            constant_name,
            namespace_name: constant_scopes,
        })
    }

    /// Returns the value of `@rental`: what the code above assigned, or a property of the own object.
    pub(super) fn read_instance_variable(&mut self, variable_name: &'source str) -> FactId {
        if let Some(variable_value) = self.scoped_variables.find_variable(variable_name) {
            return variable_value;
        }

        // take a variable outside every type as one that a controller passes to its template
        let property_name = self.fact_builder.intern(variable_name);
        let Some(open_type) = self.open_types.last() else {
            return self
                .fact_builder
                .share_expression(Expression::PassedVariable(property_name));
        };

        // read the variable of the object
        let own_object = Expression::OwnObject(open_type.type_id);
        let object_value = self.fact_builder.share_expression(own_object);
        self.fact_builder.share_expression(Expression::Property {
            object_value,
            property_name,
        })
    }

    /// Returns the value of `$redis`, which counts as a constant of the whole program.
    fn read_global_variable(&mut self, variable_name: &'source str) -> FactId {
        let first_letter = variable_name.as_bytes().get(1);
        if !first_letter.is_some_and(u8::is_ascii_lowercase) {
            return UNKNOWN_EXPRESSION;
        }
        let constant_name = self.fact_builder.intern(variable_name);
        self.fact_builder.share_expression(Expression::ConstantName {
            constant_name,
            namespace_name: NO_FACT,
        })
    }

    /// Returns the value of `it` or `_1` in a block that names no parameters.
    fn find_unnamed_parameter(&mut self, written_name: &str) -> Option<FactId> {
        let open_block = self
            .open_code
            .last()
            .filter(|open_code| open_code.closure_id != NO_FACT && !open_code.has_named_parameters)?;
        let mut unnamed_parameters = UNNAMED_PARAMETERS.iter();
        let (_, parameter_index) = unnamed_parameters.find(|(parameter_name, _)| *parameter_name == written_name)?;
        Some(self.fact_builder.share_expression(Expression::ClosureParameter {
            context_id: open_block.closure_id,
            parameter_index: *parameter_index,
        }))
    }

    /// Says whether a name in lower case names a called method or something that the code declares. Such a name has no
    /// value to read.
    fn is_declared_name(&self, field_number: u16) -> bool {
        match self.outer_kind() {
            RubyKind::Call => field_number == RUBY_FIELDS.method,
            RubyKind::SingletonMethod => field_number == RUBY_FIELDS.name || field_number == RUBY_FIELDS.object,
            RubyKind::Method
            | RubyKind::OptionalParameter
            | RubyKind::KeywordParameter
            | RubyKind::SplatParameter
            | RubyKind::BlockParameter => field_number == RUBY_FIELDS.name,
            RubyKind::For | RubyKind::When => field_number == RUBY_FIELDS.pattern,
            RubyKind::Parameters
            | RubyKind::DestructuredParameter
            | RubyKind::Alias
            | RubyKind::ExceptionVariable
            | RubyKind::Pattern => true,
            outer_kind => is_assigned_node(outer_kind, field_number),
        }
    }

    /// Says whether the walk is at the key of a pattern that gives the key no value.
    fn is_pattern_key_without_value(&self, field_number: u16) -> bool {
        self.open_nodes.last().is_some_and(|pattern_node| {
            pattern_node.kind == RubyKind::Pattern
                && field_number == RUBY_FIELDS.key
                && to_field(pattern_node.node, RUBY_FIELDS.value).is_none()
        })
    }

    /// Gives a declared name its value if it has one at once: a plain parameter, or the name in a pattern.
    fn declare_name(&mut self, name_node: Node<'tree>) {
        let written_name = self.node_text(name_node);
        match self.outer_kind() {
            RubyKind::Parameters => {
                let parameter_index = self.next_parameter_index();
                self.declare_parameter(written_name, parameter_index, None, None);
            }

            // forget the value of a name that a pattern fills
            RubyKind::ExceptionVariable | RubyKind::Pattern | RubyKind::When => {
                self.scoped_variables.set_variable(written_name, UNKNOWN_EXPRESSION);
            }
            _ => {}
        }
    }

    /// Says whether a constant names a called method or something that the code declares. Such a name has no value to
    /// read.
    fn is_declared_constant(&self, field_number: u16) -> bool {
        match self.outer_kind() {
            RubyKind::Class | RubyKind::Module => field_number == RUBY_FIELDS.name,
            RubyKind::SingletonMethod => field_number == RUBY_FIELDS.object,
            RubyKind::Call => field_number == RUBY_FIELDS.method,
            outer_kind => is_assigned_node(outer_kind, field_number),
        }
    }
}

/// Says whether the text of a constant holds nothing but constants, as `Billing::Invoice` does.
fn is_constant_path(constant_text: &str) -> bool {
    let first_text = constant_text.trim_start_matches(':');
    first_text.starts_with(|first_letter: char| first_letter.is_uppercase())
        && constant_text
            .chars()
            .all(|name_letter| name_letter.is_alphanumeric() || name_letter == '_' || name_letter == ':')
}
