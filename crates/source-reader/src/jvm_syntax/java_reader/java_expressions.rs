//! Reads the values of a Java file's expressions and records its calls, its constructions and its reads of members.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::add_member_read;
use crate::jvm_syntax::java_reader::JavaReader;
use crate::syntax_tree::{list_syntax_children, unwrap_parentheses};
use crate::typed_languages::fact_builder::{NewOperation, starts_with_uppercase};
use crate::typed_languages::facts::{FactId, OperationKind, UNKNOWN_EXPRESSION};
use crate::typed_languages::strip_whitespace;

impl<'source> JavaReader<'source, '_> {
    /// Returns the value of an expression that the walk already left, or of a name or a literal.
    pub(super) fn value_of(&mut self, node: Node<'_>) -> FactId {
        let node = unwrap_parentheses(node);
        if let Some(expression_id) = self.fact_builder.recall_expression(node) {
            return expression_id;
        }
        match node.kind() {
            "identifier" => self.fact_builder.value_of_name(self.text(node), node),
            "this" => self.fact_builder.own_expression(),
            "string_literal" | "character_literal" | "true" | "false" | "null_literal" => {
                self.fact_builder.constant_expression()
            }
            node_kind if node_kind.ends_with("_integer_literal") || node_kind.ends_with("_floating_point_literal") => {
                self.fact_builder.constant_expression()
            }
            _ => UNKNOWN_EXPRESSION,
        }
    }

    /// Returns the value that a call is on. An unbound name is a member that the type inherits.
    pub(super) fn receiver_value(&mut self, node: Node<'_>) -> FactId {
        let node = unwrap_parentheses(node);
        match node.kind() {
            "identifier" => self.fact_builder.receiver_of_name(self.text(node), node),
            "super" => self.fact_builder.own_expression(),
            "field_access" if self.package_paths.contains(&node.id()) => {
                let dotted_names = strip_whitespace(self.text(node));
                self.fact_builder.member_chain(&dotted_names, node)
            }
            _ => self.value_of(node),
        }
    }

    /// Lists the values of a call's or a construction's first arguments.
    fn list_arguments(&mut self, call_node: Node<'_>) -> Vec<FactId> {
        let arguments_node = call_node.child_by_field_name("arguments");
        let argument_nodes = arguments_node.map(list_syntax_children).unwrap_or_default();
        argument_nodes
            .into_iter()
            .map(|argument_node| self.value_of(argument_node))
            .collect()
    }

    /// Records a call and what the call returns.
    pub(super) fn leave_call(&mut self, call_node: Node<'_>) {
        let Some(name_node) = call_node.child_by_field_name("name") else {
            return;
        };
        let name_text = self.text(name_node);
        let call_name = self.fact_builder.intern(name_text);
        let object_node = call_node.child_by_field_name("object");

        // read a call with no receiver, or on `super`, as a call on the type's own instance
        let is_bare = object_node.is_none_or(|object_node| object_node.kind() == "super");
        let receiver_id = match object_node {
            Some(object_node) => self.receiver_value(object_node),
            None => self.fact_builder.own_expression(),
        };

        // mark the loops and the lambdas that wait for their work, and a read whose result only gives its id
        if matches!(name_text, "join" | "joinAll" | "awaitAll") {
            self.fact_builder.mark_awaited();
        }
        if let Some(object_node) = object_node.filter(|_| name_text == "getId") {
            self.fact_builder.mark_id_read(unwrap_parentheses(object_node));
        }

        // keep what a call on a known receiver returns for the calls and the names that build on it
        if receiver_id == UNKNOWN_EXPRESSION {
            return;
        }
        let argument_ids = self.list_arguments(call_node);
        let expression_id = self.fact_builder.add_operation(NewOperation {
            name_node,
            kind: if is_bare {
                OperationKind::BareCall
            } else {
                OperationKind::Call
            },
            name: call_name,
            receiver: receiver_id,
            arguments: argument_ids,
        });
        self.fact_builder.remember_expression(call_node, expression_id);
    }

    /// Records a construction and the value that it makes.
    pub(super) fn leave_construction(&mut self, construction_node: Node<'_>) {
        let Some(type_node) = construction_node.child_by_field_name("type") else {
            return;
        };
        let written_type = self.read_written_type(type_node, 0);

        // find the name of the constructed type
        let written_types = &self.fact_builder.file_facts.written_types;
        let Some(type_name) = written_types
            .get(written_type as usize)
            .map(|written_type| written_type.name)
        else {
            return;
        };

        // keep the made value with its type arguments for the calls and the names that build on it
        let argument_ids = self.list_arguments(construction_node);
        let construction_id = self.fact_builder.add_operation(NewOperation {
            name_node: type_node,
            kind: OperationKind::Construct,
            name: type_name,
            receiver: UNKNOWN_EXPRESSION,
            arguments: argument_ids,
        });
        let expression_id = self.fact_builder.declared_value(written_type, construction_id);
        self.fact_builder.remember_expression(construction_node, expression_id);
    }

    /// Records a read of a member, or keeps a dotted name that can still be a package's name.
    pub(super) fn leave_field_access(&mut self, access_node: Node<'_>) {
        let (Some(object_node), Some(field_node)) = (
            access_node.child_by_field_name("object"),
            access_node.child_by_field_name("field"),
        ) else {
            return;
        };

        // read a member of a known value
        let field_name = self.text(field_node);
        let receiver_id = self.value_of(object_node);
        if receiver_id != UNKNOWN_EXPRESSION {
            add_member_read(&mut self.fact_builder, access_node, receiver_id, field_name);
            return;
        }

        // read a dotted name from an unbound name on as a package with a type, such as `java.util.Objects`
        let is_unbound_path = match object_node.kind() {
            "identifier" => !self.fact_builder.is_bound(self.text(object_node)),
            _ => self.package_paths.contains(&object_node.id()),
        };
        if !is_unbound_path {
            return;
        }

        // read a capitalized name as the type that ends the path. any other name can still be a package's name
        if starts_with_uppercase(field_name) {
            let type_name = self.fact_builder.dotted_type_name(self.text(access_node), access_node);
            self.fact_builder.remember_expression(access_node, type_name);
        } else {
            self.package_paths.insert(access_node.id());
        }
    }

    /// Joins the two sides of a `+` if both can be constants.
    pub(super) fn leave_binary(&mut self, binary_node: Node<'_>) {
        let Some((left_node, right_node, "+")) = self.split_operation(binary_node) else {
            return;
        };

        // keep the joined value for the expressions that build on it
        let (left_value, right_value) = (self.value_of(left_node), self.value_of(right_node));
        let joined_id = self.fact_builder.join_values(left_value, right_value);
        self.fact_builder.remember_expression(binary_node, joined_id);
    }

    /// Gives a cast the type that it names.
    pub(super) fn leave_cast(&mut self, cast_node: Node<'_>) {
        let written_type = self.read_optional_type(cast_node.child_by_field_name("type"));
        let expression_id = self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
        self.fact_builder.remember_expression(cast_node, expression_id);
    }

    /// Gives a read of an array's place one element of the array.
    pub(super) fn leave_array_access(&mut self, access_node: Node<'_>) {
        let Some(array_node) = access_node.child_by_field_name("array") else {
            return;
        };
        let array_id = self.value_of(array_node);
        let element_id = self.fact_builder.element_of(array_id);
        self.fact_builder.remember_expression(access_node, element_id);
    }

    /// Gives an assigned local or field its new value. A compound assignment leaves only the written type.
    pub(super) fn read_assignment(&mut self, assignment_node: Node<'_>) {
        let Some((left_node, right_node, assignment_operator)) = self.split_operation(assignment_node) else {
            return;
        };

        // read the assigned name. `this.name` always names a field
        let is_own_field = left_node.kind() == "field_access"
            && left_node
                .child_by_field_name("object")
                .is_some_and(|object_node| object_node.kind() == "this");
        let name_node = match left_node.kind() {
            "identifier" => left_node,
            _ if is_own_field => match left_node.child_by_field_name("field") {
                Some(field_node) => field_node,
                None => return,
            },
            _ => return,
        };
        let variable_name = self.fact_builder.intern(self.text(name_node));
        let Some(old_expression) = self.fact_builder.find_bound_value(variable_name) else {
            return;
        };

        // keep the written type and take the assigned value
        let origin_id = match assignment_operator {
            "=" => self.value_of(right_node),
            _ => UNKNOWN_EXPRESSION,
        };
        let written_type = self.fact_builder.written_type_of(old_expression);
        let expression_id = self.fact_builder.declared_value(written_type, origin_id);
        if is_own_field || !self.fact_builder.rebind_local(variable_name, expression_id) {
            self.fact_builder.rebind_field(variable_name, expression_id);
        }
    }

    /// Returns the left side, the right side and the operator of a binary expression or an assignment.
    fn split_operation<'tree>(&self, operation_node: Node<'tree>) -> Option<(Node<'tree>, Node<'tree>, &'source str)> {
        let operator_node = operation_node.child_by_field_name("operator")?;
        Some((
            operation_node.child_by_field_name("left")?,
            operation_node.child_by_field_name("right")?,
            self.text(operator_node),
        ))
    }
}
