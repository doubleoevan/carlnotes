//! Reads the values of a Kotlin file's expressions and records its calls and its reads of members.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{add_member_read, parent_of_kind};
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_written_types::first_type_child;
use crate::jvm_syntax::symbols::first_child_of_kind;
use crate::jvm_syntax::to_literal_text;
use crate::syntax_tree::{list_syntax_children, unwrap_parentheses};
use crate::typed_languages::fact_builder::{NewOperation, starts_with_uppercase};
use crate::typed_languages::facts::{FactId, OperationKind, UNKNOWN_EXPRESSION};
use crate::typed_languages::strip_whitespace;

/// Limits the calls on a receiver with no known type that one file keeps. Only an extension function can declare them.
const MAXIMUM_UNTYPED_CALLS: usize = 200;

impl<'source> KotlinReader<'source, '_> {
    /// Returns the value of an expression that the walk already left, or of a name or a literal.
    pub(super) fn value_of(&mut self, node: Node<'_>) -> FactId {
        let node = unwrap_value(node);
        if let Some(expression_id) = self.fact_builder.recall_expression(node) {
            return expression_id;
        }
        match node.kind() {
            "simple_identifier" => self.fact_builder.value_of_name(self.text(node), node),
            "this_expression" => self.fact_builder.own_expression(),
            "string_literal" if to_literal_text(node, self.source_text).is_none() => UNKNOWN_EXPRESSION,
            "string_literal" | "boolean_literal" | "character_literal" | "null_literal" => {
                self.fact_builder.constant_expression()
            }
            // read any other literal as a constant. a lambda and an object are no constants
            node_kind
                if node_kind.ends_with("_literal")
                    && node_kind != "lambda_literal"
                    && node_kind != "object_literal" =>
            {
                self.fact_builder.constant_expression()
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns the value that a call or a read is on. An unbound name is an inherited member or a top-level property.
    pub(super) fn receiver_value(&mut self, node: Node<'_>) -> FactId {
        let node = unwrap_value(node);
        match node.kind() {
            "simple_identifier" => self.fact_builder.receiver_of_name(self.text(node), node),
            "super_expression" => self.fact_builder.own_expression(),
            "navigation_expression" if self.package_paths.contains(&node.id()) => {
                let dotted_names = strip_whitespace(self.text(node));
                self.fact_builder.member_chain(&dotted_names, node)
            }
            _ => self.value_of(node),
        }
    }

    /// Returns the name after a navigation's dot, or nothing for a navigation to `class` or to parentheses.
    pub(super) fn to_member_name(&self, navigation_node: Node<'_>) -> Option<&'source str> {
        let suffix_node = first_child_of_kind(navigation_node, "navigation_suffix")?;
        let name_node = first_child_of_kind(suffix_node, "simple_identifier")?;
        Some(self.text(name_node))
    }

    /// Lists the values of a call's first arguments.
    fn list_arguments(&mut self, call_node: Node<'_>) -> Vec<FactId> {
        let argument_nodes = first_child_of_kind(call_node, "call_suffix")
            .and_then(|suffix_node| first_child_of_kind(suffix_node, "value_arguments"))
            .map(list_syntax_children)
            .unwrap_or_default();

        // read the value of each argument, its last node. a named argument holds its name first
        argument_nodes
            .into_iter()
            .filter_map(|argument_node| list_syntax_children(argument_node).into_iter().last())
            .map(|value_node| self.value_of(value_node))
            .collect()
    }

    /// Records a call and what the call returns.
    pub(super) fn leave_call(&mut self, call_node: Node<'_>) {
        let Some(callee_node) = call_node.named_child(0) else {
            return;
        };

        // read the call's name and the value that the call is on
        let (name_text, receiver_id, is_bare) = match callee_node.kind() {
            // a call of a local name runs a local function or a value of the file
            "simple_identifier" if self.fact_builder.is_bound(self.text(callee_node)) => return,
            "simple_identifier" => (self.text(callee_node), self.fact_builder.own_expression(), true),
            "navigation_expression" => {
                let (Some(name_text), Some(receiver_node)) =
                    (self.to_member_name(callee_node), callee_node.named_child(0))
                else {
                    return;
                };

                // mark a read whose result only gives its id
                if name_text == "getId" {
                    self.fact_builder.mark_id_read(unwrap_value(receiver_node));
                }
                let is_super = receiver_node.kind() == "super_expression";
                (name_text, self.receiver_value(receiver_node), is_super)
            }
            _ => return,
        };
        if matches!(name_text, "join" | "joinAll" | "awaitAll") {
            self.fact_builder.mark_awaited();
        }

        // list a capitalized bare call as a type. the call can construct a class of another file
        if is_bare && starts_with_uppercase(name_text) {
            self.fact_builder.add_type_use(name_text, call_node);
        }

        // record the call with its receiver and its arguments
        let call_name = self.fact_builder.intern(name_text);
        if receiver_id == UNKNOWN_EXPRESSION {
            // keep a few calls on a receiver with no known type. an extension function can declare them
            self.untyped_call_count += 1;
            if self.untyped_call_count > MAXIMUM_UNTYPED_CALLS {
                return;
            }
        }
        let argument_ids = self.list_arguments(call_node);
        let expression_id = self.fact_builder.add_operation(NewOperation {
            name_node: callee_node,
            kind: if is_bare {
                OperationKind::BareCall
            } else {
                OperationKind::Call
            },
            name: call_name,
            receiver: receiver_id,
            arguments: argument_ids,
        });

        // keep what a call on a known receiver returns. a call on any other receiver returns nothing known
        if receiver_id != UNKNOWN_EXPRESSION {
            self.fact_builder.remember_expression(call_node, expression_id);
        }
    }

    /// Records a read of a member, or keeps a dotted name that can still be a package's name.
    pub(super) fn leave_navigation(&mut self, navigation_node: Node<'_>) {
        // skip a navigation that names the function of a call. the walk reads the name with the call
        let is_callee = parent_of_kind(&self.open_ancestors, "call_expression")
            .and_then(|call_node| call_node.named_child(0))
            .is_some_and(|callee_node| callee_node.id() == navigation_node.id());
        let (false, Some(member_name), Some(receiver_node)) = (
            is_callee,
            self.to_member_name(navigation_node),
            navigation_node.named_child(0),
        ) else {
            return;
        };

        // read a member of a known value
        let receiver_node = unwrap_value(receiver_node);
        let receiver_id = self.value_of(receiver_node);
        if receiver_id != UNKNOWN_EXPRESSION {
            self.read_member(navigation_node, receiver_node, receiver_id, member_name);
            return;
        }

        // read a dotted name from an unbound name on as a package with a type, such as `java.util.Objects`
        let is_unbound_path = match receiver_node.kind() {
            "simple_identifier" => !self.fact_builder.is_bound(self.text(receiver_node)),
            _ => self.package_paths.contains(&receiver_node.id()),
        };
        if !is_unbound_path {
            return;
        }

        // read a capitalized name as the type that ends the path
        if starts_with_uppercase(member_name) {
            let type_name = self
                .fact_builder
                .dotted_type_name(self.text(navigation_node), navigation_node);
            self.fact_builder.remember_expression(navigation_node, type_name);
            return;
        }

        // list the first name. another file can declare the name as a top-level property
        if receiver_node.kind() == "simple_identifier" {
            let receiver_name = self.fact_builder.intern(self.text(receiver_node));
            self.fact_builder.add_value_use(receiver_name, navigation_node);
        }
        self.package_paths.insert(navigation_node.id());
    }

    /// Records a read of a member of a value. A read of `id` marks the read below it as one that only gives its id.
    fn read_member(&mut self, read_node: Node<'_>, receiver_node: Node<'_>, receiver_id: FactId, member_name: &str) {
        if member_name == "id" {
            self.fact_builder.mark_id_read(receiver_node);
        }
        add_member_read(&mut self.fact_builder, read_node, receiver_id, member_name);
    }

    /// Joins the parts of a string template if each part can be a constant. A string with no changing part is a literal
    /// and needs no entry.
    pub(super) fn leave_template(&mut self, template_node: Node<'_>) {
        // join each changing part to the text before it. the text starts as a constant
        let mut joined_id = None;
        for part_node in list_syntax_children(template_node) {
            let part_id = match part_node.kind() {
                "interpolated_identifier" => self.fact_builder.value_of_name(self.text(part_node), part_node),
                "interpolated_expression" => part_node
                    .named_child(0)
                    .map_or(UNKNOWN_EXPRESSION, |value_node| self.value_of(value_node)),
                _ => continue,
            };
            let text_so_far = joined_id.unwrap_or_else(|| self.fact_builder.constant_expression());
            joined_id = Some(self.fact_builder.join_values(text_so_far, part_id));
        }
        if let Some(joined_id) = joined_id {
            self.fact_builder.remember_expression(template_node, joined_id);
        }
    }

    /// Joins the two sides of a `+` if both can be constants.
    pub(super) fn leave_additive(&mut self, additive_node: Node<'_>) {
        let (Some(left_node), Some(right_node)) = (additive_node.named_child(0), additive_node.named_child(1)) else {
            return;
        };
        if first_child_of_kind(additive_node, "+").is_none() {
            return;
        }

        // keep the joined value for the expressions that build on it
        let (left_value, right_value) = (self.value_of(left_node), self.value_of(right_node));
        let joined_id = self.fact_builder.join_values(left_value, right_value);
        self.fact_builder.remember_expression(additive_node, joined_id);
    }

    /// Gives a cast the type that it names.
    pub(super) fn leave_cast(&mut self, cast_node: Node<'_>) {
        let written_type = self.read_optional_type(first_type_child(cast_node));
        let expression_id = self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
        self.fact_builder.remember_expression(cast_node, expression_id);
    }

    /// Gives a read of a collection's place one element, and a value with a fallback the value itself.
    pub(super) fn leave_first_value(&mut self, expression_node: Node<'_>) {
        let Some(first_node) = expression_node.named_child(0) else {
            return;
        };
        let first_value = self.value_of(first_node);
        let expression_id = match expression_node.kind() {
            "indexing_expression" => self.fact_builder.element_of(first_value),
            _ => first_value,
        };
        self.fact_builder.remember_expression(expression_node, expression_id);
    }

    /// Gives an assigned local or property its new value. A compound assignment leaves only the written type.
    pub(super) fn read_assignment(&mut self, assignment_node: Node<'_>) {
        let (Some(left_node), Some(right_node)) = (
            assignment_node.named_child(0),
            list_syntax_children(assignment_node).into_iter().last(),
        ) else {
            return;
        };

        // read the assigned name, if the left side is one plain name
        let Some(name_node) =
            first_child_of_kind(left_node, "simple_identifier").filter(|_| left_node.named_child_count() == 1)
        else {
            return;
        };
        let variable_name = self.fact_builder.intern(self.text(name_node));

        // keep the written type and take the assigned value
        let Some(old_expression) = self.fact_builder.find_bound_value(variable_name) else {
            return;
        };
        let origin_id = match first_child_of_kind(assignment_node, "=") {
            Some(_) => self.value_of(right_node),
            None => UNKNOWN_EXPRESSION,
        };
        let written_type = self.fact_builder.written_type_of(old_expression);
        let expression_id = self.fact_builder.declared_value(written_type, origin_id);
        if !self.fact_builder.rebind_local(variable_name, expression_id) {
            self.fact_builder.rebind_field(variable_name, expression_id);
        }
    }
}

/// Returns the expression inside parentheses and before a `!!`.
fn unwrap_value(node: Node<'_>) -> Node<'_> {
    let mut inner_node = unwrap_parentheses(node);

    // unwrap each `!!` and the parentheses below it
    while inner_node.kind() == "postfix_expression" {
        let Some(operand_node) = inner_node.named_child(0) else {
            return inner_node;
        };
        inner_node = unwrap_parentheses(operand_node);
    }
    inner_node
}
