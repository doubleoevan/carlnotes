//! Reads the calls, the reads of members and the new values of members in a C# file.

use super::values::is_creation;
use super::{CSharpReader, ChildReading, JoinedTasks, OpenNode};
use crate::csharp_syntax::name_roles::{
    JOB_CALL, JOINING_CALL, NO_ROWS_CALL, NO_ROWS_MEMBER, QUERY_CALL, READ_MEMBER, ROUTE_CALL, SECURITY_MEMBER,
    WRITTEN_MEMBER,
};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber, to_csharp_kind, to_field};
use crate::read_request::InspectionKind;
use crate::syntax_tree::to_end_line;
use crate::typed_languages::fact_builder::{NewOperation, starts_with_uppercase};
use crate::typed_languages::facts::{
    Expression, FactId, FirstArgumentKind, NO_FACT, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};

/// Names the function that turns a name into a fixed text.
const NAME_FUNCTION: &str = "nameof";

/// Lists the properties of a value that never load a relation.
const PLAIN_PROPERTIES: [&str; 5] = ["Count", "HasValue", "Key", "Length", "Value"];

/// Limits the tasks that one call such as `Task.WhenAll` ends. The names of the other ones stay tasks.
const MAXIMUM_JOINED_TASKS: usize = 64;

/// Holds what a call names.
pub(super) struct CalledName {
    /// Says whether the call names a value before the called name.
    operation_kind: OperationKind,
    /// Marks the called name.
    pub(super) name: FactId,
    /// Marks the value before the called name.
    pub(super) receiver: FactId,
    /// Marks the first type between the angle brackets.
    pub(super) type_argument: FactId,
}

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Reads a call and returns the value that it yields.
    pub(super) fn read_invocation(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let Some(called_child) = self.child_readings.get(open_node.first_child).copied() else {
            return UNKNOWN_EXPRESSION;
        };

        // read `nameof(…)` as a fixed text
        if called_child.kind == CSharpKind::Name && self.node_text(called_child.node) == NAME_FUNCTION {
            return self.fact_builder.constant_expression();
        }

        // count the call for the code around it and find its name
        self.change_context(|context_fact| context_fact.has_call = true);
        let Some(called_name) = self.read_called_name(called_child) else {
            return UNKNOWN_EXPRESSION;
        };

        // mark the line for the map
        self.mark_called_line(called_name.name, to_end_line(called_child.node));
        if self.reader_input.name_roles.has_mark(called_name.name, NO_ROWS_CALL) {
            self.mark_loop_without_rows(open_node.field);
        }

        // list what the call gets
        let argument_values = self.list_argument_values(open_node);

        // `await` on a call that waits for several tasks needs all of them
        let joined_tasks: Vec<FactId> = if self.reader_input.name_roles.has_mark(called_name.name, JOINING_CALL) {
            let every_task = argument_values
                .iter()
                .flat_map(|argument_value| self.list_written_items(argument_value));
            every_task.take(MAXIMUM_JOINED_TASKS).copied().collect()
        } else {
            Vec::new()
        };

        // add the call to the operations of the file
        let first_argument_kind = self.read_first_argument_kind(open_node);
        let result_value = self.fact_builder.add_operation(NewOperation {
            name_node: called_child.node,
            kind: called_name.operation_kind,
            name: called_name.name,
            receiver: called_name.receiver,
            arguments: argument_values,
        });
        if !joined_tasks.is_empty() {
            self.joined_tasks = JoinedTasks {
                joined_value: result_value,
                tasks: joined_tasks,
            };
        }

        // keep the type between the angle brackets and what the first argument is
        let call_operation = to_operation_index(result_value)
            .and_then(|operation_index| self.fact_builder.file_facts.operations.get_mut(operation_index));
        if let Some(call_operation) = call_operation {
            call_operation.type_argument = called_name.type_argument;
            call_operation.first_argument_kind = first_argument_kind;
        }
        result_value
    }

    /// Returns what a call names. A call of a local variable names no method.
    pub(super) fn read_called_name(&mut self, called_child: ChildReading<'tree>) -> Option<CalledName> {
        match called_child.kind {
            CSharpKind::Name | CSharpKind::GenericName => {
                let (name_text, type_argument) = self.read_generic_name(called_child.node);
                if self.local_names.find_value(name_text).is_some() {
                    return None;
                }
                Some(CalledName {
                    operation_kind: OperationKind::BareCall,
                    name: self.fact_builder.intern(name_text),
                    receiver: self.fact_builder.own_expression(),
                    type_argument,
                })
            }
            CSharpKind::MemberAccess | CSharpKind::MemberBinding => Some(CalledName {
                operation_kind: OperationKind::Call,
                name: called_child.name,
                receiver: called_child.value,
                type_argument: called_child.type_argument,
            }),
            _ => None,
        }
    }

    /// Says what the first argument of a call is.
    fn read_first_argument_kind(&self, open_node: &OpenNode<'tree>) -> FirstArgumentKind {
        let mut child_readings = self.child_readings[open_node.first_child..].iter();
        let first_argument = child_readings.find(|argument_child| argument_child.kind == CSharpKind::Argument);
        let argument_value = first_argument.and_then(|first_argument| first_argument.node.child(0));
        match argument_value.map(to_csharp_kind) {
            Some(CSharpKind::Lambda) => FirstArgumentKind::Lambda,
            Some(CSharpKind::InterpolatedText) => FirstArgumentKind::InterpolatedText,
            _ => FirstArgumentKind::Other,
        }
    }

    /// Lists the values that a call or a creation gets.
    pub(super) fn list_argument_values(&self, open_node: &OpenNode<'tree>) -> Vec<FactId> {
        self.child_readings[open_node.first_child..]
            .iter()
            .filter(|argument_child| argument_child.kind == CSharpKind::Argument)
            .map(|argument_child| argument_child.value)
            .collect()
    }

    /// Marks the line of a call that registers a route, starts a job or runs a query.
    fn mark_called_line(&mut self, called_name: FactId, call_line: usize) {
        let name_roles = self.reader_input.name_roles;
        if name_roles.has_mark(called_name, ROUTE_CALL) {
            self.map_lines.routes.push(call_line);
        }

        // a call can have more than one mark
        if name_roles.has_mark(called_name, JOB_CALL) {
            self.map_lines.jobs.push(call_line);
        }
        if name_roles.has_mark(called_name, QUERY_CALL) {
            self.map_lines.queries.push(call_line);
        }
    }

    /// Reads a member of a value. The node around it decides whether the member is called, read or changed.
    pub(super) fn read_member(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'tree> {
        let mut read_node = ChildReading::new(open_node.node, open_node.kind, open_node.field);
        let Some(name_child) = self.last_child(open_node) else {
            return read_node;
        };

        // find the value before the name
        read_node.value = if open_node.kind == CSharpKind::MemberBinding {
            self.value_before_question_mark(open_node)
        } else {
            self.read_child_value(open_node.first_child)
        };

        // read the name with the type between its angle brackets
        let (name_text, type_argument) = self.read_generic_name(name_child.node);
        read_node.name = self.fact_builder.intern(name_text);
        read_node.type_argument = type_argument;
        if self.reader_input.name_roles.has_mark(read_node.name, NO_ROWS_MEMBER) {
            self.mark_loop_without_rows(open_node.field);
        }

        // check whether an assignment changes the member
        let is_changed = open_node.field == CSHARP_FIELDS.left
            && self
                .open_nodes
                .last()
                .is_some_and(|outer_node| outer_node.kind == CSharpKind::Assignment);

        // leave out a called name, a changed member and a member of an unknown value
        if open_node.field == CSHARP_FIELDS.function || is_changed || read_node.value == UNKNOWN_EXPRESSION {
            return read_node;
        }

        // keep a read that a check asks for: the result of a task, a member that can load rows in a loop, or a member
        // that a package can declare
        let is_wanted_read = match self.reader_input.inspection_kind {
            InspectionKind::Performance => self.is_inside_context() && !PLAIN_PROPERTIES.contains(&name_text),
            InspectionKind::Upgrades => true,
            _ => false,
        };
        if (is_wanted_read && starts_with_uppercase(name_text))
            || self.reader_input.name_roles.has_mark(read_node.name, READ_MEMBER)
        {
            read_node.kind = CSharpKind::Other;
            read_node.value = self.fact_builder.add_operation(NewOperation {
                name_node: name_child.node,
                kind: OperationKind::Read,
                name: read_node.name,
                receiver: read_node.value,
                arguments: Vec::new(),
            });
        }
        read_node
    }

    /// Returns the value before the `?.` or the `?[` that a node goes on from.
    pub(super) fn value_before_question_mark(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        // a node whose value before the mark is still unread stands inside that value
        let mut inner_first_child = open_node.first_child;
        let mut value_child_index = None;

        // walk outward to the nearest node with a question mark
        for outer_node in self.open_nodes.iter().rev() {
            if outer_node.kind == CSharpKind::ConditionalAccess && outer_node.first_child < inner_first_child {
                value_child_index = Some(outer_node.first_child);
                break;
            }

            // look at the node around this one
            inner_first_child = outer_node.first_child;
        }
        value_child_index.map_or(UNKNOWN_EXPRESSION, |value_child_index| {
            self.read_child_value(value_child_index)
        })
    }

    /// Reads an assignment. It gives a local name a new value or writes down the new value of a listed member.
    pub(super) fn read_assignment(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'tree> {
        let mut read_node = ChildReading::new(open_node.node, CSharpKind::Other, open_node.field);
        let left_child = self.child_readings.get(open_node.first_child).copied();
        let Some(left_child) = left_child.filter(|_| self.child_readings.len() > open_node.first_child + 1) else {
            return read_node;
        };
        let operator_kind = self.child_readings[open_node.first_child + 1].kind;
        let is_plus_assign = operator_kind == CSharpKind::PlusAssign;

        // a member between the braces of a new object waits for the object, and so does one between inner braces
        let is_in_creation = self.open_nodes.last().is_some_and(|outer_node| {
            is_creation(outer_node.kind)
                || (outer_node.kind == CSharpKind::Assignment
                    && self.has_child_of_kind(outer_node, CSharpKind::InitializerStart))
        });
        match left_child.kind {
            CSharpKind::Name if is_in_creation => read_node = self.read_set_member(open_node, left_child.node),
            CSharpKind::Name => {
                read_node.value = self.last_value(open_node);
                self.assign_name(left_child, operator_kind, read_node);
            }
            CSharpKind::MemberAccess | CSharpKind::MemberBinding => {
                read_node.value = self.last_value(open_node);

                // a number that grows has no value that a check can follow
                let new_value = if is_plus_assign && !self.is_security() {
                    UNKNOWN_EXPRESSION
                } else {
                    read_node.value
                };
                self.write_member_value(left_child, left_child.value, new_value);
            }

            // only a Security check asks what an item of a list holds
            _ if self.is_security() => {
                read_node.value = self.last_value(open_node);
                self.write_list_item(left_child, read_node.value);
            }
            _ => {}
        }
        read_node
    }

    /// Gives a local name or a member of the type around the code the value of an assignment.
    pub(super) fn assign_name(
        &mut self,
        name_child: ChildReading<'tree>,
        operator_kind: CSharpKind,
        assignment_child: ChildReading<'tree>,
    ) {
        let name_text = self.node_text(name_child.node);
        let Some(name_index) = self.local_names.find_index(name_text) else {
            // any other name is a member of the type around the code
            let own_member = ChildReading {
                name: self.fact_builder.intern(name_text),
                ..name_child
            };
            let own_instance = self.fact_builder.own_expression();
            self.write_member_value(own_member, own_instance, assignment_child.value);
            return;
        };

        let old_value = self.local_names.read_name(name_index).value;
        let is_default_assignment = operator_kind == CSharpKind::CoalesceAssign;

        // `text += part` keeps the old value too. `text ??= part` does so in a Security read
        let new_value = if operator_kind == CSharpKind::PlusAssign {
            self.join_texts(old_value, assignment_child.value)
        } else if is_default_assignment && self.is_security() {
            self.choose_between(old_value, assignment_child.value)
        } else {
            assignment_child.value
        };

        // `sort ??= "name"` only fills a name that has no value
        let is_fixed_default = is_default_assignment && self.is_fixed(new_value);
        if !is_fixed_default {
            self.rebind_local(name_index, new_value, assignment_child.field);
        }
    }

    /// Writes down the new value of a member that a check reads. A Security check reads each member of the type around
    /// the code and each member of an object that gets a value that can change. A Tech Stack read asks for each member
    /// of another value.
    pub(super) fn write_member_value(
        &mut self,
        member_child: ChildReading<'tree>,
        receiver_value: FactId,
        new_value: FactId,
    ) {
        let name_roles = self.reader_input.name_roles;
        let is_own_member = receiver_value == self.fact_builder.own_expression();

        // a base class from a package can declare a member that the code writes behind `this`
        let written_name = to_field(member_child.node, CSHARP_FIELDS.name).filter(|_| is_own_member);
        if self.reader_input.inspection_kind == InspectionKind::Upgrades
            && let Some(name_node) = written_name.filter(|name_node| starts_with_uppercase(self.node_text(*name_node)))
        {
            self.fact_builder.add_value_use(member_child.name, name_node);
            self.fact_builder.mark_name_without_dot(member_child.name);
        }

        // keep the write only if a check asks about the member
        let is_listed_member = name_roles.has_mark(member_child.name, WRITTEN_MEMBER)
            || match self.reader_input.inspection_kind {
                InspectionKind::Security => {
                    let is_followed_value =
                        receiver_value != UNKNOWN_EXPRESSION && !self.fact_builder.is_constant(new_value);
                    is_own_member || is_followed_value || name_roles.has_mark(member_child.name, SECURITY_MEMBER)
                }
                InspectionKind::Upgrades => !is_own_member && receiver_value != UNKNOWN_EXPRESSION,
                _ => false,
            };
        if is_listed_member || self.is_kept_object(new_value) {
            self.fact_builder.add_operation(NewOperation {
                name_node: member_child.node,
                kind: OperationKind::Write,
                name: member_child.name,
                receiver: receiver_value,
                arguments: vec![new_value],
            });
        }
    }

    /// Gives the local name at an index a new value. The name keeps the type that its declaration wrote.
    fn rebind_local(&mut self, name_index: usize, new_value: FactId, assigned_field_number: FieldNumber) {
        let local_name = self.local_names.read_name(name_index);
        let written_type = self.fact_builder.written_type_of(local_name.value);
        let local_value = if written_type == NO_FACT {
            new_value
        } else {
            self.read_declared_value(written_type, new_value)
        };

        // a default such as `if (sort == null) sort = "name"` leaves the value from before the branch possible
        let should_keep_earlier_value = self.is_fixed(local_value) && !self.is_fixed(local_name.value);
        if local_name.has_value
            && (should_keep_earlier_value || self.is_security())
            && let Some(branch_depth) = self.find_branch(name_index, assigned_field_number)
        {
            self.local_names.save_earlier_value(name_index, branch_depth);
        }

        // give the name its new value
        self.local_names.set_value(name_index, local_value);
        self.name_value(local_name.name, local_value);
    }

    /// Finds the innermost code that may not run and that a name is declared outside of. Counts the nodes around it.
    fn find_branch(&self, name_index: usize, inner_field_number: FieldNumber) -> Option<usize> {
        let mut inner_field_number = inner_field_number;
        for (node_index, outer_node) in self.open_nodes.iter().enumerate().rev() {
            // stop at the code that declares the name
            if outer_node.local_count <= name_index {
                return None;
            }

            // code such as the body of a loop may not run
            if is_branch_kind(outer_node.kind) {
                return Some(node_index);
            }

            // the condition of an `if` always runs
            if outer_node.kind == CSharpKind::Branch && inner_field_number != CSHARP_FIELDS.condition {
                return Some(node_index + 1);
            }
            inner_field_number = outer_node.field;
        }
        None
    }

    /// Gives the names of a branch their earlier values back, because the branch may not have run. A name whose new
    /// value can change keeps the new value. In a Security read a name can have either value.
    pub(super) fn leave_branch(&mut self) {
        let branch_depth = self.open_nodes.len();
        while let Some((name_index, earlier_value)) = self.local_names.take_earlier_value(branch_depth) {
            let current_value = self.local_names.read_name(name_index).value;

            // keep the value that can change, and both of them for a Security read
            if self.is_security() {
                let either_value = self.choose_between(earlier_value, current_value);
                self.local_names.set_value(name_index, either_value);
            } else if self.is_fixed(current_value) {
                self.local_names.set_value(name_index, earlier_value);
            }
        }
    }

    /// Says whether a value is a constant or a list with as many items as the code writes.
    fn is_fixed(&self, checked_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let list_value = match file_facts.expression(checked_value) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => checked_value,
        };
        self.fact_builder.is_constant(checked_value) || file_facts.expression(list_value) == Expression::FixedSizeList
    }
}

/// Says whether the code of a node may not run, or may run later than its place says.
fn is_branch_kind(node_kind: CSharpKind) -> bool {
    matches!(
        node_kind,
        CSharpKind::CaseScope
            | CSharpKind::Foreach
            | CSharpKind::For
            | CSharpKind::While
            | CSharpKind::Lambda
            | CSharpKind::LocalFunction
    )
}
