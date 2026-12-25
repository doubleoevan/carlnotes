//! Reads what a call writes into the names after `out` and `ref`. Only a Security check asks for it.

use super::{CSharpReader, ChildReading, OpenNode};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, to_field};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Stands before a name that a call gives its first value.
const OUT_WORD: &str = "out";

/// Stands before a name that a call can read and change.
const REF_WORD: &str = "ref";

/// Starts the name of each call that reads a text as a value of a type, such as `int.TryParse`.
const PARSING_CALL_START: &str = "TryParse";

/// Starts the name of each call that makes a value of a type from what it gets, such as `Uri.TryCreate`.
const CREATING_CALL_START: &str = "TryCreate";

/// Names the type whose calls read a text as one of the names that the code declares.
const ENUM_TYPE_NAME: &str = "Enum";

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Reads an argument of a call. A name after `out` or `ref` has what the call writes into it from here on. After
    /// `ref` it can keep its own value too.
    pub(super) fn read_argument(&mut self, argument_node: &OpenNode<'tree>) -> FactId {
        let last_child = self.last_child(argument_node);
        let argument_value = self.last_value(argument_node);
        let name_child = last_child.filter(|last_child| last_child.kind == CSharpKind::Name && self.is_security());
        let Some(name_child) = name_child else {
            return argument_value;
        };

        // the word before the name says what the call does with it
        let leading_bytes = argument_node.node.start_byte()..name_child.node.start_byte();
        let leading_text = self.source_text.get(leading_bytes).unwrap_or_default().trim_end();

        // a call can leave the value of a name after `ref` as it is
        let operator_kind = if leading_text.ends_with(OUT_WORD) {
            CSharpKind::Other
        } else if leading_text.ends_with(REF_WORD) {
            CSharpKind::CoalesceAssign
        } else {
            return argument_value;
        };

        // give the name its new value as an assignment does. the call itself gets the old one
        let mut written_child = ChildReading::new(argument_node.node, CSharpKind::Other, argument_node.field);
        written_child.value = self.find_output_argument_value(argument_node);
        self.assign_name(name_child, operator_kind, written_child);
        argument_value
    }

    /// Returns the value that a call writes into the name after `out` or `ref`. `int.TryParse(text, out var id)` writes
    /// a value of the parsed type. `Uri.TryCreate(text, kind, out var address)` writes a value that is made of the
    /// arguments. Any other call writes a part of the value that the call is on.
    pub(super) fn find_output_argument_value(&mut self, argument_node: &OpenNode<'tree>) -> FactId {
        // find the call around the argument, which can be open itself
        let mut outer_nodes = self.open_nodes.iter().rev();
        let call_node = outer_nodes
            .find(|outer_node| outer_node.kind != CSharpKind::Argument)
            .filter(|outer_node| outer_node.kind == CSharpKind::Invocation)
            .copied();
        let Some(call_node) = call_node else {
            return UNKNOWN_EXPRESSION;
        };

        // find what the call is on
        let called_child = self.child_readings.get(call_node.first_child).copied();
        let Some(called_child) = called_child
            .filter(|child_reading| matches!(child_reading.kind, CSharpKind::MemberAccess | CSharpKind::MemberBinding))
        else {
            return UNKNOWN_EXPRESSION;
        };

        // the type stands before the name of the call or between its angle brackets
        let called_name =
            to_field(called_child.node, CSHARP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        let type_node = to_field(called_child.node, CSHARP_FIELDS.expression);
        let is_creating_call = called_name.starts_with(CREATING_CALL_START)
            && type_node.is_some_and(|type_node| starts_with_uppercase(self.node_text(type_node)));
        let is_parsing_call = called_name.starts_with(PARSING_CALL_START);

        // any other call gives a part of the value that it is on
        let Some(type_node) = type_node.filter(|_| is_parsing_call || is_creating_call) else {
            return self.fact_builder.element_of(called_child.value);
        };

        // a creating call makes the value from the arguments before the name. an enum has only the values that the code
        // declares
        let type_text = self.node_text(type_node);
        let first_value = if is_creating_call {
            self.choose_value(call_node.first_child + 1..argument_node.first_child)
        } else if type_text == ENUM_TYPE_NAME {
            self.fact_builder.constant_expression()
        } else {
            UNKNOWN_EXPRESSION
        };

        // take the type between the angle brackets before the one that the call is on
        let parsed_type = if called_child.type_argument == NO_FACT {
            self.fact_builder.add_written_type(type_text, Vec::new())
        } else {
            called_child.type_argument
        };
        self.fact_builder.declared_value(parsed_type, first_value)
    }
}
