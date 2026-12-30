//! Reads the calls and the new objects that the code of a Swift file writes.

use tree_sitter::Node;

use crate::swift_syntax::argument_labels::{ANY_LABEL, TRAILING_FUNCTION};
use crate::swift_syntax::is_type_text;
use crate::swift_syntax::node_kinds::{SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::closures::DEFER_WORD;
use crate::swift_syntax::swift_reader::expected_types::ExpectedType;
use crate::swift_syntax::swift_reader::open_nodes::{ChildReading, OpenNode};
use crate::swift_syntax::{INITIALIZER_NAME, SUBSCRIPT_NAME};
use crate::typed_languages::fact_builder::NewOperation;
use crate::typed_languages::facts::{
    Expression, FactId, FirstArgumentKind, NO_FACT, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};

/// Lists the types whose new value holds the items of the one list that it is made from.
const LIST_COPIES: [&str; 6] = [
    "AnySequence",
    "Array",
    "ArraySlice",
    "ContiguousArray",
    "OrderedSet",
    "Set",
];

/// Names the function of a test that returns its first argument once the value is there.
const UNWRAPPING_FUNCTION: &str = "XCTUnwrap";

/// Names the macro that does the same.
const UNWRAPPING_MACRO: &str = "require";

/// Names the type of the keys of a coded value, as in `decoder.container(keyedBy: OrderKeys.self)`.
const KEY_TYPE_LABEL: &str = "keyedBy";

/// Lists the functions of the language that say nothing about an app and that every file calls.
const LANGUAGE_FUNCTIONS: [&str; 10] = [
    "assert",
    "assertionFailure",
    "debugPrint",
    "fatalError",
    "max",
    "min",
    "precondition",
    "preconditionFailure",
    "print",
    "type",
];

/// Holds what a call gives the function that it calls.
struct CallArguments {
    /// Lists the values.
    values: Vec<FactId>,
    /// Holds the labels as one text, such as `id:from:`.
    labels: String,
    /// Says what the first value is.
    first_argument_kind: FirstArgumentKind,
    /// Marks the first type that an argument names, as `Order.self` does.
    named_type: FactId,
}

impl CallArguments {
    /// Returns the first value if it has no label.
    fn find_first_value(&self) -> FactId {
        let has_label = self.labels.split(':').next() != Some(ANY_LABEL);
        let first_value = self.values.first().filter(|_| !has_label);
        first_value.copied().unwrap_or(UNKNOWN_EXPRESSION)
    }
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Reads one value that a call gets, with its label.
    pub(super) fn read_argument(
        &mut self,
        argument_node: &OpenNode<'tree>,
        read_node: &mut ChildReading<'source, 'tree>,
    ) {
        for child_reading in self.list_children(argument_node) {
            if child_reading.kind == SwiftKind::ArgumentLabel {
                read_node.text = child_reading.text;

            // the value of the argument is the node after the label
            } else {
                read_node.node = child_reading.node;
                read_node.value = child_reading.value;
                read_node.written_type = child_reading.written_type;
            }
        }
    }

    /// Reads a call of a function, a method or a type, or the read of an element by its index.
    pub(super) fn read_call(&mut self, call_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let Some(callee_child) = self.list_children(call_node).first().copied() else {
            return;
        };
        let call_arguments = self.list_call_arguments(call_node);

        // `orders[id]` has the brackets of a call too
        if self.is_element_read(callee_child.node) {
            read_node.value = self.read_element(callee_child, call_arguments);
            return;
        }

        // read the call by what stands in front of the parentheses
        match callee_child.kind {
            SwiftKind::Name if callee_child.text == DEFER_WORD => {}
            SwiftKind::Name if is_type_text(callee_child.text) => {
                self.read_type_call(callee_child.node, callee_child.text, call_arguments, read_node);
            }
            SwiftKind::Name => read_node.value = self.read_function_call(callee_child, call_arguments),
            SwiftKind::Member => self.read_method_call(callee_child, call_arguments, read_node),
            SwiftKind::SignedValue => self.read_expected_call(callee_child, call_arguments, read_node),

            // `[Order]()` makes an empty list
            SwiftKind::List | SwiftKind::Dictionary if callee_child.written_type != NO_FACT => {
                read_node.written_type = callee_child.written_type;
                read_node.value = self
                    .fact_builder
                    .share_expression(Expression::Value(callee_child.written_type));
            }

            // a call of any other value has no known result
            _ => {}
        }
    }

    /// Reads a macro. `#require(orders.first)` returns its argument, and any other macro has no known value.
    pub(super) fn read_macro(&mut self, macro_node: &OpenNode<'tree>, read_node: &mut ChildReading<'source, 'tree>) {
        let macro_name = self.list_children(macro_node).first().map(|name_child| name_child.text);
        if macro_name == Some(UNWRAPPING_MACRO) {
            read_node.value = self.list_call_arguments(macro_node).find_first_value();
        }
    }

    /// Reads a new object of a type with type arguments, as in `Store<Order>(name: name)`.
    pub(super) fn read_construction(
        &mut self,
        call_node: &OpenNode<'tree>,
        read_node: &mut ChildReading<'source, 'tree>,
    ) {
        let Some(type_child) = self.list_children(call_node).first().copied() else {
            return;
        };
        let call_arguments = self.list_call_arguments(call_node);
        let dotted_name = self.to_dotted_name(type_child.node);
        self.read_type_call(type_child.node, &dotted_name, call_arguments, read_node);

        // the type arguments say more than the name
        if type_child.written_type != NO_FACT {
            read_node.written_type = type_child.written_type;
            read_node.value = self
                .fact_builder
                .declared_value(type_child.written_type, read_node.value);
        }
    }

    /// Lists what a call gives, with the functions after its parentheses.
    fn list_call_arguments(&mut self, call_node: &OpenNode<'tree>) -> CallArguments {
        let mut call_arguments = CallArguments {
            values: Vec::new(),
            labels: String::new(),
            first_argument_kind: FirstArgumentKind::Other,
            named_type: NO_FACT,
        };
        let mut closure_label = TRAILING_FUNCTION;
        for child_reading in self.list_children(call_node).iter().skip(1) {
            let (value_label, value_kind) = match child_reading.kind {
                SwiftKind::Argument if child_reading.text.is_empty() => (ANY_LABEL, to_swift_kind(child_reading.node)),
                SwiftKind::Argument => (child_reading.text, to_swift_kind(child_reading.node)),

                // a name after the first closure is the label of the next one
                SwiftKind::Name => {
                    closure_label = child_reading.text;
                    continue;
                }
                SwiftKind::Closure => (closure_label, SwiftKind::Closure),
                _ => continue,
            };
            if call_arguments.values.is_empty() {
                call_arguments.first_argument_kind = match value_kind {
                    SwiftKind::Closure => FirstArgumentKind::Lambda,
                    SwiftKind::Text if child_reading.value == UNKNOWN_EXPRESSION => FirstArgumentKind::InterpolatedText,
                    _ => FirstArgumentKind::Other,
                };
            }

            // `Order.self` says which type the call works with. a container with the type of its keys holds other values
            let is_type_argument = child_reading.kind == SwiftKind::Argument
                && value_kind == SwiftKind::Member
                && value_label != KEY_TYPE_LABEL
                && child_reading.written_type != NO_FACT;
            if is_type_argument && call_arguments.named_type == NO_FACT {
                call_arguments.named_type = child_reading.written_type;
            }

            // add the value and its label in the order of the call
            call_arguments.values.push(child_reading.value);
            call_arguments.labels.push_str(value_label);
            call_arguments.labels.push(':');
        }
        call_arguments
    }

    /// Reads a call of a member whose type the code leaves out, as in `let order: Order = .init(id: id)`.
    fn read_expected_call(
        &mut self,
        callee_child: ChildReading<'source, 'tree>,
        call_arguments: CallArguments,
        read_node: &mut ChildReading<'source, 'tree>,
    ) {
        let (operation_kind, receiver_value) = if callee_child.text == INITIALIZER_NAME {
            // the new object has the expected type. the call itself is the innermost open node
            let new_object = match self.find_expected_type(self.open_nodes.len().saturating_sub(1)) {
                ExpectedType::Written(written_type) if written_type != NO_FACT => {
                    read_node.written_type = written_type;
                    self.fact_builder.share_expression(Expression::Value(written_type))
                }
                ExpectedType::Value(expected_value) => expected_value,
                _ => return,
            };
            (OperationKind::Construct, new_object)

        // without a type, an extension of a type outside the repository can still have the only function of the name
        } else if callee_child.value == UNKNOWN_EXPRESSION {
            let unknown_type = self.fact_builder.share_expression(Expression::TypeName(NO_FACT));
            (OperationKind::Call, unknown_type)
        } else {
            (OperationKind::Call, callee_child.value)
        };
        read_node.value = self.add_call(
            callee_child.node,
            operation_kind,
            callee_child.text,
            receiver_value,
            call_arguments,
        );
    }

    /// Says whether a bracket follows the called value, which reads an element.
    pub(super) fn is_element_read(&self, callee_node: Node<'tree>) -> bool {
        let next_bytes = self.source_text.as_bytes().get(callee_node.end_byte()..);
        let mut next_bytes = next_bytes.unwrap_or_default().iter();
        next_bytes.find(|next_byte| !matches!(next_byte, b' ' | b'?' | b'!')) == Some(&b'[')
    }

    /// Reads an element by its index. A label shows that the project or a package declares what the brackets read.
    fn read_element(&mut self, callee_child: ChildReading<'source, 'tree>, call_arguments: CallArguments) -> FactId {
        let list_value = self.read_callee_value(callee_child);
        let has_label = call_arguments
            .labels
            .split_terminator(':')
            .any(|value_label| value_label != ANY_LABEL);
        if has_label && list_value != UNKNOWN_EXPRESSION {
            self.add_call(
                callee_child.node,
                OperationKind::Call,
                SUBSCRIPT_NAME,
                list_value,
                call_arguments,
            );
        }
        self.fact_builder.element_of(list_value)
    }

    /// Returns the value of what stands before a bracket or gets a new value. The walk leaves its name unread.
    pub(super) fn read_callee_value(&mut self, callee_child: ChildReading<'source, 'tree>) -> FactId {
        match callee_child.kind {
            SwiftKind::Name => self.find_name_value(callee_child.node, callee_child.text),
            SwiftKind::Member => self.find_member_value(callee_child.node, callee_child.value, callee_child.text),
            _ => callee_child.value,
        }
    }

    /// Reads a call of a function with no value before it. The function belongs to the type around the code or to a
    /// module. A local function or closure is no function of another file.
    fn read_function_call(
        &mut self,
        callee_child: ChildReading<'source, 'tree>,
        call_arguments: CallArguments,
    ) -> FactId {
        let function_name = self.fact_builder.intern(callee_child.text);
        let is_local = self.fact_builder.find_bound_value(function_name).is_some();
        if is_local || LANGUAGE_FUNCTIONS.contains(&callee_child.text) {
            return UNKNOWN_EXPRESSION;
        }
        let own_instance = self.fact_builder.own_expression();
        self.add_call(
            callee_child.node,
            OperationKind::BareCall,
            callee_child.text,
            own_instance,
            call_arguments,
        )
    }

    /// Reads a call of a method, or a new object of a type inside another one or of a module.
    fn read_method_call(
        &mut self,
        callee_child: ChildReading<'source, 'tree>,
        call_arguments: CallArguments,
        read_node: &mut ChildReading<'source, 'tree>,
    ) {
        let receiver_value = callee_child.value;
        let is_on_type = matches!(
            self.fact_builder.file_facts.expression(receiver_value),
            Expression::TypeName(_)
        );

        // `Shop.Order(id: id)` and `Order.init(id: id)` make an object
        let is_initializer = callee_child.text == INITIALIZER_NAME;
        if is_on_type && (is_initializer || is_type_text(callee_child.text)) {
            let dotted_name = self.to_dotted_name(callee_child.node);
            let type_name = dotted_name.strip_suffix(".init").unwrap_or(&dotted_name).to_owned();
            self.read_type_call(callee_child.node, &type_name, call_arguments, read_node);
            return;
        }
        let call_value = self.add_call(
            callee_child.node,
            OperationKind::Call,
            callee_child.text,
            receiver_value,
            call_arguments,
        );
        if !is_initializer {
            read_node.value = call_value;
        }
    }

    /// Reads a new object of a type.
    fn read_type_call(
        &mut self,
        name_node: Node<'tree>,
        written_name: &str,
        call_arguments: CallArguments,
        read_node: &mut ChildReading<'source, 'tree>,
    ) {
        // any type can stand in the place of a type parameter
        if self.find_type_parameter(written_name).is_some() {
            return;
        }

        // a copy of a list holds the same items, and a test can ask for a value that has to be there
        let full_name = self.to_full_type_name(written_name);
        let is_list_copy = LIST_COPIES.contains(&full_name.as_str()) && call_arguments.labels == "_:";
        if is_list_copy || full_name == UNWRAPPING_FUNCTION {
            read_node.value = call_arguments.find_first_value();
            return;
        }

        // the new object has the type itself
        self.fact_builder.add_type_use(&full_name, name_node);
        read_node.written_type = self.fact_builder.add_written_type(&full_name, Vec::new());
        read_node.value = self.add_call(
            name_node,
            OperationKind::Construct,
            &full_name,
            UNKNOWN_EXPRESSION,
            call_arguments,
        );
        if to_operation_index(read_node.value).is_none() {
            read_node.value = self
                .fact_builder
                .share_expression(Expression::Value(read_node.written_type));
        }
    }

    /// Adds a call and returns what the call gives.
    fn add_call(
        &mut self,
        name_node: Node<'tree>,
        operation_kind: OperationKind,
        called_name: &str,
        receiver_value: FactId,
        call_arguments: CallArguments,
    ) -> FactId {
        let labels_id = self.fact_builder.intern(&call_arguments.labels);
        let new_operation = NewOperation {
            name_node,
            kind: operation_kind,
            name: self.fact_builder.intern(called_name),
            receiver: receiver_value,
            arguments: call_arguments.values,
        };
        let call_value = self.fact_builder.add_operation(new_operation);

        // keep the labels, which are a part of the function's name
        let operation_index = to_operation_index(call_value);
        let operation_fact = operation_index.and_then(|index| self.fact_builder.file_facts.operations.get_mut(index));

        // add what the call says about its arguments
        if let Some(operation_fact) = operation_fact {
            operation_fact.labels = labels_id;
            operation_fact.first_argument_kind = call_arguments.first_argument_kind;
            operation_fact.type_argument = call_arguments.named_type;
            // Keep the await marker for overload selection.
            operation_fact.is_awaited = self.open_nodes.last().is_some_and(|call_node| call_node.is_awaited);
        }
        call_value
    }
}
