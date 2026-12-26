//! Reads the calls of a Ruby file and writes down their operations.

use tree_sitter::Node;

use super::{ChildReading, OpenNode, RubyReader, find_child, is_assigned_node, list_argument_children};
use crate::read_result::to_line_number;
use crate::ruby_syntax::gem_contents::GEM_CONTENTS;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind};
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION,
};
use crate::untyped_languages::name_words::holds_any_word;

/// Limits the arguments that a call keeps. The arguments past the limit count as one unknown value.
const MAXIMUM_ARGUMENTS: usize = 64;

/// Names the method that `total.(5)` calls.
const CALL_METHOD: &str = "call";

/// Names the call that runs the block of a method.
const YIELD_NAME: &str = "yield";

/// Lists the functions that Ruby, Rails or the gem async gives every object. A class rarely has a method with one of
/// the names.
pub(crate) const KERNEL_FUNCTIONS: [&str; 19] = [
    "Async",
    "Sync",
    "at_exit",
    "autoload",
    "catch",
    "eval",
    "exec",
    "fork",
    "load",
    "loop",
    "open",
    "printf",
    "require",
    "require_dependency",
    "require_relative",
    "sleep",
    "spawn",
    "system",
    "trap",
];

/// Lists the calls that say nothing about the project. None of them returns a value that a visitor can choose.
const IGNORED_CALLS: [&str; 8] = [
    "block_given?",
    "fail",
    "print",
    "puts",
    "raise",
    "rand",
    "throw",
    "warn",
];

/// Lists the methods whose call says something even if nothing is known of its object. They set a limit, find a class
/// or a method by a text, run code in a text, or mark html that a page prints as it is.
const KEPT_METHODS: [&str; 22] = [
    "__send__",
    "class_eval",
    "const_get",
    "constantize",
    "each_slice",
    "eval",
    "first",
    "html_safe",
    "instance_eval",
    "last",
    "limit",
    "method",
    "module_eval",
    "page",
    "per",
    "public_send",
    "safe_constantize",
    "sample",
    "send",
    "slice",
    "take",
    "try",
];

/// Lists the words in the name of a method that say that its value is safe in a query, as `quote_table_name` does.
const SAFE_QUERY_WORDS: [&str; 5] = ["escape", "prefix", "quote", "sanitize", "table"];

/// Holds what a call names.
#[derive(Clone, Copy)]
pub(super) struct CalledMethod<'source, 'tree> {
    /// Holds the name of the method.
    pub method_name: &'source str,
    /// Holds the node of the name, whose line is the line of the call.
    pub name_node: Node<'tree>,
    /// Marks the list of the arguments. A block is the last one.
    pub argument_list: FactId,
}

impl CalledMethod<'_, '_> {
    /// Returns the line of the call.
    pub(super) fn to_call_line(self) -> u32 {
        to_line_number(to_line(self.name_node))
    }
}

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Reads a call, writes down its operation and returns its result. For `rental.total = 5` it returns the object
    /// before the dot, because the assignment writes the call down.
    pub(super) fn read_call(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let receiver_child = find_child(child_readings, RUBY_FIELDS.receiver);
        if is_assigned_node(self.outer_kind(), open_node.field) {
            return receiver_child.map_or(self.code_context.own_value, |call_receiver| {
                self.child_value(call_receiver)
            });
        }

        // take the name of the method. `total.(5)` names none, and an operator as in `Sequel.~(paid)` has no reading
        let method_child = find_child(child_readings, RUBY_FIELDS.method);
        let method_node = open_node.node.child_by_field_id(RUBY_FIELDS.method);
        let called_method = CalledMethod {
            method_name: method_node.map_or(CALL_METHOD, |method_node| self.node_text(method_node)),
            name_node: method_node.unwrap_or(open_node.node),
            argument_list: self.read_arguments(child_readings),
        };
        if method_child.is_some_and(|method_child| method_child.kind == RubyKind::ParentCall) {
            return self.add_parent_call(&called_method);
        }
        self.keep_loading_arguments(called_method.method_name, called_method.argument_list);

        // tell a call on an object from one on the own object
        match receiver_child {
            Some(call_receiver) => {
                // read `base.has_many :tags` in the hook of a module like the same call in a class body
                if self.names_own_class(call_receiver) && self.read_class_call(open_node.node, &called_method) {
                    return UNKNOWN_EXPRESSION;
                }
                let object_value = self.child_value(call_receiver);
                self.find_known_call_result(call_receiver, object_value, &called_method, child_readings)
                    .unwrap_or_else(|| self.add_method_call(object_value, &called_method))
            }
            None => self.read_own_call(open_node, &called_method, child_readings),
        }
    }

    /// Finds the value of the first option with one of the names among the arguments of a call.
    pub(super) fn find_option_value(&self, argument_values: &[FactId], option_names: &[&str]) -> Option<FactId> {
        argument_values.iter().find_map(
            |given_value| match self.fact_builder.file_facts.expression(*given_value) {
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } if option_names.contains(&self.fact_builder.name_text(argument_name)) => Some(argument_value),
                _ => None,
            },
        )
    }

    /// Returns the list of a call's arguments, with its block as the last one.
    pub(super) fn read_arguments(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        let mut argument_values = Vec::new();
        for child_reading in child_readings {
            if child_reading.field != 0 && child_reading.field != RUBY_FIELDS.block {
                continue;
            }
            argument_values.push(self.child_value(child_reading));
        }

        // put the later arguments into a text such as `"cents = %s"`
        let first_argument = child_readings.iter().find(|child_reading| child_reading.field == 0);
        let has_open_text = first_argument.is_some_and(|first_argument| {
            first_argument.kind == RubyKind::Text && self.node_text(first_argument.node).contains('%')
        });
        if has_open_text && let Some(filled_text) = self.fill_open_text(&list_argument_children(child_readings)) {
            argument_values[0] = filled_text;
        }

        // let one unknown value stand for all arguments past the limit
        if argument_values.len() > MAXIMUM_ARGUMENTS {
            argument_values.truncate(MAXIMUM_ARGUMENTS);
            argument_values.push(UNKNOWN_EXPRESSION);
        }
        self.fact_builder.file_facts.add_list(&argument_values)
    }

    /// Reads a call with no receiver: a macro of a class, a function of Ruby or a method of the own object.
    fn read_own_call(
        &mut self,
        open_node: &OpenNode<'tree>,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        if self.is_in_class_body() && self.read_class_call(open_node.node, called_method) {
            self.keep_macro(called_method);
            return UNKNOWN_EXPRESSION;
        }

        // leave out a call that says nothing about the project
        let method_name = called_method.method_name;
        if IGNORED_CALLS.contains(&method_name) {
            return CONSTANT_EXPRESSION;
        }

        // read the calls of a RABL template, and those that say what the response of a route is
        if self.read_row_template_call(called_method) || self.read_response_call(method_name, open_node.node) {
            return UNKNOWN_EXPRESSION;
        }

        // look for a result that the reader knows
        if let Some(known_value) = self.find_known_function_value(called_method, child_readings) {
            return known_value;
        }
        if KERNEL_FUNCTIONS.contains(&method_name) {
            return self.add_kernel_call(called_method, child_readings);
        }

        // add the call of a method, and keep the texts that it can change
        let call_value = self.add_own_method_call(called_method.name_node, method_name, called_method.argument_list);
        self.keep_escaping_setting(called_method, call_value);
        self.keep_passed_texts(child_readings, call_value);
        call_value
    }

    /// Writes down the name of a macro that the walk has read itself, if the read asks for the macros of gems.
    fn keep_macro(&mut self, called_method: &CalledMethod<'source, 'tree>) {
        if self.keeps_macros && GEM_CONTENTS.find_method(called_method.method_name).is_some() {
            let macro_call = Expression::FunctionCall {
                function_name: self.fact_builder.intern(called_method.method_name),
                namespace_name: NO_FACT,
                argument_list: EMPTY_LIST,
            };
            self.fact_builder.add_call(macro_call, called_method.to_call_line());
        }
    }

    /// Writes down the call of a function that Ruby gives every object.
    pub(super) fn add_kernel_call(
        &mut self,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        self.add_process_call("", UNKNOWN_EXPRESSION, called_method, child_readings)
            .unwrap_or_else(|| self.add_function_call(called_method))
    }

    /// Writes down the call of a function that belongs to no class.
    pub(super) fn add_function_call(&mut self, called_method: &CalledMethod<'source, 'tree>) -> FactId {
        let call_expression = Expression::FunctionCall {
            function_name: self.fact_builder.intern(called_method.method_name),
            namespace_name: NO_FACT,
            argument_list: called_method.argument_list,
        };
        let call_value = self
            .fact_builder
            .add_call(call_expression, called_method.to_call_line());
        self.keep_loading_call(called_method.method_name, called_method.argument_list, call_value);
        call_value
    }

    /// Writes down a call of a method on an object and returns its result.
    pub(super) fn add_method_call(
        &mut self,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
    ) -> FactId {
        let method_name = self.fact_builder.intern(called_method.method_name);
        self.add_named_call(
            object_value,
            method_name,
            called_method.argument_list,
            called_method.to_call_line(),
        )
    }

    /// Writes down a call by the index of the method's name. A call on an unknown object is left out unless it says
    /// something about its result or its block.
    pub(super) fn add_named_call(
        &mut self,
        object_value: FactId,
        method_name: FactId,
        argument_list: FactId,
        call_line: u32,
    ) -> FactId {
        let holds_closure = self.fact_builder.holds_class_or_closure(argument_list);
        let object_expression = self.fact_builder.file_facts.expression(object_value);
        if matches!(object_expression, Expression::Constant | Expression::Text(_)) && !holds_closure {
            return CONSTANT_EXPRESSION;
        }

        // leave out a call on an unknown object that no rule reads
        if object_value == UNKNOWN_EXPRESSION
            && !holds_closure
            && !self.should_keep_call_on_unknown_object(method_name, argument_list)
        {
            return UNKNOWN_EXPRESSION;
        }

        // keep one value for all calls of a method with no argument, because each one returns the same. a call on a class
        // such as `Rental.all` starts a new query each time
        let call_expression = Expression::Call {
            object_value,
            method_name,
            argument_list,
        };
        let is_class_call = matches!(object_expression, Expression::ConstantName { .. });
        if argument_list != EMPTY_LIST || object_value == UNKNOWN_EXPRESSION || is_class_call {
            let call_value = self.fact_builder.add_call(call_expression, call_line);
            self.keep_autoload_call(call_value);
            return call_value;
        }

        // share a call with no argument with the same call elsewhere
        let call_value = self.fact_builder.share_expression(call_expression);
        self.fact_builder.add_operation(call_value, call_line);
        call_value
    }

    /// Says whether a call says something even on an unknown object: by its name or as the reader of a query.
    fn should_keep_call_on_unknown_object(&self, method_name: FactId, argument_list: FactId) -> bool {
        let method_name = self.fact_builder.name_text(method_name);
        KEPT_METHODS.contains(&method_name)
            || holds_any_word(method_name, &SAFE_QUERY_WORDS)
            || self.fact_builder.holds_query_text(argument_list)
    }

    /// Writes down a `super` with no arguments of its own, which passes on what the method got. The `super` of
    /// `super(rental)` is the name in a call.
    pub(super) fn read_parent_call(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        if open_node.field == RUBY_FIELDS.method {
            return UNKNOWN_EXPRESSION;
        }
        self.add_parent_call(&CalledMethod {
            method_name: "",
            name_node: open_node.node,
            argument_list: EMPTY_LIST,
        })
    }

    /// Writes down a call of the method that the parent class has under the name of the method around the call.
    fn add_parent_call(&mut self, called_method: &CalledMethod<'source, 'tree>) -> FactId {
        let current_function = self.fact_builder.current_function as usize;
        let function_fact = self.fact_builder.file_facts.functions.get(current_function);
        let (Some(open_type), Some(method_name)) = (
            self.open_types.last(),
            function_fact.map(|function_fact| function_fact.name),
        ) else {
            return UNKNOWN_EXPRESSION;
        };
        let parent_class = Expression::ParentClass(open_type.type_id);
        let parent_value = self.fact_builder.share_expression(parent_class);
        self.add_named_call(
            parent_value,
            method_name,
            called_method.argument_list,
            called_method.to_call_line(),
        )
    }

    /// Writes down a `yield`, which runs the block that the method around it gets.
    pub(super) fn read_yield(&mut self, yield_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let argument_list = self.read_arguments(child_readings);
        self.add_function_call(&CalledMethod {
            method_name: YIELD_NAME,
            name_node: yield_node,
            argument_list,
        })
    }

    /// Says whether the code around the walk's position is a class method or the body of a class.
    pub(super) fn has_own_class(&self) -> bool {
        matches!(
            self.fact_builder.file_facts.expression(self.code_context.own_value),
            Expression::OwnClass(_)
        )
    }
}
