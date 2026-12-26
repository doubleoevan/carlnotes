//! Reads the parameters of the methods and the blocks of a Ruby file.

use tree_sitter::Node;

use super::{ChildReading, OpenNode, RubyReader, find_child};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_ruby_kind};
use crate::syntax_tree::list_syntax_children;
use crate::untyped_languages::facts::{Expression, FactId, NO_FACT, ParameterKey, UNKNOWN_EXPRESSION, to_fact_id};

/// Lists the class methods of a module that Ruby calls with the class that takes the module in. The names are as the
/// facts give them.
const MODULE_HOOKS: [&str; 3] = ["::extended", "::included", "::prepended"];

/// Starts a parameter that takes every other argument with a label.
const LABELED_SPLAT_SIGN: &str = "**";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Counts the parameters before the walk's position in the list that the walk is inside of.
    pub(super) fn next_parameter_index(&self) -> u32 {
        let first_child_index = self
            .open_nodes
            .last()
            .map_or(0, |list_node| list_node.first_child_index);
        to_fact_id(self.child_readings.len().saturating_sub(first_child_index))
    }

    /// Reads a parameter that is more than a name: one with a default value or a label, a list of the other arguments,
    /// or names in brackets.
    pub(super) fn read_parameter(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) {
        let list_node = self.open_nodes.last();
        let first_child_index = list_node.map_or(0, |list_node| list_node.first_child_index);
        let parameter_index = to_fact_id(open_node.first_child_index.saturating_sub(first_child_index));

        // give all names in brackets their parts at the outer brackets
        if open_node.kind == RubyKind::DestructuredParameter {
            let is_outer_pattern = list_node.is_none_or(|outer_node| outer_node.kind != open_node.kind);
            if is_outer_pattern {
                self.declare_parameter_parts(open_node, parameter_index);
            }
            return;
        }

        // remember a method that takes any number of arguments. `**options` takes only those with a label
        let parameter_text = self.node_text(open_node.node);
        if open_node.kind == RubyKind::SplatParameter && !parameter_text.starts_with(LABELED_SPLAT_SIGN) {
            self.mark_variadic_function();
        }

        // expect a name, because `*` and `&` can stand alone
        let Some(name_child) = find_child(child_readings, RUBY_FIELDS.name) else {
            return;
        };
        let parameter_name = self.node_text(name_child.node);

        // declare the name with its value or its label
        match open_node.kind {
            RubyKind::OptionalParameter | RubyKind::KeywordParameter => {
                let default_value =
                    find_child(child_readings, RUBY_FIELDS.value).map(|value_child| self.child_value(value_child));
                let has_label = open_node.kind == RubyKind::KeywordParameter;
                let argument_label = has_label.then(|| self.fact_builder.intern(parameter_name));
                self.declare_parameter(parameter_name, parameter_index, argument_label, default_value);
            }

            // a list of arguments and a passed block have no value of their own
            _ => self.scoped_variables.set_variable(parameter_name, UNKNOWN_EXPRESSION),
        }
    }

    /// Marks the method around the walk's position as one that takes any number of arguments.
    fn mark_variadic_function(&mut self) {
        let open_method = self
            .open_code
            .last()
            .filter(|open_code| open_code.closure_id == NO_FACT);

        // code outside of every method has no number
        let function_id = open_method.map(|open_code| open_code.function_id);
        let function_id = function_id.filter(|function_id| *function_id != NO_FACT);
        self.fact_builder.file_facts.variadic_functions.extend(function_id);
    }

    /// Gives a parameter its value: what the caller passes, or the default value.
    pub(super) fn declare_parameter(
        &mut self,
        parameter_name: &'source str,
        parameter_index: u32,
        argument_label: Option<FactId>,
        default_value: Option<FactId>,
    ) {
        let passed_value = self.read_passed_value(parameter_name, parameter_index, argument_label);
        let parameter_value = match default_value {
            Some(default_value) if default_value != UNKNOWN_EXPRESSION && passed_value != UNKNOWN_EXPRESSION => {
                self.fact_builder.add_choice(&[passed_value, default_value])
            }
            _ => passed_value,
        };
        self.scoped_variables.set_variable(parameter_name, parameter_value);
        if let Some(open_code) = self.open_code.last_mut() {
            open_code.has_named_parameters = true;
        }
    }

    /// Returns what the caller passes for a parameter. A comment or a signature above the method can name its type.
    fn read_passed_value(
        &mut self,
        parameter_name: &str,
        parameter_index: u32,
        argument_label: Option<FactId>,
    ) -> FactId {
        let Some(open_code) = self.open_code.last().copied() else {
            return UNKNOWN_EXPRESSION;
        };

        // take the row that a RABL template gives to a block
        if parameter_index == 0 && self.code_context.row_value != UNKNOWN_EXPRESSION {
            return self.code_context.row_value;
        }
        if open_code.closure_id != NO_FACT {
            return self.fact_builder.add_expression(Expression::ClosureParameter {
                context_id: open_code.closure_id,
                parameter_index,
            });
        }
        if open_code.function_id == NO_FACT {
            return UNKNOWN_EXPRESSION;
        }

        // take the request that a Rack app gets
        if open_code.is_request_method && parameter_index == 0 {
            let request_value = Expression::RequestValue { has_server_keys: true };
            return self.fact_builder.add_expression(request_value);
        }

        // take the class that includes the module for `base` in `def self.included(base)`
        if parameter_index == 0 && self.is_module_hook(open_code.function_id) {
            return self.share_own_class();
        }

        // join the declared type with the values that the callers pass
        let parameter_key = argument_label.map_or(ParameterKey::Index(parameter_index), ParameterKey::Label);
        let passed_value = self.fact_builder.add_expression(Expression::Parameter {
            function_index: open_code.function_id,
            parameter_key,
        });
        let declared_type = self.scoped_variables.doc_comment_type(parameter_name);
        self.fact_builder.join_declared_type(declared_type, passed_value)
    }

    /// Says whether a method is one that Ruby calls when a class takes the module in.
    fn is_module_hook(&self, function_id: FactId) -> bool {
        let function_fact = self.fact_builder.file_facts.functions.get(function_id as usize);
        function_fact.is_some_and(|function_fact| {
            let method_name = self.fact_builder.name_text(function_fact.name);
            MODULE_HOOKS.contains(&method_name)
        })
    }

    /// Gives the names in brackets the parts of one parameter, as `|(rental, total), index|` does.
    fn declare_parameter_parts(&mut self, open_node: &OpenNode<'tree>, parameter_index: u32) {
        let passed_value = self.read_passed_value("", parameter_index, None);
        let part_value = self
            .fact_builder
            .add_value_part(Expression::Element(passed_value), passed_value);

        // set each name to a part of the value
        for name_node in list_pattern_names(open_node.node) {
            self.scoped_variables
                .set_variable(self.node_text(name_node), part_value);
        }

        // remember that the block names its parameters
        if let Some(open_code) = self.open_code.last_mut() {
            open_code.has_named_parameters = true;
        }
    }
}

/// Lists the names in a pattern of parameters, which can hold a pattern of its own.
fn list_pattern_names(pattern_node: Node<'_>) -> Vec<Node<'_>> {
    let mut name_nodes = Vec::new();
    let mut open_patterns = vec![pattern_node];
    while let Some(open_pattern) = open_patterns.pop() {
        for part_node in list_syntax_children(open_pattern) {
            match to_ruby_kind(part_node) {
                RubyKind::Identifier => name_nodes.push(part_node),
                _ => open_patterns.push(part_node),
            }
        }
    }
    name_nodes
}
