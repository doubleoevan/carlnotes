//! Reads the values that a C# file creates: objects, lists and arrays, and values of another written type.

use tree_sitter::Node;

use super::{CSharpReader, ChildReading, InnerMember, OpenNode};
use crate::csharp_syntax::name_roles::{CREATING_CAST, STORED_TYPE};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind};
use crate::read_request::InspectionKind;
use crate::typed_languages::fact_builder::NewOperation;
use crate::typed_languages::facts::{
    Expression, FactId, NO_FACT, OperationKind, UNKNOWN_EXPRESSION, to_operation_index,
};

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Reads the creation of an object and the members that the code sets between its braces.
    pub(super) fn read_creation(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let written_type = if open_node.kind == CSharpKind::Creation {
            self.read_declared_type(open_node)
        } else {
            self.find_expected_type()
        };

        // write down the creation under the name of its type
        let type_child = self.find_child(open_node, CSHARP_FIELDS.written_type);
        let argument_values = self.list_argument_values(open_node);
        let has_arguments = !argument_values.is_empty();
        let created_value = self.fact_builder.add_operation(NewOperation {
            name_node: type_child.map_or(open_node.node, |type_child| type_child.node),
            kind: OperationKind::Construct,
            name: self.to_type_name(written_type),
            receiver: UNKNOWN_EXPRESSION,
            arguments: argument_values,
        });

        // a list that starts with its items holds as many as the code writes. only a Security read adds what the
        // constructor gets
        let first_value = match self.find_first_list_item(open_node) {
            Some(first_item) if self.is_security() && has_arguments => {
                let right_value = self.join_items(first_item);
                self.fact_builder.add_expression(Expression::Joined {
                    left_value: created_value,
                    right_value,
                })
            }
            Some(first_item) if self.is_security() => self.join_items(first_item),
            Some(first_item) => self.add_fixed_size_list(first_item),
            None => created_value,
        };
        let object_value = self.fact_builder.declared_value(written_type, first_value);

        self.write_set_members(open_node, object_value);
        self.write_inner_members(object_value);
        object_value
    }

    /// Reads a changed copy of a record, as `order with { State = state }`. It counts as the record itself, because the
    /// order of the code does not count.
    pub(super) fn read_copy(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let copied_value = self.read_child_value(open_node.first_child);
        self.write_set_members(open_node, copied_value);
        copied_value
    }

    /// Reads the name and the new value of one member of such a copy.
    pub(super) fn read_copied_member(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'tree> {
        let mut read_node = ChildReading::new(open_node.node, CSharpKind::Assignment, open_node.field);
        if let Some(name_child) = self.child_readings.get(open_node.first_child).copied() {
            read_node.node = name_child.node;
            read_node.name = self.fact_builder.intern(self.node_text(name_child.node));
            read_node.value = self.last_value(open_node);
        }

        // a member with no name says nothing
        read_node
    }

    /// Reads a member that the code sets between the braces of a new object. Braces of its own hold the items of a list
    /// or the members of an inner object, which wait for the outer one.
    pub(super) fn read_set_member(
        &mut self,
        open_node: &OpenNode<'tree>,
        name_node: Node<'tree>,
    ) -> ChildReading<'tree> {
        let mut set_member = ChildReading::new(name_node, CSharpKind::Assignment, open_node.field);
        let member_name = self.fact_builder.intern(self.node_text(name_node));

        // a value with no braces is the new value of the member
        if !self.has_child_of_kind(open_node, CSharpKind::InitializerStart) {
            set_member.name = member_name;
            set_member.value = self.last_value(open_node);
            return set_member;
        }
        self.keep_inner_members(open_node, member_name);

        // a Security read follows the items of a list
        let first_item = self.find_first_list_item(open_node).filter(|_| self.is_security());
        if let Some(first_item) = first_item {
            set_member.value = self.join_items(first_item);
        }

        // a Tech Stack read asks for the outer member of an inner object too
        if first_item.is_some() || self.reader_input.inspection_kind == InspectionKind::Upgrades {
            set_member.name = member_name;
        }
        set_member
    }

    /// Writes down the members of an object that the code sets between braces and that a check reads.
    fn write_set_members(&mut self, open_node: &OpenNode<'tree>, object_value: FactId) {
        for child_index in open_node.first_child..self.child_readings.len() {
            let member_child = self.child_readings[child_index];
            if member_child.kind == CSharpKind::Assignment && member_child.name != NO_FACT {
                self.write_member_value(member_child, object_value, member_child.value);
            }
        }
    }

    /// Keeps the members between inner braces until the walk leaves the new object around them.
    pub(super) fn keep_inner_members(&mut self, open_node: &OpenNode<'tree>, outer_name: FactId) {
        let creation_index = self.open_nodes.len() - 1;
        let member_children = self.child_readings[open_node.first_child..].iter();
        let inner_members = member_children
            .filter(|child_reading| child_reading.kind == CSharpKind::Assignment)
            .map(|member_child| InnerMember {
                creation_index,
                outer_name,
                member_child: *member_child,
            });
        self.inner_members.extend(inner_members);
    }

    /// Writes down the members between the inner braces of the new object that the walk leaves.
    fn write_inner_members(&mut self, object_value: FactId) {
        // the members of an outer object stand before those of an inner one
        let creation_index = self.open_nodes.len();
        let first_index = self
            .inner_members
            .partition_point(|inner_member| inner_member.creation_index < creation_index);
        for inner_member in self.inner_members.split_off(first_index) {
            if inner_member.creation_index == creation_index {
                let receiver_value = self.fact_builder.add_expression(Expression::Member {
                    receiver_id: object_value,
                    member_name: inner_member.outer_name,
                });
                let member_child = inner_member.member_child;
                self.write_member_value(member_child, receiver_value, member_child.value);
            }
        }
    }

    /// Returns the type that the code around `new()` expects: the written type of a variable, a member or a return.
    fn find_expected_type(&mut self) -> FactId {
        let mut is_returned = false;
        let mut expected_type_node = None;
        for outer_node in self.open_nodes.iter().rev() {
            match outer_node.kind {
                CSharpKind::Assignment
                | CSharpKind::VariableDeclaration
                | CSharpKind::Property
                | CSharpKind::Indexer
                | CSharpKind::Method
                | CSharpKind::LocalFunction => {
                    expected_type_node = Some(*outer_node);
                    break;
                }

                // go on to the declaration around a value that is passed on as it is
                CSharpKind::VariableDeclarator
                | CSharpKind::ArrowBody
                | CSharpKind::Wrapper
                | CSharpKind::Binary
                | CSharpKind::Choice
                | CSharpKind::ChoiceArm => {}

                // go on from a `return` to its function. a lambda names no type
                CSharpKind::Return => is_returned = true,
                _ if is_returned && outer_node.kind != CSharpKind::Lambda => {}
                _ => break,
            }
        }
        let Some(expected_type_node) = expected_type_node else {
            return NO_FACT;
        };
        if expected_type_node.kind == CSharpKind::Assignment {
            return self.find_assigned_type(&expected_type_node);
        }

        // an `async` function writes the task around the type that its code returns
        let written_type = self.read_return_type(&expected_type_node);
        if !self.has_modifier(&expected_type_node, "async") {
            return written_type;
        }

        // take the type inside the task
        let written_types = &self.fact_builder.file_facts.written_types;
        written_types
            .get(written_type as usize)
            .and_then(|task_type| task_type.arguments.first().copied())
            .unwrap_or(NO_FACT)
    }

    /// Returns the type of the name that an assignment changes. Only a local name and a member that the file declares
    /// before the assignment have a type here.
    fn find_assigned_type(&mut self, assignment_node: &OpenNode<'tree>) -> FactId {
        let Some(changed_child) = self.child_readings.get(assignment_node.first_child).copied() else {
            return NO_FACT;
        };

        // take the type of a local name at once
        let member_name = match changed_child.kind {
            CSharpKind::Name => {
                let name_text = self.node_text(changed_child.node);
                if let Some(old_value) = self.local_names.find_value(name_text) {
                    return self.fact_builder.written_type_of(old_value);
                }
                self.fact_builder.intern(name_text)
            }
            CSharpKind::MemberAccess if changed_child.value == self.fact_builder.own_expression() => changed_child.name,
            _ => return NO_FACT,
        };

        // find the member of the type around the code
        let own_type = self.fact_builder.current_type;
        let mut own_fields = self.fact_builder.file_facts.fields.iter();
        own_fields
            .find(|field_fact| field_fact.name == member_name && field_fact.owner == own_type)
            .map_or(NO_FACT, |field_fact| field_fact.written_type)
    }

    /// Returns the name of a written type, or none for no type.
    fn to_type_name(&self, written_type: FactId) -> FactId {
        let written_types = &self.fact_builder.file_facts.written_types;
        written_types
            .get(written_type as usize)
            .map_or(NO_FACT, |written_type| written_type.name)
    }

    /// Reads the creation of an array or of a list between brackets.
    pub(super) fn read_created_list(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let written_type = self.read_declared_type(open_node);
        let list_value = self.read_list_items(open_node.first_child);
        self.fact_builder.declared_value(written_type, list_value)
    }

    /// Returns the value of a list from its items. A list that only copies another one has the value of that one. An
    /// empty list says nothing, because the code after it can fill it.
    pub(super) fn read_list_items(&mut self, first_index: usize) -> FactId {
        if self.is_security() {
            return self.join_items(first_index);
        }

        // count the items after the last opening brace
        let mut item_count = 0;
        let mut first_item = first_index;
        let mut copied_value = None;
        for (child_index, child_reading) in self.child_readings.iter().enumerate().skip(first_index) {
            match child_reading.kind {
                CSharpKind::Spread if copied_value.is_none() => copied_value = Some(child_reading.value),
                CSharpKind::InitializerStart => {
                    item_count = 0;
                    first_item = child_index + 1;
                }
                _ if child_reading.field == CSHARP_FIELDS.written_type => {}
                _ => item_count += 1,
            }
        }

        // name no size for a list that joins another list with more items
        match (copied_value, item_count) {
            (Some(copied_value), 0) => copied_value,
            (Some(_), _) | (None, 0) => UNKNOWN_EXPRESSION,
            (None, _) => self.add_fixed_size_list(first_item),
        }
    }

    /// Adds a list that holds as many items as the code writes, and keeps the values of the local names among them.
    fn add_fixed_size_list(&mut self, first_item: usize) -> FactId {
        let list_value = self.fact_builder.add_expression(Expression::FixedSizeList);
        let item_values: Vec<FactId> = self.child_readings[first_item..]
            .iter()
            .filter(|child_reading| child_reading.kind == CSharpKind::Name)
            .filter_map(|child_reading| self.local_names.find_value(self.node_text(child_reading.node)))
            .collect();

        // keep the values for a call that waits for each task of the list
        if !item_values.is_empty() {
            self.list_items.insert(list_value, item_values);
        }
        list_value
    }

    /// Lists the values that a value stands for: the items of a list that the code writes, or the value itself.
    pub(super) fn list_written_items<'value>(&'value self, list_value: &'value FactId) -> &'value [FactId] {
        let written_value = match self.fact_builder.file_facts.expression(*list_value) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => *list_value,
        };
        self.list_items
            .get(&written_value)
            .map_or(std::slice::from_ref(list_value), Vec::as_slice)
    }

    /// Says whether a value is a new object of a listed type, such as `HttpClient`. A check asks whether a member keeps
    /// the object.
    pub(super) fn is_kept_object(&self, object_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let created_value = match file_facts.expression(object_value) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => object_value,
        };
        let creation_operation =
            to_operation_index(created_value).and_then(|operation_index| file_facts.operations.get(operation_index));
        creation_operation.is_some_and(|operation_fact| {
            operation_fact.kind == OperationKind::Construct
                && self.reader_input.name_roles.has_mark(operation_fact.name, STORED_TYPE)
        })
    }

    /// Reads a value that the code turns into a value of a written type.
    pub(super) fn read_cast(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        // `value as Order` writes the type on the right. `(Order)value` writes it first
        let is_type_on_right = self.find_child(open_node, CSHARP_FIELDS.right).is_some();
        let type_child = if is_type_on_right {
            self.find_child(open_node, CSHARP_FIELDS.right)
        } else {
            self.find_child(open_node, CSHARP_FIELDS.written_type)
        };

        // read the type and the value of the cast
        let written_type = type_child.map_or(NO_FACT, |type_child| self.read_type_child(type_child));
        let cast_value = if is_type_on_right {
            self.read_child_value(open_node.first_child)
        } else {
            self.last_value(open_node)
        };

        // a cast to a listed type creates its value, as `(MarkupString)html` does
        let type_name = self.to_type_name(written_type);
        if self.reader_input.name_roles.has_mark(type_name, CREATING_CAST) {
            self.fact_builder.add_operation(NewOperation {
                name_node: type_child.map_or(open_node.node, |type_child| type_child.node),
                kind: OperationKind::Construct,
                name: type_name,
                receiver: UNKNOWN_EXPRESSION,
                arguments: vec![cast_value],
            });
        }
        self.read_declared_value(written_type, cast_value)
    }

    /// Finds the first item between the braces of a list. The braces of an object hold no items.
    fn find_first_list_item(&self, open_node: &OpenNode<'tree>) -> Option<usize> {
        let mut created_children = self.child_readings[open_node.first_child..].iter();
        let brace_index =
            created_children.position(|child_reading| child_reading.kind == CSharpKind::InitializerStart)?;

        // the items follow the opening brace
        let first_item = open_node.first_child + brace_index + 1;
        let has_items =
            first_item < self.child_readings.len() && !self.has_child_of_kind(open_node, CSharpKind::Assignment);
        has_items.then_some(first_item)
    }

    /// Says whether the walk is at the first child of the node around it.
    pub(super) fn is_first_child(&self) -> bool {
        let outer_node = self.open_nodes.last();
        outer_node.is_some_and(|outer_node| outer_node.first_child == self.child_readings.len())
    }

    /// Says whether a node has a child of a kind.
    pub(super) fn has_child_of_kind(&self, open_node: &OpenNode<'tree>, wanted_kind: CSharpKind) -> bool {
        self.child_readings[open_node.first_child..]
            .iter()
            .any(|child_reading| child_reading.kind == wanted_kind)
    }
}
