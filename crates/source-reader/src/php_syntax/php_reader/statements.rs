//! Reads the statements of a PHP file that repeat code, change a value or return one.

use std::num::NonZeroU16;

use super::{ChildReading, OpenNode, PhpReader};
use crate::php_syntax::doc_comments::read_doc_tags;
use crate::php_syntax::facts::{ContextKind, DeclaredType, FactId, NO_FACT, PhpExpression, UNKNOWN_EXPRESSION};
use crate::php_syntax::leading_comments::LeadingComments;
use crate::php_syntax::node_kinds::{PHP_FIELDS, PhpKind, to_field, to_php_kind};
use crate::php_syntax::written_names::is_method_name;
use crate::syntax_tree::MAXIMUM_LINKS;

/// Names WordPress's database object. A `global` statement or the file's own code reaches it.
const WORDPRESS_DATABASE: &str = "wpdb";

/// Names the global variables that hold the database object of WordPress and of Moodle, each with the object's class.
const SHARED_DATABASES: [(&str, &str); 2] = [(WORDPRESS_DATABASE, WORDPRESS_DATABASE), ("DB", "moodle_database")];

/// Limits the returned values that a function keeps. The last one replaces the one before it past the limit.
pub const MAXIMUM_RETURNED_VALUES: usize = 4;

/// Lists the methods that change the query or the rows that they are called on. A statement can call one and leave the
/// result.
const CHANGING_METHODS: [&str; 27] = [
    "with",
    "without",
    "load",
    "loadMissing",
    "loadMorph",
    "limit",
    "take",
    "forPage",
    "where",
    "whereIn",
    "orWhere",
    "orderBy",
    "latest",
    "oldest",
    "join",
    "leftJoin",
    "innerJoin",
    "select",
    "addSelect",
    "andWhere",
    "setMaxResults",
    "setFirstResult",
    "setParameter",
    "concurrency",
    "fetchJoin",
    "whereKey",
    "withRelationshipAutoloading",
];

/// Ends the name of an attribute that counts the rows of a relation or says whether there are any.
const COUNT_ENDINGS: [&str; 2] = ["_count", "_exists"];

/// Lists the marks in the name of an attribute that holds the sum, the average, the lowest or the highest value of a
/// relation's column, such as `items_sum_price`.
const AGGREGATE_MARKS: [&str; 4] = ["_sum_", "_avg_", "_min_", "_max_"];

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Opens the loop, the branch or the counting condition whose code starts at a node.
    pub(super) fn enter_code_part(&mut self, open_node: &mut OpenNode<'tree>) {
        let Some(outer_node) = self.open_nodes.last().copied() else {
            return;
        };
        let earlier_child_count = open_node.first_child_index - outer_node.first_child_index;
        match (outer_node.kind, earlier_child_count) {
            (PhpKind::Foreach, 2) => self.enter_loop_code(&outer_node),
            (PhpKind::If, 1) => {
                // open a batch for an `if` that counts, such as `$count % 100 === 0`. its code runs once for many rows.
                // ponytail: any `%` marks a batch, one that skips a single row too. compare the numbers if a real
                // repository hides a query behind one
                self.scoped_variables.open_block();
                let condition_child = self.child_readings[outer_node.first_child_index];
                if self.node_text(condition_child.node).contains('%') {
                    self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
                }
            }
            (PhpKind::Catch, 2) => self.bind_caught_error(&outer_node),
            (PhpKind::While, _) => {
                // open the loop at its code. its condition reads no list, because `while (Order::where(...)->exists())`
                // looks for a free name
                if is_in_field(&outer_node, PHP_FIELDS.body, open_node) {
                    self.fact_builder
                        .open_context(ContextKind::ConditionLoop, UNKNOWN_EXPRESSION);
                }
            }

            // look at the second operand, which comes at index 1
            (PhpKind::Binary, 1) => {
                // open a batch after `$order->items_count ?? `, which runs only for a row that came without the count
                let first_child = self.child_readings[outer_node.first_child_index];
                let is_count_read =
                    first_child.kind == PhpKind::MemberRead && is_count_property(self.node_text(first_child.node));
                let operator_node = to_field(outer_node.node, PHP_FIELDS.operator);
                if is_count_read && operator_node.is_some_and(|operator_node| self.node_text(operator_node) == "??") {
                    self.fact_builder.open_context(ContextKind::Batch, UNKNOWN_EXPRESSION);
                }
            }

            // open the loop of a `for`, whose condition and code run each time
            (PhpKind::For, _) => {
                // leave out the first part, which runs once. the loop goes on until the walk leaves the statement
                let is_first_part = is_in_field(&outer_node, PHP_FIELDS.initialize, open_node);
                let is_outside_loop = self.fact_builder.current_context == outer_node.outer_context;

                // open the loop once
                if !is_first_part && is_outside_loop {
                    self.fact_builder
                        .open_context(ContextKind::ConditionLoop, UNKNOWN_EXPRESSION);
                    open_node.outer_context = self.fact_builder.current_context;
                }
            }

            // open nothing for any other node
            _ => {}
        }
    }

    /// Opens the code of a `foreach` and gives its variables their values.
    fn enter_loop_code(&mut self, loop_node: &OpenNode<'tree>) {
        let list_child = self.child_readings[loop_node.first_child_index];
        let target_child = self.child_readings[loop_node.first_child_index + 1];
        let list_value = self.child_value(&list_child);
        self.fact_builder.open_context(ContextKind::ItemLoop, list_value);
        let item_value = self.add_value_part(PhpExpression::ItemOf(list_value), list_value);

        // give a pair its key first and then its item
        if target_child.kind == PhpKind::KeyAndValue {
            let key_value = self.add_value_part(PhpExpression::KeyOf(list_value), list_value);
            for (child_index, loop_value) in [(0, key_value), (1, item_value)] {
                if let Some(child_node) = target_child.node.named_child(child_index) {
                    self.assign_value(child_node, loop_value);
                }
            }
        // give any other target the item itself
        } else {
            self.assign_value(target_child.node, item_value);
        }
    }

    /// Leaves a `foreach`. A loop by reference, such as `foreach ($conditions as &$condition)`, gives the list what its
    /// code leaves in the variable of the item.
    pub(super) fn leave_loop(&mut self, loop_node: &OpenNode<'tree>, child_readings: &[ChildReading<'tree>]) {
        let [list_child, target_child, ..] = child_readings else {
            return;
        };
        let item_node = match target_child.kind {
            PhpKind::KeyAndValue => target_child.node.named_child(1),
            _ => Some(target_child.node),
        };

        // only a reference stands around its variable
        let reference_node = item_node.filter(|syntax_node| to_php_kind(*syntax_node) == PhpKind::Wrapper);
        let Some(variable_node) = reference_node.and_then(|syntax_node| syntax_node.named_child(0)) else {
            return;
        };

        // leave the loop first, because its code changes the items of the list and adds none
        self.fact_builder.current_context = loop_node.outer_context;
        if let Some(last_value) = self
            .scoped_variables
            .find_variable(self.to_variable_name(variable_node))
        {
            self.add_list_item(list_child.node, None, last_value);
        }
    }

    /// Gives the variable of a `catch` the type of the error.
    fn bind_caught_error(&mut self, catch_node: &OpenNode<'tree>) {
        let type_child = self.child_readings[catch_node.first_child_index];
        let variable_child = self.child_readings[catch_node.first_child_index + 1];
        if variable_child.kind != PhpKind::Variable {
            return;
        }

        // bind the error to its type. a `catch` of several types holds an error with no single type
        let declared_type = self.read_declared_type(self.node_text(type_child.node), true);
        let error_value = self.join_declared_type(declared_type, UNKNOWN_EXPRESSION);
        self.scoped_variables
            .set_variable(self.to_variable_name(variable_child.node), error_value);
    }

    /// Keeps the type that a comment above a statement gives a variable, as in `/** @var Order $order */`.
    pub(super) fn read_variable_comment(&mut self, leading_comments: &LeadingComments) {
        let comment_text = leading_comments.to_doc_comment(self.source_text);
        if !comment_text.contains("@var") {
            return;
        }

        // keep the type of a variable that the comment names
        let doc_tags = read_doc_tags(comment_text);
        if let (Some(variable_name), Some(type_text)) = (doc_tags.variable_name, doc_tags.variable_type) {
            let doc_comment_type = self.read_declared_type(type_text, false);
            self.scoped_variables
                .set_doc_comment_type(variable_name, doc_comment_type);

            // bind a variable that no code has set yet, as in a file that another one includes
            if self.scoped_variables.find_variable(variable_name).is_none() {
                let variable_value = self.join_declared_type(doc_comment_type, UNKNOWN_EXPRESSION);
                self.scoped_variables.set_variable(variable_name, variable_value);
            }
        }
    }

    /// Reads a statement that calls a method and leaves its result, such as `$query->with('customer');`. The variable
    /// holds what the call changed.
    pub(super) fn read_statement(&mut self, child_readings: &[ChildReading<'tree>]) {
        let Some(call_child) = child_readings
            .first()
            .filter(|child_reading| child_reading.kind == PhpKind::MemberCall)
        else {
            return;
        };

        // leave out a method that changes nothing
        let method_name = to_field(call_child.node, PHP_FIELDS.name).map_or("", |name_node| self.node_text(name_node));
        if !is_method_name(method_name, &CHANGING_METHODS) {
            return;
        }

        // find the variable that the chain of calls starts with
        let mut object_node = to_field(call_child.node, PHP_FIELDS.object);
        for _ in 0..MAXIMUM_LINKS {
            object_node = match object_node {
                Some(call_node) if to_php_kind(call_node) == PhpKind::MemberCall => {
                    to_field(call_node, PHP_FIELDS.object)
                }
                _ => break,
            };
        }
        let Some(variable_node) = object_node.filter(|syntax_node| to_php_kind(*syntax_node) == PhpKind::Variable)
        else {
            return;
        };

        // keep both values. the link takes the one of the call only if the call changes its object
        let variable_name = self.to_variable_name(variable_node);
        let variable_value = self.scoped_variables.find_variable(variable_name);
        if let Some(variable_value) = variable_value.filter(|_| call_child.value != UNKNOWN_EXPRESSION) {
            let changed_value = self.fact_builder.add_expression(PhpExpression::ChangedVariable {
                earlier_value: variable_value,
                changing_call: call_child.value,
            });
            self.scoped_variables.set_variable(variable_name, changed_value);
        }
    }

    /// Reads a `return` for the function, the closure or the file around it.
    pub(super) fn read_return(&mut self, child_readings: &[ChildReading<'tree>]) {
        let Some(value_child) = child_readings.first() else {
            return;
        };

        // read the settings that a file returns outside every function
        let returned_value = self.child_value(value_child);
        let Some(open_function) = self.open_functions.last().copied() else {
            self.read_configured_aliases(returned_value);
            return;
        };

        // keep only the last value that a closure returns
        let file_facts = &mut self.fact_builder.file_facts;
        if open_function.closure_id != NO_FACT {
            if let Some(closure_context) = file_facts.contexts.get_mut(open_function.closure_id as usize) {
                closure_context.returned_value = returned_value;
            }
            return;
        }

        // keep the first values of a function and the last one
        let returned_values = &mut file_facts.functions[open_function.function_id as usize].returned_values;
        if returned_values.len() == MAXIMUM_RETURNED_VALUES {
            returned_values.pop();
        }
        returned_values.push(returned_value);
    }

    /// Keeps the class aliases of a file that returns its settings, as Laravel's `config/app.php` does.
    fn read_configured_aliases(&mut self, returned_value: FactId) {
        let PhpExpression::Array(item_list) = self.fact_builder.file_facts.expression(returned_value) else {
            return;
        };

        // find the item of the aliases. an array's list has a key before each value
        let (item_pairs, _) = self.fact_builder.file_facts.list_values(item_list).as_chunks::<2>();
        let alias_item = item_pairs.iter().find(|[key_value, _]| {
            let key_expression = self.fact_builder.file_facts.expression(*key_value);
            matches!(key_expression, PhpExpression::Text(key_text) if self.fact_builder.name_text(key_text) == "aliases")
        });

        // keep the array of the aliases
        if let Some([_, alias_list]) = alias_item {
            self.fact_builder.file_facts.configured_aliases = *alias_list;
        }
    }

    /// Reads a `global` or a `static` variable. The code that ran before can have left anything in it. WordPress and
    /// Moodle share their database object as a global variable.
    pub(super) fn read_shared_variables(&mut self, child_readings: &[ChildReading<'tree>]) {
        for variable_child in child_readings
            .iter()
            .filter(|variable_child| variable_child.kind == PhpKind::Variable)
        {
            let variable_name = self.to_variable_name(variable_child.node);

            // go on with the shared value
            let shared_value = self.find_shared_database(variable_name).unwrap_or(UNKNOWN_EXPRESSION);
            self.scoped_variables.set_variable(variable_name, shared_value);
        }
    }

    /// Returns the database object that an application shares as a global variable, or none for any other variable.
    pub(super) fn find_shared_database(&mut self, variable_name: &str) -> Option<FactId> {
        let mut shared_databases = SHARED_DATABASES.iter();
        let (_, class_text) = shared_databases.find(|(shared_name, _)| *shared_name == variable_name)?;
        let class_name = self.fact_builder.intern(*class_text);
        Some(self.fact_builder.share_expression(PhpExpression::Typed(DeclaredType {
            class_name,
            ..DeclaredType::NONE
        })))
    }

    /// Says whether a value is WordPress's database object.
    pub(super) fn is_wordpress_database(&self, object_value: FactId) -> bool {
        let PhpExpression::Typed(declared_type) = self.fact_builder.file_facts.expression(object_value) else {
            return false;
        };
        declared_type.class_name != NO_FACT
            && self.fact_builder.name_text(declared_type.class_name) == WORDPRESS_DATABASE
    }
}

/// Says whether a node stands in a field of another node.
fn is_in_field(outer_node: &OpenNode<'_>, field_number: Option<NonZeroU16>, open_node: &OpenNode<'_>) -> bool {
    let field_node = to_field(outer_node.node, field_number);
    field_node.is_some_and(|field_node| field_node.id() == open_node.node.id())
}

/// Says whether a read property holds what a query counted with its rows, as `$order->items_count` does.
fn is_count_property(read_text: &str) -> bool {
    COUNT_ENDINGS
        .iter()
        .any(|count_ending| read_text.ends_with(count_ending))
        || AGGREGATE_MARKS
            .iter()
            .any(|aggregate_mark| read_text.contains(aggregate_mark))
}
