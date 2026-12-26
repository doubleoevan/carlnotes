//! Reads the blocks and the lambdas of a Ruby file.

use tree_sitter::Node;

use super::block_code::{BlockCode, FILTER_MACRO};
use super::open_nodes::RoutePart;
use super::{ChildReading, OpenCode, OpenNode, RubyReader, find_child};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{first_syntax_child, list_syntax_children, to_line};
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, ContextKind, DeclaredType, EMPTY_LIST, Expression, FactId, FunctionFact, NO_FACT,
    UNKNOWN_EXPRESSION, to_fact_id,
};

/// Limits the children of a call that the search for its object and its method reads. Both stand in front of the
/// arguments.
const MAXIMUM_CALL_PARTS: usize = 8;

/// Lists the methods that return a method by its name.
const NAMING_METHODS: [&str; 2] = ["method", "public_method"];

/// Holds what a block belongs to.
pub(super) struct BlockCall<'source, 'tree> {
    /// Holds the call's node.
    pub(super) call_node: Node<'tree>,
    /// Holds the name of the called method.
    pub(super) method_name: &'source str,
    /// Holds the object before the dot, or none.
    pub(super) receiver: Option<ChildReading<'tree>>,
    /// Holds the first argument, or none.
    pub(super) first_argument: Option<ChildReading<'tree>>,
}

impl BlockCall<'_, '_> {
    /// Returns the line where the call starts.
    pub(super) fn to_line(&self) -> u32 {
        to_line_number(to_line(self.call_node))
    }
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Opens the code of a block or a lambda. The block inside `->(day) { … }` is the lambda's own code.
    pub(super) fn enter_block(&mut self, open_node: &OpenNode<'tree>) {
        if self.outer_kind() == RubyKind::Lambda {
            return;
        }
        let outer_context = open_node.outer_context;
        let mut open_code = OpenCode {
            function_id: self.fact_builder.current_function,
            ..OpenCode::default()
        };

        // ask the call around the block what its code is
        match self.find_block_code(open_node.node) {
            BlockCode::ClassBody { declares_class_methods } => {
                self.code_context.declares_class_methods = declares_class_methods;
                open_code.function_id = NO_FACT;
                self.fact_builder.current_context = NO_FACT;
            }

            // open a method that has a name
            BlockCode::Method { method_name, own_value } => {
                self.code_context.own_value = own_value;
                open_code.function_id = self.add_function(method_name, DeclaredType::NONE);
                self.fact_builder.current_context = NO_FACT;
            }

            // open a closure in the code around it. a method that it declares belongs to the object that runs it
            BlockCode::Closure { own_value } => {
                self.code_context.own_value = own_value;
                self.code_context.declares_block_methods = true;
                self.fact_builder.current_context = outer_context;
                self.open_call_context(open_node.kind);
                self.enter_row_block();
                open_code.closure_id = self.fact_builder.open_context(ContextKind::Closure, UNKNOWN_EXPRESSION);

                // ask the call that takes the block what the block is
                if let Some(block_call) = self.find_block_call(1) {
                    self.keep_open_shell(&block_call, open_code.closure_id);
                    if self.is_inner_route(&block_call) {
                        open_code.route_part = RoutePart::InnerRoute;
                    }
                    open_code.returned_parameter = match block_call.method_name {
                        "tap" => Some(0),
                        "each_with_object" => Some(1),
                        _ => None,
                    };
                }

                // count the block of a route as a function, because it renders a template like the method of a
                // controller
                if let Some(route_call) = self.find_route_call() {
                    let route_name = self.intern_route_name(&route_call);
                    open_code.function_id = self.add_function(route_name, DeclaredType::NONE);
                    open_code.route_part = match route_call.method_name {
                        FILTER_MACRO => RoutePart::Filter,
                        _ => RoutePart::Route,
                    };
                }
            }
        }

        // open the scope of the block's variables, which also reads the ones around the block
        self.fact_builder.current_function = open_code.function_id;
        self.open_code.push(open_code);
        self.scoped_variables.open_scope(true);
    }

    /// Opens what a call with no receiver says about its block: `loop` repeats it until a `break`, and the code of a
    /// lambda in a loop runs on its own.
    fn open_call_context(&mut self, block_kind: RubyKind) {
        let block_call = self.find_block_call(1);
        let function_name = block_call.map_or("", |block_call| match block_call.receiver {
            Some(_) => "",
            None => block_call.method_name,
        });
        let is_lambda = block_kind == RubyKind::Lambda || matches!(function_name, "lambda" | "proc");

        // open a loop for `loop`, and a batch for a lambda, which runs apart from the loop around it
        if function_name == "loop" {
            self.fact_builder
                .open_context(ContextKind::ConditionLoop, UNKNOWN_EXPRESSION);
        } else if is_lambda && self.fact_builder.current_context != NO_FACT {
            self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
        }
    }

    /// Closes the code of a block and returns the block's value, or nothing for a method and a part of a class.
    pub(super) fn leave_block(
        &mut self,
        open_node: &OpenNode<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let block_body = find_child(child_readings, RUBY_FIELDS.body);
        let returned_value = block_body.map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));
        if self.outer_kind() == RubyKind::Lambda && open_node.kind == RubyKind::Block {
            return returned_value;
        }

        // take the array of the last statement if the call joins the arrays of its block
        let last_statement = block_body.and_then(|child_reading| list_syntax_children(child_reading.node).pop());
        let returned_value = match last_statement {
            Some(last_statement) => self.read_block_result(returned_value, last_statement),
            None => returned_value,
        };

        // give a closure its result, which can be the page of a route
        let returned_value = self.find_returned_parameter(child_readings).unwrap_or(returned_value);
        self.keep_route_text(child_readings, returned_value);
        let closed_code = self.leave_code();

        // return the closure itself
        if closed_code.closure_id != NO_FACT {
            self.fact_builder
                .set_closure_result(closed_code.closure_id, returned_value);
            return self
                .fact_builder
                .add_expression(Expression::Closure(closed_code.closure_id));
        }

        // keep what a method returns. the code of a class is no value that can change
        if closed_code.function_id == NO_FACT {
            return CONSTANT_EXPRESSION;
        }
        self.fact_builder
            .add_returned_value(closed_code.function_id, returned_value);
        UNKNOWN_EXPRESSION
    }

    /// Returns the last value of the parameter that a call such as `tap` returns in place of the block's own result.
    fn find_returned_parameter(&self, child_readings: &[ChildReading<'tree>]) -> Option<FactId> {
        let parameter_index = self.open_code.last()?.returned_parameter?;
        let parameter_list = find_child(child_readings, RUBY_FIELDS.parameters)?;
        let parameter_node = *list_syntax_children(parameter_list.node).get(parameter_index)?;
        self.scoped_variables.find_variable(self.node_text(parameter_node))
    }

    /// Closes a body and the scope of its variables, and goes on in the code around it.
    pub(super) fn leave_code(&mut self) -> OpenCode {
        let closed_code = self.open_code.pop().unwrap_or_default();
        let outer_function = self.open_code.last().map_or(NO_FACT, |open_code| open_code.function_id);
        if closed_code.function_id != NO_FACT && closed_code.function_id != outer_function {
            self.keep_instance_variables(closed_code.function_id);
        }

        // give the variables that a block changed to the code around it
        let last_values = self.scoped_variables.close_scope();
        self.scoped_variables
            .join_last_values(&mut self.fact_builder, last_values);
        self.fact_builder.current_function = outer_function;
        self.close_response();
        closed_code
    }

    /// Adds a method or a function of the file and returns its index.
    pub(super) fn add_function(&mut self, function_name: FactId, return_type: DeclaredType) -> FactId {
        let file_functions = &mut self.fact_builder.file_facts.functions;
        file_functions.push(FunctionFact {
            name: function_name,
            owner: self.open_types.last().map_or(NO_FACT, |open_type| open_type.type_id),
            return_type,
            returned_values: Vec::new(),
        });
        to_fact_id(file_functions.len() - 1)
    }

    /// Finds the call around the walk's position that takes a block, by its distance. The innermost open node has the
    /// distance one.
    pub(super) fn find_block_call(&self, call_distance: usize) -> Option<BlockCall<'source, 'tree>> {
        let call_index = self.open_nodes.len().checked_sub(call_distance)?;
        let call_node = self.open_nodes.get(call_index)?;
        if call_node.kind != RubyKind::Call {
            return None;
        }

        // take the children that the walk read before the block
        let call_children_end = self
            .open_nodes
            .get(call_index + 1)
            .map_or(self.child_readings.len(), |inner_node| inner_node.first_child_index);
        let call_children = &self.child_readings[call_node.first_child_index..call_children_end];

        // look for the object and the method only in front of the arguments, because each argument can hold a block
        let first_call_children = &call_children[..call_children.len().min(MAXIMUM_CALL_PARTS)];
        let method_child = find_child(first_call_children, RUBY_FIELDS.method)?;
        Some(BlockCall {
            call_node: call_node.node,
            method_name: self.node_text(method_child.node),
            receiver: find_child(first_call_children, RUBY_FIELDS.receiver).copied(),
            first_argument: find_child(call_children, 0).copied(),
        })
    }

    /// Says whether `&block` or `&` passes on the block that the method itself gets.
    pub(super) fn passes_block_on(&self, argument_node: Node<'tree>) -> bool {
        first_syntax_child(argument_node).is_none_or(|block_node| {
            to_ruby_kind(block_node) == RubyKind::Identifier
                && self.scoped_variables.find_variable(self.node_text(block_node)) == Some(UNKNOWN_EXPRESSION)
        })
    }

    /// Reads what a call gets as its block: `&:total` calls the method on each item, and `&method(:total)` calls it with
    /// each item. A block that the code passes on is no value that can change.
    pub(super) fn read_block_argument(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let Some(method_child) = child_readings.first() else {
            return CONSTANT_EXPRESSION;
        };
        let method_value = self.child_value(method_child);
        let naming_method =
            to_field(method_child.node, RUBY_FIELDS.method).map_or("", |name_node| self.node_text(name_node));
        let (own_value, method_name) = match self.fact_builder.file_facts.expression(method_value) {
            Expression::Text(method_name) if method_child.kind == RubyKind::Symbol => (UNKNOWN_EXPRESSION, method_name),
            Expression::Call {
                object_value,
                method_name,
                argument_list: EMPTY_LIST,
            } if object_value == self.code_context.own_value && NAMING_METHODS.contains(&naming_method) => {
                (object_value, method_name)
            }
            _ => return CONSTANT_EXPRESSION,
        };

        // write the block that the name stands for
        let outer_context = self.fact_builder.current_context;
        let closure_id = self.fact_builder.open_context(ContextKind::Closure, UNKNOWN_EXPRESSION);
        let block_item = self.fact_builder.add_expression(Expression::ClosureParameter {
            context_id: closure_id,
            parameter_index: 0,
        });
        let call_expression = if own_value == UNKNOWN_EXPRESSION {
            Expression::Call {
                object_value: block_item,
                method_name,
                argument_list: EMPTY_LIST,
            }
        } else {
            Expression::Call {
                object_value: own_value,
                method_name,
                argument_list: self.fact_builder.file_facts.add_list(&[block_item]),
            }
        };

        // call the method in the block
        let call_line = to_line_number(to_line(method_child.node));
        let call_value = self.fact_builder.add_call(call_expression, call_line);
        let returned_value = self.read_block_result(call_value, method_child.node);
        self.fact_builder.set_closure_result(closure_id, returned_value);
        self.fact_builder.current_context = outer_context;
        self.fact_builder.add_expression(Expression::Closure(closure_id))
    }
}
