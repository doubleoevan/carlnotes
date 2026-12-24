//! Reads the calls of a PHP file and the properties that the code reads.

use tree_sitter::Node;

use super::declarations::is_name_kind;
use super::format_arguments::FORMATTING_FUNCTIONS;
use super::keyword_calls::PRINTING_FUNCTIONS;
use super::{ChildReading, OpenNode, PhpReader};
use crate::php_syntax::facts::{
    CONSTANT_EXPRESSION, EMPTY_LIST, FactId, MAXIMUM_LIST_VALUES, NO_FACT, PhpConstant, PhpExpression,
    UNKNOWN_EXPRESSION,
};
use crate::php_syntax::node_kinds::{PhpKind, to_php_kind};
use crate::php_syntax::written_names::{NAME_SEPARATOR, NameKind, holds_any_word, is_method_name};
use crate::read_result::to_line_number;
use crate::syntax_tree::{list_syntax_children, to_line};

/// Limits the arguments that a call keeps. The arguments past the limit count as one unknown value.
const MAXIMUM_ARGUMENTS: usize = 64;

/// Lists the methods whose calls count for every file: a container's bindings, which change what a name stands for,
/// and Laravel's switch for automatic eager loading.
const DECLARING_METHODS: [&str; 8] = [
    "bind",
    "bindIf",
    "singleton",
    "singletonIf",
    "scoped",
    "scopedIf",
    "instance",
    "automaticallyEagerLoadRelationships",
];

/// Lists the methods that limit a list or split it into batches, which says something about an unknown object too.
const LIMITING_METHODS: [&str; 5] = ["take", "slice", "forPage", "limit", "chunk"];

/// Lists the words in the name of a method or a property that say that its value is safe in a query, as
/// `real_escape_string` and `tableName` do. The Security checks decide it, so the reader keeps such a name even on an
/// unknown object.
const SAFE_QUERY_WORDS: [&str; 4] = ["escape", "prefix", "quote", "table"];

/// Names the method in which a repository of Doctrine tells its parent the entity.
const CONSTRUCTOR_NAME: &str = "__construct";

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Returns the list of a call's arguments, or none for a call that only names its function, as `strlen(...)` does.
    pub(super) fn read_arguments(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        if child_readings
            .iter()
            .any(|child_reading| child_reading.kind == PhpKind::CallableMark)
        {
            return NO_FACT;
        }

        // read the arguments up to the limit
        let first_arguments = child_readings.iter().take(MAXIMUM_ARGUMENTS);
        let mut argument_values: Vec<FactId> = first_arguments
            .map(|child_reading| self.child_value(child_reading))
            .collect();

        // read the later values of `echo $name, $note, $day`, which stand in a list of their own
        if let Some(later_values) = child_readings
            .last()
            .filter(|child_reading| child_reading.kind == PhpKind::Sequence)
        {
            argument_values.pop();
            argument_values.extend(self.fact_builder.file_facts.list_values(later_values.value));
        }

        // let one unknown value stand for all arguments past the limit
        if child_readings.len().max(argument_values.len()) > MAXIMUM_ARGUMENTS {
            argument_values.truncate(MAXIMUM_ARGUMENTS);
            argument_values.push(UNKNOWN_EXPRESSION);
        }
        self.fact_builder.file_facts.add_list(&argument_values)
    }

    /// Reads a call or the creation of an object, writes down its operation and returns its result.
    pub(super) fn read_call(&mut self, open_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) -> FactId {
        let arguments_child = child_readings
            .last()
            .filter(|child_reading| child_reading.kind == PhpKind::Arguments);
        let argument_list = arguments_child.map_or(EMPTY_LIST, |child_reading| child_reading.value);
        let Some(first_child) = child_readings.first() else {
            return UNKNOWN_EXPRESSION;
        };

        // read what the call names. the line of an operation is the line of the name
        let (call_expression, name_node) = match open_node.kind {
            PhpKind::FunctionCall => return self.read_function_call(first_child, arguments_child, argument_list),
            PhpKind::New if first_child.kind == PhpKind::AnonymousClass => return first_child.value,
            PhpKind::New => {
                self.read_requested_name(first_child);
                let class_value = self.class_value(first_child);
                if class_value == UNKNOWN_EXPRESSION {
                    return UNKNOWN_EXPRESSION;
                }
                (
                    PhpExpression::New {
                        class_value,
                        argument_list,
                    },
                    first_child.node,
                )
            }

            // leave out a method whose name is a value, because it names nothing
            _ => {
                let Some(name_child) = child_readings.get(1) else {
                    return UNKNOWN_EXPRESSION;
                };
                if name_child.kind != PhpKind::Name {
                    self.read_requested_name(name_child);
                    return UNKNOWN_EXPRESSION;
                }

                // take the class as the object of `Order::all()`
                let object_value = if open_node.kind == PhpKind::StaticCall {
                    self.class_value(first_child)
                } else {
                    self.child_value(first_child)
                };

                // keep what the file loads for the rows of its declared types, no matter what the object is
                let method_name = self.node_text(name_child.node);
                self.add_loading_call(method_name, object_value, argument_list);

                // leave out a call on an unknown object unless it says something about its result
                if object_value == UNKNOWN_EXPRESSION
                    && !self.should_keep_call_on_unknown_object(method_name, argument_list)
                {
                    return UNKNOWN_EXPRESSION;
                }
                let method_name_id = self.fact_builder.intern(method_name);
                let call_expression = PhpExpression::Call {
                    object_value,
                    method_name: method_name_id,
                    argument_list,
                };
                (call_expression, name_child.node)
            }
        };

        // skip `$this->run(...)`, which names a method and calls nothing
        if argument_list == NO_FACT {
            return UNKNOWN_EXPRESSION;
        }

        // write down the call, and list one that counts for every file
        let call_value = self.add_call(call_expression, name_node);
        if self.is_declaring_call(call_expression, self.node_text(name_node)) {
            self.fact_builder.file_facts.declaring_calls.push(call_value);
        }
        call_value
    }

    /// Says whether a call counts for every file: a call of a declaring method, or of a parent's constructor with the
    /// class that the type works with.
    fn is_declaring_call(&self, call_expression: PhpExpression, method_name: &str) -> bool {
        let PhpExpression::Call {
            object_value,
            argument_list,
            ..
        } = call_expression
        else {
            return false;
        };
        if !is_method_name(method_name, &[CONSTRUCTOR_NAME]) {
            return is_method_name(method_name, &DECLARING_METHODS);
        }

        // count a constructor only if it calls its parent's
        let object_expression = self.fact_builder.file_facts.expression(object_value);
        matches!(object_expression, PhpExpression::ParentClass(_)) && self.holds_class_or_closure(argument_list)
    }

    /// Says whether a call says something even on an unknown object: as a limit, by its name or through its arguments.
    fn should_keep_call_on_unknown_object(&self, method_name: &str, argument_list: FactId) -> bool {
        is_method_name(method_name, &LIMITING_METHODS)
            || holds_any_word(method_name, &SAFE_QUERY_WORDS)
            || self.holds_class_or_closure(argument_list)
            || self.holds_query_text(argument_list)
    }

    /// Says whether an argument names a class or holds a closure. Such a call says something about its result or its
    /// closure even on an unknown object, as `$container->get(Order::class)` does.
    fn holds_class_or_closure(&self, argument_list: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        file_facts.list_values(argument_list).iter().any(|argument_value| {
            matches!(
                file_facts.expression(*argument_value),
                PhpExpression::ClassName(_) | PhpExpression::Closure(_)
            )
        })
    }

    /// Says whether an argument is the text of a query. Such a call reaches a database even on an unknown object, as
    /// `$connection->query("SELECT ...")` does.
    fn holds_query_text(&self, argument_list: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let is_query =
            |argument_value: &FactId| matches!(file_facts.expression(*argument_value), PhpExpression::Query { .. });

        // look into each value of a text that depends on a condition
        let mut argument_values = file_facts.list_values(argument_list).iter();
        argument_values.any(|argument_value| match file_facts.expression(*argument_value) {
            PhpExpression::Choice(choice_list) => file_facts.list_values(choice_list).iter().any(is_query),
            _ => is_query(argument_value),
        })
    }

    /// Reads the call of a function.
    fn read_function_call(
        &mut self,
        function_child: &ChildReading<'tree>,
        arguments_child: Option<&ChildReading<'tree>>,
        argument_list: FactId,
    ) -> FactId {
        if !is_name_kind(function_child.kind) {
            self.read_requested_name(function_child);
            return UNKNOWN_EXPRESSION;
        }

        // read `intval(...)` as the text `'intval'`, because both name the function
        let written_text = self.node_text(function_child.node);
        let written_name = written_text.trim_start_matches(NAME_SEPARATOR);
        if argument_list == NO_FACT {
            return self.fact_builder.add_text(written_name);
        }

        // read the functions that the reader knows the result of
        let function_name = written_name.to_ascii_lowercase();
        match function_name.as_str() {
            "isset" | "empty" => return CONSTANT_EXPRESSION,
            "compact" => return self.read_named_variables(arguments_child),

            // read the constant that `define` declares
            "define" => {
                self.read_defined_constant(argument_list);
                return CONSTANT_EXPRESSION;
            }
            _ => {}
        }

        // resolve the name, and mark the arguments that a format turns into numbers. a name that starts with a
        // separator is a full one
        let name_ids = self.resolve_name(NameKind::Function, written_text);
        let kept_arguments = match FORMATTING_FUNCTIONS.contains(&function_name.as_str()) {
            true => self.read_format_arguments(arguments_child, argument_list),
            false => argument_list,
        };

        // write down any other call
        let call_expression = PhpExpression::FunctionCall {
            function_name: name_ids.name_id,
            namespace_name: name_ids.namespace_id,
            argument_list: kept_arguments,
        };
        let call_value = self.add_call(call_expression, function_child.node);

        // list `class_alias` for every file, and read the arguments that some functions write into
        if function_name == "class_alias" {
            self.fact_builder.file_facts.declaring_calls.push(call_value);
        }
        self.read_written_argument(&function_name, arguments_child, argument_list);

        // read what `printf` and `die` print
        if PRINTING_FUNCTIONS.contains(&function_name.as_str()) {
            let printed_values = self.fact_builder.file_facts.list_values(kept_arguments).to_vec();
            self.read_printed_values(&printed_values, function_child.node);
        }

        // return the value that the reader knows, or else the call itself
        self.find_returned_value(&function_name, argument_list)
            .or_else(|| self.find_json_value(&function_name, arguments_child, call_value))
            .unwrap_or(call_value)
    }

    /// Writes down a call with its operation and tells its closures that the call receives them.
    pub(super) fn add_call(&mut self, call_expression: PhpExpression, name_node: Node<'tree>) -> FactId {
        let call_value = self.fact_builder.add_expression(call_expression);
        self.fact_builder
            .add_operation(call_value, to_line_number(to_line(name_node)));
        let (PhpExpression::Call { argument_list, .. }
        | PhpExpression::FunctionCall { argument_list, .. }
        | PhpExpression::New { argument_list, .. }) = call_expression
        else {
            return call_value;
        };
        self.fact_builder.set_closure_call(argument_list, call_value);
        call_value
    }

    /// Returns the array that `compact('orders', 'total')` builds from the variables of those names.
    fn read_named_variables(&mut self, arguments_child: Option<&ChildReading<'tree>>) -> FactId {
        let argument_nodes = arguments_child
            .map(|child_reading| list_syntax_children(child_reading.node))
            .unwrap_or_default();

        // take the arguments that are a known text
        let mut array_items = Vec::new();
        for argument_node in argument_nodes.into_iter().take(MAXIMUM_LIST_VALUES / 2) {
            let first_node = argument_node.named_child(0);
            let Some(text_node) = first_node.filter(|syntax_node| to_php_kind(*syntax_node) == PhpKind::Text) else {
                continue;
            };

            // read the variable that the text names
            let variable_name = self.node_text(text_node).trim_matches(['\'', '"']);
            let variable_value = self.scoped_variables.find_variable(variable_name);
            array_items.extend([
                self.read_known_text(text_node),
                variable_value.unwrap_or(UNKNOWN_EXPRESSION),
            ]);
        }
        self.add_array(&array_items)
    }

    /// Reads the constant that `define('ABSPATH', __DIR__ . '/')` declares.
    fn read_defined_constant(&mut self, argument_list: FactId) {
        let [name_value, constant_value, ..] = *self.fact_builder.file_facts.list_values(argument_list) else {
            return;
        };
        if let PhpExpression::Text(text_id) = self.fact_builder.file_facts.expression(name_value) {
            self.fact_builder.file_facts.constants.push(PhpConstant {
                name: text_id,
                owner: NO_FACT,
                value: constant_value,
            });
        }
    }

    /// Reads a property of an object or of a class.
    pub(super) fn read_member(
        &mut self,
        open_node: &OpenNode<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let [object_child, .., name_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };
        let (object_value, property_name) = match (open_node.kind, name_child.kind) {
            (PhpKind::StaticRead, PhpKind::Variable) => {
                (self.class_value(object_child), self.to_variable_name(name_child.node))
            }
            (PhpKind::MemberRead, PhpKind::Name) => (self.child_value(object_child), self.node_text(name_child.node)),
            // leave out a name that is a value of its own
            _ => return UNKNOWN_EXPRESSION,
        };
        if object_value == UNKNOWN_EXPRESSION && !holds_any_word(property_name, &SAFE_QUERY_WORDS) {
            return UNKNOWN_EXPRESSION;
        }

        // take a property of `$wpdb` as a fixed value. `prefix` starts the names of its tables and `posts` names one
        if self.is_wordpress_database(object_value) {
            return CONSTANT_EXPRESSION;
        }
        let property_name_id = self.fact_builder.intern(property_name);
        let property_value = self.fact_builder.add_expression(PhpExpression::Property {
            object_value,
            property_name: property_name_id,
        });

        // check whether a loop or an API resource reads a relation, because its rows load at each read. an object loads
        // one of its own relations once
        let is_own_object = matches!(
            self.fact_builder.file_facts.expression(object_value),
            PhpExpression::OwnObject(_)
        );
        let is_in_context = !is_own_object && self.fact_builder.current_context != NO_FACT;
        let is_api_resource = self
            .open_types
            .last()
            .is_some_and(|open_type| open_type.is_api_resource);

        // leave out a property that only gets a value, because it loads nothing. it is the first child of its
        // assignment
        let is_assigned_property = self.open_nodes.last().is_some_and(|outer_node| {
            outer_node.kind == PhpKind::Assignment && outer_node.first_child_index == open_node.first_child_index
        });

        // only the Performance checks ask for relations
        if (is_in_context || is_api_resource) && !is_assigned_property && self.should_read_relations {
            let member_line = to_line_number(to_line(name_child.node));
            self.fact_builder.add_operation(property_value, member_line);
        }
        property_value
    }
}
