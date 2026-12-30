//! Reads the loops and the closures of a Swift file, and what each of them gives its names.

use tree_sitter::Node;

use crate::swift_syntax::FUNCTION_TYPE_NAME;
use crate::swift_syntax::argument_labels::TRAILING_FUNCTION;
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::declarations::{list_children_with_fields, without_backticks};
use crate::swift_syntax::swift_reader::expected_types::{ExpectedType, FunctionArgument};
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode};
use crate::typed_languages::facts::{ContextFact, ContextKind, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Lists the methods that give a closure one element of the list that they are on. Futures, publishers and optional
/// values have some of them too, and give their one value.
const ELEMENT_FUNCTIONS: [&str; 24] = [
    "allSatisfy",
    "asyncCompactMap",
    "asyncForEach",
    "asyncMap",
    "compactMap",
    "concurrentForEach",
    "concurrentMap",
    "contains",
    "drop",
    "filter",
    "first",
    "firstIndex",
    "flatMap",
    "forEach",
    "last",
    "lastIndex",
    "map",
    "mapValues",
    "partition",
    "prefix",
    "removeAll",
    "sink",
    "tryMap",
    "whenSuccess",
];

/// Lists the methods that give a closure two elements to compare.
const COMPARING_FUNCTIONS: [&str; 4] = ["max", "min", "sort", "sorted"];

/// Names the method that gives a closure the result so far and then one element.
const REDUCING_FUNCTION: &str = "reduce";

/// Lists the views that call their closure for each element of their first argument.
const LIST_VIEWS: [&str; 4] = ["ForEach", "List", "OutlineGroup", "Table"];

/// Ends a list whose elements come with their number.
const NUMBERED_LIST_END: &str = ".enumerated()";

/// Starts code that runs when the scope around it ends. The parser reads it as a call with a closure.
pub(super) const DEFER_WORD: &str = "defer";

/// Holds what the call around a closure gives the closure's parameters.
#[derive(Clone, Copy)]
pub(super) struct ClosureInputs {
    /// Marks the value of the first parameter.
    first_value: FactId,
    /// Marks the value of the second parameter.
    second_value: FactId,
    /// Holds the function that takes the closure. It says what the other parameters get.
    function_argument: Option<FunctionArgument>,
}

impl ClosureInputs {
    /// Gives no parameter a known value.
    const UNKNOWN: Self = Self {
        first_value: UNKNOWN_EXPRESSION,
        second_value: UNKNOWN_EXPRESSION,
        function_argument: None,
    };
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Goes into a loop.
    pub(super) fn enter_loop(&mut self, open_node: &OpenNode<'tree>) {
        let loop_context = ContextFact {
            is_while: open_node.kind != SwiftKind::For,
            ..ContextFact::new(ContextKind::Loop)
        };
        self.fact_builder.enter_context(open_node.node, loop_context);
    }

    /// Reads the list that a `for` loop goes through, once, and gives the loop's names one element of it.
    pub(super) fn read_loop_collection(
        &mut self,
        loop_node: &OpenNode<'tree>,
        collection_child: ChildReading<'source, 'tree>,
    ) {
        self.fact_builder.leave_loop_start();
        self.fact_builder.set_context_receiver(collection_child.value);
        if self.is_fixed_source(collection_child.value) {
            self.fact_builder.set_literal_source();
        }

        // read the names with the type that the loop writes for them
        let mut item_node = None;
        let mut written_type = NO_FACT;
        for child_reading in self.list_children(loop_node) {
            match child_reading.kind {
                SwiftKind::Pattern => item_node = Some(child_reading.node),
                SwiftKind::TypeAnnotation => written_type = child_reading.written_type,
                _ => {}
            }
        }
        let Some(item_node) = item_node else {
            return;
        };
        let item_names = self.read_pattern(item_node);

        // Assign the element to the final binding after its index or key.
        let element_value = self.fact_builder.element_of(collection_child.value);
        let is_numbered = self.is_numbered_list(collection_child.node);
        let last_position = item_names.len().saturating_sub(1);

        // give each name the type of its cast, or the element
        for (name_position, (item_name, cast_type)) in item_names.into_iter().enumerate() {
            // a cast in the pattern says the type
            if cast_type != NO_FACT {
                self.bind_typed_local(item_name, cast_type);
            } else if name_position == last_position && (last_position > 0 || !is_numbered) {
                self.bind_declared_name(item_name, written_type, element_value);

            // a number or a key has no known type
            } else {
                self.bind_typed_local(item_name, NO_FACT);
            }
        }
    }

    /// Goes into a closure, which is a context of the call that takes it.
    pub(super) fn enter_closure(&mut self, closure_node: Node<'tree>) {
        let closure_callee = self.find_closure_callee();
        let mut closure_context = ContextFact::new(ContextKind::Lambda);
        let mut closure_inputs = ClosureInputs::UNKNOWN;
        if let Some((callee_child, first_argument)) = closure_callee {
            // the code of a `defer` runs in the scope around it
            if callee_child.text == DEFER_WORD {
                self.fact_builder.enter_scope(closure_node);
                self.closure_inputs.push(closure_inputs);
                return;
            }

            // a view that repeats its closure goes through its first argument
            let is_list_view = callee_child.kind == SwiftKind::Name && LIST_VIEWS.contains(&callee_child.text);
            let source_child = if is_list_view {
                first_argument
            } else {
                Some(callee_child)
            };

            // read what the call gives its closure
            if let Some(source_child) = source_child.filter(|_| is_list_view || callee_child.kind == SwiftKind::Member)
            {
                closure_context.receiver = source_child.value;
                closure_context.has_literal_source = self.is_fixed_source(source_child.value);
                closure_inputs = self.find_closure_inputs(callee_child, source_child, is_list_view);
            }
            closure_context.name = self.fact_builder.intern(callee_child.text);
        } else if let Some(macro_type) = self.find_macro_type() {
            // `#Predicate<Order> { … }` gives its closure one value of the named type
            closure_inputs.first_value = self.fact_builder.share_expression(Expression::Value(macro_type));
        } else if let ExpectedType::Written(written_type) = self.find_expected_type(self.open_nodes.len()) {
            closure_inputs = self.list_function_inputs(written_type);
        }
        closure_inputs.function_argument = self.find_closure_argument();
        self.fact_builder.enter_context(closure_node, closure_context);
        self.closure_inputs.push(closure_inputs);
    }

    /// Finds the called name and the first argument of the call that takes the closure at the walk's position.
    fn find_closure_callee(&self) -> Option<(ChildReading<'source, 'tree>, Option<ChildReading<'source, 'tree>>)> {
        let mut innermost_first = self.open_nodes.iter().rev();
        let mut call_node = innermost_first.next()?;

        // a closure in parentheses is an argument of the call
        if call_node.kind == SwiftKind::Argument {
            call_node = innermost_first.next()?;
        }
        if !matches!(call_node.kind, SwiftKind::Call | SwiftKind::Construction) {
            return None;
        }

        // a closure that is called at once stands where the called name would
        let callee_child = self.child_readings.get(call_node.first_child).copied()?;
        let first_argument = self.child_readings.get(call_node.first_child + 1).copied();
        Some((
            callee_child,
            first_argument.filter(|argument_child| argument_child.kind == SwiftKind::Argument),
        ))
    }

    /// Returns what a function of a written type gets.
    fn list_function_inputs(&mut self, written_type: FactId) -> ClosureInputs {
        let function_name = self.fact_builder.intern(FUNCTION_TYPE_NAME);
        let written_types = &self.fact_builder.file_facts.written_types;
        let function_fact = written_types
            .get(written_type as usize)
            .filter(|type_fact| type_fact.name == function_name);

        // the type of the result stands before the types of the parameters
        let mut parameter_types = function_fact
            .map_or(&[][..], |type_fact| &type_fact.arguments)
            .iter()
            .skip(1)
            .copied();
        let (first_type, second_type) = (parameter_types.next(), parameter_types.next());
        ClosureInputs {
            first_value: self.share_typed_value(first_type.unwrap_or(NO_FACT)),
            second_value: self.share_typed_value(second_type.unwrap_or(NO_FACT)),
            function_argument: None,
        }
    }

    /// Finds the function that takes the closure at the walk's position as its argument.
    fn find_closure_argument(&mut self) -> Option<FunctionArgument> {
        let innermost_index = self.open_nodes.len().checked_sub(1)?;
        let innermost_node = self.open_nodes.get(innermost_index).copied()?;
        if innermost_node.kind == SwiftKind::Argument {
            let argument_name = self.find_argument_label(&innermost_node);
            return self.find_function_argument(
                innermost_index.checked_sub(1)?,
                argument_name,
                innermost_node.first_child,
            );
        }

        // a closure after the parentheses has no label, and the next one has a name before it
        let argument_position = self.child_readings.len();
        let last_child = self
            .child_readings
            .last()
            .filter(|_| argument_position > innermost_node.first_child + 1);

        // leave the label open for the first one
        let argument_name = last_child
            .filter(|child_reading| child_reading.kind == SwiftKind::Name)
            .map_or(TRAILING_FUNCTION, |label_child| label_child.text);
        self.find_function_argument(innermost_index, argument_name, argument_position)
    }

    /// Returns the type that a macro names between its angle brackets, for the closure at the walk's position.
    fn find_macro_type(&mut self) -> Option<FactId> {
        let macro_node = self
            .open_nodes
            .last()
            .filter(|outer_node| outer_node.kind == SwiftKind::Macro)?;
        let mut node_cursor = macro_node.node.walk();

        // find the angle brackets of the macro
        let parameters_node = macro_node
            .node
            .named_children(&mut node_cursor)
            .find(|child_node| to_swift_kind(*child_node) == SwiftKind::TypeParameters)?;

        // write the type down as a use
        let type_name = self.to_dotted_name(parameters_node.named_child(0)?);
        let full_name = self.to_full_type_name(&type_name);
        self.fact_builder.add_type_use(&full_name, parameters_node);
        Some(self.fact_builder.add_written_type(&full_name, Vec::new()))
    }

    /// Finds what a call gives the parameters of its closure. Only calls that go through a list are known.
    fn find_closure_inputs(
        &mut self,
        callee_child: ChildReading<'source, 'tree>,
        source_child: ChildReading<'source, 'tree>,
        is_list_view: bool,
    ) -> ClosureInputs {
        let called_name = callee_child.text;
        let is_comparing = COMPARING_FUNCTIONS.contains(&called_name);
        let is_reducing = called_name == REDUCING_FUNCTION;
        if !is_list_view && !is_comparing && !is_reducing && !ELEMENT_FUNCTIONS.contains(&called_name) {
            return ClosureInputs::UNKNOWN;
        }

        // a list with numbers gives the number first, and `reduce` gives the result so far first
        let list_node = if is_list_view {
            source_child.node
        } else {
            source_child
                .node
                .child_by_field_id(SWIFT_FIELDS.target)
                .unwrap_or(source_child.node)
        };

        // give the closure the element, after the number or the result
        let element_value = self.fact_builder.element_of(source_child.value);
        let has_value_before = is_reducing || self.is_numbered_list(list_node);
        ClosureInputs {
            first_value: if has_value_before {
                UNKNOWN_EXPRESSION
            } else {
                element_value
            },
            second_value: if has_value_before || is_comparing {
                element_value
            } else {
                UNKNOWN_EXPRESSION
            },
            function_argument: None,
        }
    }

    /// Declares the parameters that a closure writes, each with its type or with what the call gives it.
    pub(super) fn read_closure_parameters(&mut self, parameters_node: Node<'tree>) {
        let mut node_cursor = parameters_node.walk();
        let list_node = parameters_node
            .named_children(&mut node_cursor)
            .find(|child_node| to_swift_kind(*child_node) == SwiftKind::Other);
        let Some(list_node) = list_node else {
            return;
        };

        // declare each parameter by its own name
        let mut list_cursor = list_node.walk();
        for (parameter_position, parameter_node) in list_node.named_children(&mut list_cursor).enumerate() {
            // the last of two names is the one that the code uses
            let mut parameter_name = "";
            let mut written_type = NO_FACT;
            let mut parameter_cursor = parameter_node.walk();
            for (child_node, _) in list_children_with_fields(&mut parameter_cursor) {
                match to_swift_kind(child_node) {
                    SwiftKind::Name => parameter_name = without_backticks(self.node_text(child_node)),
                    SwiftKind::WrittenType => written_type = self.read_written_type(child_node),
                    _ => {}
                }
            }

            // `$order` in a list view is the binding of the element
            let own_name = parameter_name.strip_prefix('$').unwrap_or(parameter_name);
            let input_value = self.find_closure_input(parameter_position);
            self.bind_declared_name(own_name, written_type, input_value);
        }
    }

    /// Returns what the innermost closure gets for a parameter, by the number of parameters before it.
    pub(super) fn find_closure_input(&mut self, parameter_position: usize) -> FactId {
        let Some(closure_inputs) = self.closure_inputs.last() else {
            return UNKNOWN_EXPRESSION;
        };
        let known_value = match parameter_position {
            0 => closure_inputs.first_value,
            1 => closure_inputs.second_value,
            _ => UNKNOWN_EXPRESSION,
        };

        // the function that takes the closure can say what it gives each parameter
        match (closure_inputs.function_argument, u8::try_from(parameter_position)) {
            (Some(function_argument), Ok(parameter_position)) if known_value == UNKNOWN_EXPRESSION => self
                .fact_builder
                .share_expression(function_argument.to_input(parameter_position, 1)),
            _ => known_value,
        }
    }

    /// Says whether a list gives each element with its number.
    fn is_numbered_list(&self, list_node: Node<'tree>) -> bool {
        let receiver = self.node_text(list_node).trim_end();
        // Inspect the last operation without rescanning every earlier receiver in the chain.
        let suffix = &receiver[receiver.ceil_char_boundary(receiver.len().saturating_sub(256))..];
        suffix.ends_with(NUMBERED_LIST_END) || suffix.contains(".enumerated())")
    }

    /// Says whether a loop goes through as many items as the code writes, such as a range of fixed numbers.
    fn is_fixed_source(&self, source_value: FactId) -> bool {
        self.fact_builder.is_constant(source_value) || self.is_fixed_size_list(source_value)
    }

    /// Says whether a value is a list with as many items as the code writes.
    pub(super) fn is_fixed_size_list(&self, list_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let first_value = match file_facts.expression(list_value) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => list_value,
        };
        file_facts.expression(first_value) == Expression::FixedSizeList
    }
}
