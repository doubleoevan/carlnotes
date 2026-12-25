//! Follows the loops, the lambdas and the queries of a C# file. The code inside one can run once for each row of a
//! list.

use tree_sitter::Node;

use super::{CSharpReader, OpenNode};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, FieldNumber, to_csharp_kind, to_field};
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{
    ContextFact, ContextKind, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION, to_fact_id,
};

/// Names the call that a query stands for. The compiler turns `from order in orders` into `orders.Select(…)`.
const QUERY_CALL_NAME: &str = "Select";

/// Names the call that runs a lambda of a variable. A lambda that a loop gives a variable runs in the loop.
const VARIABLE_CALL_NAME: &str = "Invoke";

/// Names the call that a query stands for if it selects the rows of its first list as they are.
const QUERY_FILTER_NAME: &str = "Where";

/// Holds the step of a loop that takes one row after another.
const SINGLE_STEP: &str = "1";

/// Names the operators that compare two values in the condition of a loop.
const COMPARISON_OPERATORS: [&str; 5] = ["<", "<=", ">", ">=", "!="];

/// Limits the nodes between a part of a loop's condition and the loop.
const MAXIMUM_CONDITION_DEPTH: usize = 16;

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Opens what starts with a part of a statement or a query. A `foreach` reads its list once, before the loop. A
    /// `for` runs its first part once. The keys of a join can name its row.
    pub(super) fn enter_part(&mut self, field_number: FieldNumber) {
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };

        // open a loop at the first part that runs in each round
        match outer_node.kind {
            CSharpKind::Foreach if field_number == CSHARP_FIELDS.body => {
                self.open_loop();
                self.bind_loop_variable(&outer_node);
            }

            // the first part of a `for` runs once
            CSharpKind::For
                if field_number != CSHARP_FIELDS.initializer
                    && self.fact_builder.current_context == outer_node.next_context =>
            {
                self.open_loop();
            }

            // name the row of a join after its list
            CSharpKind::JoinClause
                if self
                    .last_child(&outer_node)
                    .is_some_and(|last_reading| last_reading.field == 0)
                    && self.local_names.count_names() == outer_node.local_count =>
            {
                self.bind_query_row(&outer_node);
            }

            // any other part opens nothing
            _ => {}
        }
    }

    /// Opens a `for` or a `foreach` loop.
    fn open_loop(&mut self) {
        self.open_context(ContextFact::new(ContextKind::Loop));
    }

    /// Opens a `while` or a `do` loop. The condition runs once for each round, as the body does.
    pub(super) fn open_while_loop(&mut self) {
        self.open_context(ContextFact {
            is_while: true,
            ..ContextFact::new(ContextKind::Loop)
        });
    }

    /// Marks the loop whose condition holds a call or a read that shows a loop with no rows.
    pub(super) fn mark_loop_without_rows(&mut self, part_field_number: FieldNumber) {
        // the loop is the context around its own condition
        if self.find_condition_loop(part_field_number).is_some() {
            self.change_context(|context_fact| context_fact.has_no_rows = true);
        }
    }

    /// Returns the kind of the loop whose condition holds a part. A lambda inside the condition is about something
    /// else.
    fn find_condition_loop(&self, part_field_number: FieldNumber) -> Option<CSharpKind> {
        let mut inner_field_number = part_field_number;
        for outer_node in self.open_nodes.iter().rev().take(MAXIMUM_CONDITION_DEPTH) {
            match outer_node.kind {
                CSharpKind::For | CSharpKind::While => {
                    return (inner_field_number == CSHARP_FIELDS.condition).then_some(outer_node.kind);
                }
                CSharpKind::Lambda => return None,
                _ => inner_field_number = outer_node.field,
            }
        }
        None
    }

    /// Leaves a `for`, a `while` or a `do` loop and marks one that does not take rows one by one. Such a loop never
    /// ends on its own, as `while (true)` does, tries the same work again or takes many rows in each round.
    pub(super) fn leave_counting_loop(&mut self, loop_node: &OpenNode<'tree>) {
        let has_no_rows = match self.find_child(loop_node, CSHARP_FIELDS.condition) {
            None => true,
            Some(condition_child) => {
                condition_child.kind == CSharpKind::Literal
                    || self
                        .reader_input
                        .name_roles
                        .is_attempt_count(self.node_text(condition_child.node))
            }
        };

        // a loop that takes many rows in each round runs no query for each row
        if has_no_rows || self.has_batch_step(loop_node) {
            self.change_context(|context_fact| context_fact.has_no_rows = true);
        }
    }

    /// Says whether a `for` loop goes on by several rows after each round, as with `offset += BatchSize`.
    fn has_batch_step(&self, loop_node: &OpenNode<'tree>) -> bool {
        let update_child = self.find_child(loop_node, CSHARP_FIELDS.update);
        update_child.is_some_and(|update_child| {
            let operator_node = update_child.node.child(1);
            let is_plus_assign =
                operator_node.is_some_and(|operator_node| to_csharp_kind(operator_node) == CSharpKind::PlusAssign);

            // `offset += 1` goes to the next row
            is_plus_assign
                && to_field(update_child.node, CSHARP_FIELDS.right)
                    .is_some_and(|step_node| self.node_text(step_node) != SINGLE_STEP)
        })
    }

    /// Changes the loop or the lambda around the walk.
    pub(super) fn change_context(&mut self, change_fact: impl FnOnce(&mut ContextFact)) {
        let context_index = self.fact_builder.current_context as usize;
        if let Some(context_fact) = self.fact_builder.file_facts.contexts.get_mut(context_index) {
            change_fact(context_fact);
        }
    }

    /// Opens a loop or a lambda inside the one around it.
    fn open_context(&mut self, context_fact: ContextFact) -> FactId {
        let file_contexts = &mut self.fact_builder.file_facts.contexts;
        let context_id = to_fact_id(file_contexts.len());
        file_contexts.push(ContextFact {
            parent: self.fact_builder.current_context,
            ..context_fact
        });
        self.fact_builder.current_context = context_id;
        context_id
    }

    /// Gives the variable of a `foreach` loop one row of the list.
    fn bind_loop_variable(&mut self, loop_node: &OpenNode<'tree>) {
        let name_child = self.find_child(loop_node, CSHARP_FIELDS.left);
        let (Some(name_child), Some(list_index)) = (name_child, self.find_child_index(loop_node, CSHARP_FIELDS.right))
        else {
            return;
        };

        // the names of a row that is taken apart have values of their own
        let list_value = self.read_child_value(list_index);
        if name_child.kind == CSharpKind::Name {
            let written_type = self.read_declared_type(loop_node);
            let row_value = self.fact_builder.element_of(list_value);
            let row_value = self.read_declared_value(written_type, row_value);
            self.local_names.bind_name(self.node_text(name_child.node), row_value);
            self.name_value(self.node_text(name_child.node), row_value);
        }

        // keep the list, because a loop over a list of a fixed size ends after as many rounds as the code writes
        self.change_context(|context_fact| context_fact.receiver = list_value);
    }

    /// Keeps the value that a `for` loop counts to, because a loop that counts to a constant ends soon. A loop that
    /// counts down to a constant, or that ends at `null`, starts at the value to keep.
    pub(super) fn read_loop_condition(&mut self, open_node: &OpenNode<'tree>) {
        let operator_text = open_node.node.child(1).map_or("", |operator_node| operator_node.kind());
        if !COMPARISON_OPERATORS.contains(&operator_text)
            || self.find_condition_loop(open_node.field) != Some(CSharpKind::For)
        {
            return;
        }

        // take the value that the loop counts to or starts at
        let last_value = self.last_value(open_node);
        let limit_value = if operator_text.starts_with('<') || !self.fact_builder.is_constant(last_value) {
            last_value
        } else {
            self.read_child_value(open_node.first_child)
        };

        // one of several conditions is enough to end the loop
        let is_fixed = self.fact_builder.is_constant(limit_value);
        self.change_context(|context_fact| {
            if !context_fact.has_literal_source {
                context_fact.has_literal_source = is_fixed;
                context_fact.receiver = limit_value;
            }
        });
    }

    /// Enters a lambda. The call that takes the lambda decides how often its code runs.
    pub(super) fn enter_lambda(&mut self) {
        let mut context_fact = ContextFact::new(ContextKind::Lambda);
        let mut outer_nodes = self.open_nodes.iter().rev();
        let outer_node = outer_nodes.next();
        if outer_node.is_some_and(|outer_node| outer_node.kind == CSharpKind::VariableDeclarator) {
            context_fact.name = self.fact_builder.intern(VARIABLE_CALL_NAME);
        }

        // find the call that gets the lambda as an argument
        let argument_node = outer_node.filter(|outer_node| outer_node.kind == CSharpKind::Argument);
        let call_node = argument_node
            .and_then(|_| outer_nodes.next())
            .filter(|outer_node| outer_node.kind == CSharpKind::Invocation)
            .copied();

        // name the called method and the value that it is called on
        if let Some(call_node) = call_node {
            let called_child = self.child_readings[call_node.first_child];
            let called_name = match called_child.kind {
                CSharpKind::Name | CSharpKind::GenericName => self.read_generic_name(called_child.node).0,
                _ => "",
            };
            (context_fact.name, context_fact.receiver) = if called_name.is_empty() {
                (called_child.name, called_child.value)
            } else {
                (self.fact_builder.intern(called_name), UNKNOWN_EXPRESSION)
            };

            // a call on a type, such as `Parallel.ForEach(orders, …)`, gets its list before the lambda
            let first_argument = self.child_readings.get(call_node.first_child + 1).copied();
            if let Some(first_argument) =
                first_argument.filter(|argument_child| argument_child.kind == CSharpKind::Argument)
                && self.is_called_on_type(called_child.node)
            {
                context_fact.receiver = first_argument.value;
            }
        }

        // open the code of the lambda
        self.open_context(context_fact);
    }

    /// Says whether a member is called on a type: on a capitalized name that the file declares no value for.
    pub(super) fn is_called_on_type(&mut self, called_node: Node<'tree>) -> bool {
        let receiver_node = to_field(called_node, CSHARP_FIELDS.expression);
        let Some(receiver_node) = receiver_node.filter(|name_node| to_csharp_kind(*name_node) == CSharpKind::Name)
        else {
            return false;
        };

        // a name in small letters and a local name hold a value
        let name_text = self.node_text(receiver_node);
        if !starts_with_uppercase(name_text) || self.local_names.find_value(name_text).is_some() {
            return false;
        }

        // a property of the file can have a capitalized name too
        let type_name_id = self.fact_builder.intern(name_text);
        let mut own_fields = self.fact_builder.file_facts.fields.iter();
        !own_fields.any(|field_fact| field_fact.name == type_name_id)
    }

    /// Returns the value of a lambda's first parameter: one row of the list that the lambda's call is on.
    pub(super) fn find_lambda_row(&mut self) -> FactId {
        let context_index = self.fact_builder.current_context as usize;
        let context_fact = self.fact_builder.file_facts.contexts.get(context_index);
        let list_value = context_fact.map_or(UNKNOWN_EXPRESSION, |context_fact| context_fact.receiver);
        self.fact_builder.element_of(list_value)
    }

    /// Leaves a lambda and marks one that is `async`. Returns what its code returns for a Security read.
    pub(super) fn leave_lambda(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let is_async = self.has_modifier(open_node, "async");
        self.read_declared_type(open_node);
        self.change_context(|context_fact| context_fact.is_async = is_async);

        // only a Security check asks what the lambda returns
        if self.is_security() {
            self.read_lambda_value(open_node)
        } else {
            UNKNOWN_EXPRESSION
        }
    }

    /// Names one row of the list that a part of a query reads. Returns the list's value.
    fn bind_query_row(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        // the list comes right after the type and the name
        let list_value = match self.find_child_index(open_node, 0) {
            Some(list_index) => self.read_child_value(list_index),
            None => UNKNOWN_EXPRESSION,
        };

        // give the name one row of the list
        let written_type = self.read_declared_type(open_node);
        if let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) {
            let row_value = self.fact_builder.element_of(list_value);
            let row_value = self.read_declared_value(written_type, row_value);

            // the rest of the query can read the name
            self.local_names.bind_name(self.node_text(name_child.node), row_value);
            self.name_value(self.node_text(name_child.node), row_value);
        }
        list_value
    }

    /// Reads the rows that a query takes from a list. The rest of the query runs once for each row of the first list.
    pub(super) fn read_query_rows(&mut self, open_node: &mut OpenNode<'tree>) {
        let list_value = self.bind_query_row(open_node);
        let is_first_list = self.open_nodes.last().is_some_and(|query_node| {
            query_node.kind == CSharpKind::Query && query_node.first_child == open_node.first_child
        });
        if is_first_list {
            let context_fact = ContextFact {
                name: self.fact_builder.intern(QUERY_CALL_NAME),
                receiver: list_value,
                ..ContextFact::new(ContextKind::Lambda)
            };
            open_node.next_context = self.open_context(context_fact);
        }
    }

    /// Reads a value that a query names with `let`.
    pub(super) fn read_query_value(&mut self, open_node: &OpenNode<'tree>) {
        if let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) {
            let query_value = self.last_value(open_node);
            self.local_names.bind_name(self.node_text(name_child.node), query_value);
            self.name_value(self.node_text(name_child.node), query_value);
        }
    }

    /// Returns the value of a query: what its call yields on the first list.
    pub(super) fn read_query(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let selected_value = self.last_value(open_node);
        let context_index = self.fact_builder.current_context as usize;
        let has_own_context = self.fact_builder.current_context != open_node.next_context;

        // find the list that the query reads first
        let context_fact = self
            .fact_builder
            .file_facts
            .contexts
            .get(context_index)
            .filter(|_| has_own_context);

        // a query with no list has no value
        let Some((receiver_id, member_name)) =
            context_fact.map(|context_fact| (context_fact.receiver, context_fact.name))
        else {
            return UNKNOWN_EXPRESSION;
        };

        // a row can have a written type of its own
        let file_facts = &self.fact_builder.file_facts;
        let selected_row = match file_facts.expression(selected_value) {
            Expression::Typed { origin_id, .. } => file_facts.expression(origin_id),
            selected_row => selected_row,
        };
        let member_name = if selected_row == Expression::Element(receiver_id) {
            self.fact_builder.intern(QUERY_FILTER_NAME)
        } else if self.is_security() {
            // a Security check asks what each selected value holds
            return self.list_of_one_value(selected_value);
        } else {
            member_name
        };
        self.fact_builder.add_expression(Expression::Result {
            receiver_id,
            member_name,
        })
    }

    /// Says whether the walk is in code that can run once for each row of a list.
    pub(super) fn is_inside_context(&self) -> bool {
        self.fact_builder.current_context != NO_FACT
    }
}
