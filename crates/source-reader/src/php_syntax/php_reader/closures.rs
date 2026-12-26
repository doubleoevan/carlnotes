//! Reads the closures of a PHP file and the variables that they share with the code around them.

use super::{ChildReading, OpenFunction, PhpReader};
use crate::php_syntax::node_kinds::{PhpKind, to_php_kind};
use crate::untyped_languages::facts::{ContextKind, Expression, FactId, UNKNOWN_EXPRESSION};

impl<'tree> PhpReader<'_, 'tree> {
    /// Enters a closure. A closure of one expression reads every variable of the code around it.
    pub(super) fn enter_closure(&mut self, node_kind: PhpKind) {
        let closure_id = self.fact_builder.open_context(ContextKind::Closure, UNKNOWN_EXPRESSION);
        self.open_functions.push(OpenFunction {
            function_id: self.fact_builder.current_function,
            closure_id,
            scope_query_name: None,
            is_route_action: false,
        });
        self.scoped_variables.open_scope(node_kind == PhpKind::ArrowFunction);
    }

    /// Leaves a closure and returns the value that holds it.
    pub(super) fn leave_closure(&mut self, node_kind: PhpKind, child_readings: &[ChildReading<'tree>]) -> FactId {
        if node_kind == PhpKind::ArrowFunction {
            self.read_return(child_readings.last().map(std::slice::from_ref).unwrap_or_default());
        }

        // go on with the variables around the closure. the ones that it takes by reference can hold its last values
        let last_values = self.scoped_variables.close_scope();
        self.scoped_variables
            .join_last_values(&mut self.fact_builder, last_values);

        // return the closure by the index of its context
        let Some(open_function) = self.open_functions.pop() else {
            return UNKNOWN_EXPRESSION;
        };
        self.fact_builder
            .add_expression(Expression::Closure(open_function.closure_id))
    }

    /// Gives a closure the variables that it takes from the code around it.
    pub(super) fn read_captured_variables(&mut self, child_readings: &[ChildReading<'tree>]) {
        for child_reading in child_readings {
            // take the variable out of a reference such as `&$total`
            let variable_node = match child_reading.kind {
                PhpKind::Variable => Some(child_reading.node),
                _ => child_reading.node.named_child(0),
            };

            // give the closure's variable the value of the one outside
            let is_variable = variable_node.is_some_and(|syntax_node| to_php_kind(syntax_node) == PhpKind::Variable);
            if let Some(variable_node) = variable_node.filter(|_| is_variable) {
                let variable_name = self.to_variable_name(variable_node);
                let captured_value = self
                    .scoped_variables
                    .find_captured_variable(variable_name)
                    .unwrap_or(UNKNOWN_EXPRESSION);
                self.scoped_variables.set_variable(variable_name, captured_value);

                // share a reference, because the outer code gets what the closure leaves in the variable
                if child_reading.kind != PhpKind::Variable {
                    self.scoped_variables.share_variable(variable_name);
                }
            }
        }
    }
}
