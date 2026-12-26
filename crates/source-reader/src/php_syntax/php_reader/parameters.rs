//! Reads the parameters of a PHP file's functions, methods and closures.

use tree_sitter::Node;

use super::{ChildReading, OpenFunction, PhpReader};
use crate::php_syntax::declared_types::join_types;
use crate::php_syntax::node_kinds::PhpKind;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::syntax_tree::list_syntax_children;
use crate::untyped_languages::facts::{AttributeTarget, Expression, NO_FACT, UNKNOWN_EXPRESSION, to_fact_id};
use crate::untyped_languages::name_words::to_last_part;

/// Starts the name of a model's local scope, such as `scopeOpen`.
const SCOPE_START: &str = "scope";

/// Names the attribute that marks a local scope of any name.
const SCOPE_ATTRIBUTE: &str = "Scope";

/// Names the class of the query that a local scope gets.
const SCOPE_QUERY_CLASS: &str = r"Illuminate\Database\Eloquent\Builder";

/// Lists the ends of a controller's own name and of its namespace.
const CONTROLLER_ENDINGS: [&str; 2] = ["Controller", "Controllers"];

/// Names the node that says who can call a method.
const VISIBILITY_KIND: &str = "visibility_modifier";

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Says whether a route can call a method: a public method of a controller. A class says that it is a controller in
    /// its name or in its namespace.
    pub(super) fn is_route_action(&self, method_node: Node<'tree>) -> bool {
        let outer_type = self.fact_builder.file_facts.types.get(self.current_type() as usize);
        let class_name = outer_type.map_or("", |type_fact| self.fact_builder.name_text(type_fact.name));
        let is_controller = class_name.split(NAME_SEPARATOR).any(|name_part| {
            CONTROLLER_ENDINGS
                .iter()
                .any(|name_ending| name_part.ends_with(name_ending))
        });

        // count a method as public unless it says something else
        is_controller
            && !list_syntax_children(method_node).into_iter().any(|child_node| {
                child_node.kind() == VISIBILITY_KIND && !self.node_text(child_node).eq_ignore_ascii_case("public")
            })
    }

    /// Says whether the function around the walk's position is a local scope: a method such as `scopeOpen` or one with
    /// the attribute `#[Scope]`.
    fn is_local_scope(&self, open_function: OpenFunction<'source>) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let Some(function_fact) = file_facts.functions.get(open_function.function_id as usize) else {
            return false;
        };
        if open_function.closure_id != NO_FACT || function_fact.owner == NO_FACT {
            return false;
        }

        // read the attributes of the method, which come right before its parameters
        let scope_target = AttributeTarget::Function(open_function.function_id);
        let last_attributes = file_facts.attributes.iter().rev();
        let mut own_attributes = last_attributes.take_while(|attribute_fact| attribute_fact.target == scope_target);
        let has_attribute = own_attributes.any(|attribute_fact| {
            to_last_part(self.fact_builder.name_text(attribute_fact.class_name)) == SCOPE_ATTRIBUTE
        });

        // look for the name of any other local scope, such as `scopeOpen`
        let method_name = self.fact_builder.name_text(function_fact.name);
        let scope_name = method_name.strip_prefix(SCOPE_START).unwrap_or_default();
        has_attribute || scope_name.starts_with(|first_character: char| first_character.is_ascii_uppercase())
    }

    /// Reads a parameter and gives its variable the declared type.
    pub(super) fn read_parameter(&mut self, parameter_index: usize, child_readings: &[ChildReading<'tree>]) {
        let Some(name_child) = child_readings
            .iter()
            .find(|child_reading| child_reading.kind == PhpKind::Variable)
        else {
            return;
        };

        // join the type in the code with the one in the function's comment
        let parameter_name = self.to_variable_name(name_child.node);
        let written_type = self.read_written_type(child_readings);
        let mut declared_type = join_types(written_type, self.scoped_variables.doc_comment_type(parameter_name));

        // give the first parameter of a local scope the type of a query, because it often declares none
        let open_function = self.open_functions.last().copied();
        let is_scope_query =
            parameter_index == 0 && open_function.is_some_and(|open_function| self.is_local_scope(open_function));
        if is_scope_query {
            if declared_type.class_name == NO_FACT {
                declared_type.class_name = self.fact_builder.intern(SCOPE_QUERY_CLASS);
            }

            // keep the name of the query's variable for the end of the function
            if let Some(scope_function) = self.open_functions.last_mut() {
                scope_function.scope_query_name = Some(parameter_name);
            }
        }

        // expect no loaded relations on the row of a route or on the query of a scope. the rest of the file says
        // nothing about either
        let is_route_row = open_function.is_some_and(|open_function| open_function.is_route_action);
        declared_type.has_no_relations_loaded = !declared_type.is_none() && (is_scope_query || is_route_row);

        // take the parameter of a closure from the call that receives it, which knows more than the declared type
        let closure_id = open_function.map_or(NO_FACT, |open_function| open_function.closure_id);
        let received_value = if closure_id == NO_FACT {
            UNKNOWN_EXPRESSION
        } else {
            self.fact_builder.add_expression(Expression::ClosureParameter {
                context_id: closure_id,
                parameter_index: to_fact_id(parameter_index),
            })
        };

        // give the variable the value of both
        let parameter_value = self.fact_builder.join_declared_type(declared_type, received_value);
        self.scoped_variables.set_variable(parameter_name, parameter_value);
    }

    /// Reads a parameter that declares a property of its class.
    pub(super) fn read_promoted_parameter(
        &mut self,
        parameter_node: Node<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) {
        let Some(name_child) = child_readings
            .iter()
            .find(|child_reading| child_reading.kind == PhpKind::Variable)
        else {
            return;
        };

        // join the types that the code and its comments write. a comment above the parameter or the constructor can say
        // more
        let property_name = self.to_variable_name(name_child.node);
        let doc_comment_type = join_types(
            self.doc_comment_property_type,
            self.scoped_variables.doc_comment_type(property_name),
        );
        let declared_type = join_types(self.read_written_type(child_readings), doc_comment_type);
        let is_writable_outside = self.is_writable_outside(parameter_node);
        self.add_property(property_name, declared_type, NO_FACT, is_writable_outside);

        // give the parameter the same value as the property
        let parameter_value = self.fact_builder.join_declared_type(declared_type, UNKNOWN_EXPRESSION);
        self.scoped_variables.set_variable(property_name, parameter_value);
    }
}
