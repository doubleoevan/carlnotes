//! Reads the functions, the methods and the initializers that a Swift file declares.

use tree_sitter::Node;

use crate::read_result::SymbolKind;
use crate::swift_syntax::argument_labels::{ANY_LABEL, ParameterLabel, write_parameter_labels};
use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::swift_syntax::swift_reader::SwiftReader;
use crate::swift_syntax::swift_reader::declarations::{DeclarationWords, list_children_with_fields, without_backticks};
use crate::swift_syntax::swift_reader::open_nodes::{OpenNode, is_type_kind};
use crate::swift_syntax::{INITIALIZER_NAME, SUBSCRIPT_NAME};
use crate::typed_languages::facts::{ARRAY_TYPE_NAME, Expression, FactId, FunctionFact, NO_FACT, UNKNOWN_EXPRESSION};
use crate::typed_languages::to_line_id;

/// Names the code that runs before an object goes away.
const DEINITIALIZER_NAME: &str = "deinit";

/// Marks a function that a call has to wait for.
const ASYNC_WORD: &str = "async";

/// Holds what the first line of a function says.
#[derive(Default)]
struct FunctionHeader<'source> {
    /// Holds the function's name.
    name: &'source str,
    /// Lists the labels that a call writes for the parameters.
    labels: Vec<ParameterLabel<'source>>,
    /// Lists the name that the code gives each parameter, with its written type.
    parameters: Vec<(&'source str, FactId)>,
    /// Marks the return type.
    return_type: FactId,
    /// Says whether a call has to wait for the function.
    is_async: bool,
}

impl<'source, 'tree> SwiftReader<'source, 'tree, '_> {
    /// Adds a function, a method or an initializer and goes into it.
    pub(super) fn enter_function(&mut self, open_node: &OpenNode<'tree>) {
        // read who can use the function, then its name, its parameters and its result
        let function_node = open_node.node;
        let declaration_words = self.read_declaration_words(function_node);
        let mut function_header = self.read_function_header(function_node);
        match open_node.kind {
            SwiftKind::Initializer => function_header.name = INITIALIZER_NAME,
            SwiftKind::Deinitializer => function_header.name = DEINITIALIZER_NAME,
            SwiftKind::Subscript => function_header.name = SUBSCRIPT_NAME,
            _ => {}
        }

        // a function inside code counts only there. its name hides the functions of the same name outside
        let outer_kind = self.open_nodes.last().map(|outer_node| outer_node.kind);
        let is_member = outer_kind.is_some_and(is_type_kind);
        let is_local = !self.is_in_type_or_file();
        let function_name = self.fact_builder.intern(function_header.name);
        if is_local {
            self.fact_builder.bind_local(function_name, UNKNOWN_EXPRESSION);
        }

        // list the function's symbol
        let symbol_kind = if is_member {
            SymbolKind::Method
        } else {
            SymbolKind::Function
        };
        let is_exported = !declaration_words.is_private && !is_local;
        self.add_symbol(open_node, function_header.name, symbol_kind, is_exported);

        // go into the function and give each parameter its value
        let has_code = has_function_code(function_node);
        let function_fact =
            self.build_function_fact(function_node, &function_header, declaration_words, is_local, has_code);
        self.fact_builder.enter_function(function_node, function_fact);
        for (parameter_name, written_type) in function_header.parameters {
            self.bind_typed_local(parameter_name, written_type);
        }
    }

    /// Writes down what a function's first line says.
    fn build_function_fact(
        &mut self,
        function_node: Node<'tree>,
        function_header: &FunctionHeader<'source>,
        declaration_words: DeclarationWords,
        is_local: bool,
        has_code: bool,
    ) -> FunctionFact {
        let parameter_labels = &function_header.labels;
        let required_count = parameter_labels
            .iter()
            .filter(|parameter_label| !parameter_label.has_default && !parameter_label.is_variadic)
            .count();
        FunctionFact {
            name: self.fact_builder.intern(function_header.name),
            owner: self.fact_builder.current_type,
            extension_receiver: NO_FACT,
            return_type: function_header.return_type,
            parameters: function_header
                .parameters
                .iter()
                .map(|(_, written_type)| *written_type)
                .collect(),
            annotations: declaration_words.annotations,
            line: to_line_id(function_node),
            is_private: declaration_words.is_private,
            is_suspend: function_header.is_async,
            is_local,
            required_count: u8::try_from(required_count).unwrap_or(u8::MAX),
            has_variable_arguments: parameter_labels
                .iter()
                .any(|parameter_label| parameter_label.is_variadic),
            has_no_code: !has_code,
            is_public: declaration_words.is_public,
            has_fixed_result: false,
            is_static: declaration_words.is_static,
            labels: self.fact_builder.intern(&write_parameter_labels(parameter_labels)),
        }
    }

    /// Reads a function's name, its type parameters, its parameters and its return type.
    fn read_function_header(&mut self, function_node: Node<'tree>) -> FunctionHeader<'source> {
        let mut function_header = FunctionHeader {
            return_type: NO_FACT,
            ..FunctionHeader::default()
        };
        let is_subscript = to_swift_kind(function_node) == SwiftKind::Subscript;
        let mut node_cursor = function_node.walk();
        for (child_node, field_number) in list_children_with_fields(&mut node_cursor) {
            match to_swift_kind(child_node) {
                SwiftKind::TypeParameters => self.read_type_parameters(child_node),
                SwiftKind::Parameter => self.read_parameter(child_node, !is_subscript, &mut function_header),

                // the type after the parameters is what the function returns. an operator's name is no word
                SwiftKind::WrittenType => function_header.return_type = self.read_written_type(child_node),
                _ if field_number == SWIFT_FIELDS.name && function_header.name.is_empty() => {
                    function_header.name = without_backticks(self.node_text(child_node));
                }

                // a call can leave out a parameter with a value of its own
                _ if field_number == SWIFT_FIELDS.default_value => {
                    if let Some(parameter_label) = function_header.labels.last_mut() {
                        parameter_label.has_default = true;
                    }

                    // the value itself can leave out its type
                    if let Some((_, written_type)) = function_header.parameters.last() {
                        self.default_types.insert(child_node.id(), *written_type);
                    }
                }
                _ if field_number == SWIFT_FIELDS.body => break,
                SwiftKind::Token if self.node_text(child_node) == ASYNC_WORD => function_header.is_async = true,
                _ => {}
            }
        }
        function_header
    }

    /// Reads one parameter: the label that a call writes, the name that the code writes and the type. The only name of a
    /// parameter is its label too, but not in the brackets after a value.
    fn read_parameter(
        &mut self,
        parameter_node: Node<'tree>,
        is_name_label: bool,
        function_header: &mut FunctionHeader<'source>,
    ) {
        let mut parameter_label = ParameterLabel::default();
        let mut parameter_name = "";
        let mut written_type = NO_FACT;

        // read the names and the type, which can come in any order
        let mut node_cursor = parameter_node.walk();
        for (child_node, field_number) in list_children_with_fields(&mut node_cursor) {
            // sort the parts by what they are
            match to_swift_kind(child_node) {
                SwiftKind::WrittenType => {
                    parameter_label.is_function |= self.is_function_type(child_node);
                    written_type = self.read_written_type(child_node);
                }
                SwiftKind::Name if field_number == SWIFT_FIELDS.external_name => {
                    parameter_label.label = without_backticks(self.node_text(child_node));
                }
                SwiftKind::Name => parameter_name = without_backticks(self.node_text(child_node)),
                SwiftKind::Token => match self.node_text(child_node) {
                    "..." => parameter_label.is_variadic = true,

                    // only a function can escape
                    parameter_word => parameter_label.is_function |= parameter_word.contains("@escaping"),
                },
                _ => {}
            }
        }

        // the code sees the values of a parameter that takes any number of them as a list
        if parameter_label.is_variadic {
            written_type = self.fact_builder.add_written_type(ARRAY_TYPE_NAME, vec![written_type]);
        }

        // write the label down
        if parameter_label.label.is_empty() && is_name_label {
            parameter_label.label = parameter_name;
        }

        // `_` stands for a parameter with no label
        if parameter_label.label.is_empty() {
            parameter_label.label = ANY_LABEL;
        }
        function_header.labels.push(parameter_label);
        function_header.parameters.push((parameter_name, written_type));
    }

    /// Gives a local name a value of a written type, or a value of no known type.
    pub(super) fn bind_typed_local(&mut self, local_name: &str, written_type: FactId) {
        let name_id = self.fact_builder.intern(local_name);

        // a name with no type still hides an outer one
        let expression_id = if written_type == NO_FACT {
            UNKNOWN_EXPRESSION
        } else {
            self.fact_builder.share_expression(Expression::Value(written_type))
        };
        self.fact_builder.bind_local(name_id, expression_id);
    }

    /// Goes into the code of a computed property, or into the code that runs around a new value of a property.
    pub(super) fn enter_computed_value(&mut self, code_node: Node<'tree>) {
        // the code after a subscript belongs to the subscript
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };
        if outer_node.kind != SwiftKind::Variables {
            self.fact_builder.enter_scope(code_node);
            return;
        }

        // take the name and the type of the property that the code belongs to
        let is_local = !self.is_member_variable();
        let (property_name, written_type) = self.find_open_variable(&outer_node);
        let mut function_header = FunctionHeader {
            name: property_name,
            return_type: written_type,
            ..FunctionHeader::default()
        };
        function_header.labels.clear();

        // the code of a variable inside a function belongs to that function
        if is_local {
            self.fact_builder.enter_scope(code_node);
        } else {
            let function_fact =
                self.build_function_fact(code_node, &function_header, DeclarationWords::default(), true, true);
            self.fact_builder.enter_function(code_node, function_fact);
        }

        // a setter and an observer get the new value or the old one
        for value_name in ["newValue", "oldValue"] {
            self.bind_typed_local(value_name, written_type);
        }
    }
}

/// Says whether a declaration has code of its own. A protocol only names its functions, and the code after a subscript
/// looks like the code of a computed property.
fn has_function_code(function_node: Node<'_>) -> bool {
    let mut node_cursor = function_node.walk();
    function_node.child_by_field_id(SWIFT_FIELDS.body).is_some()
        || function_node
            .named_children(&mut node_cursor)
            .any(|child_node| to_swift_kind(child_node) == SwiftKind::ComputedValue)
}
