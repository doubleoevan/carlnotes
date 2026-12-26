//! Finds the results of the calls that the reader knows: joined texts and paths, new objects, and methods that a
//! symbol names.

use super::addresses::ADDRESS_CLASS;
use super::calls::{CalledMethod, KERNEL_FUNCTIONS};
use super::names::TOP_LEVEL_SIGN;
use super::page_texts::HTML_SAFE_METHOD;
use super::paths::PATH_CLASS;
use super::preloaded_rows::PRELOADER_CLASS;
use super::{ChildReading, RubyReader, list_argument_children};
use crate::ruby_syntax::node_kinds::RubyKind;
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION,
};

/// Names the settings of a Rails application, which hold the application's folder too.
const APPLICATION_SETTINGS: &str = "config";

/// Lists the methods that return the same object or a copy of it.
const KEPT_OBJECT_METHODS: [&str; 4] = ["clone", "dup", "freeze", "itself"];

/// Lists the methods that return a text with the same words.
const KEPT_TEXT_METHODS: [&str; 10] = [
    "chomp",
    "lstrip",
    "rstrip",
    "squish",
    "strip",
    "strip_heredoc",
    "to_s",
    "to_str",
    "to_path",
    "+@",
];

/// Starts the names of the methods that put the values of a list into the text of a query.
const SANITIZING_START: &str = "sanitize_sql";

/// Lists the methods that call the method which their first argument names, or return it for a later call.
const SENDING_METHODS: [&str; 7] = [
    "__send__",
    "method",
    "public_method",
    "public_send",
    "send",
    "try",
    "try!",
];

/// Lists the functions that return their argument, as it is or in another form. `p` and `pp` print it too.
const RETURNING_FUNCTIONS: [&str; 4] = ["String", ADDRESS_CLASS, "p", "pp"];

/// Lists the functions that return a number.
const NUMBER_FUNCTIONS: [&str; 4] = ["BigDecimal", "Float", "Integer", "Rational"];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Returns the result of a call on an object if the reader knows it.
    pub(super) fn find_known_call_result(
        &mut self,
        receiver_child: &ChildReading<'tree>,
        object_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let method_name = called_method.method_name;
        if matches!(receiver_child.kind, RubyKind::Constant | RubyKind::ScopedConstant) {
            let class_name = self.node_text(receiver_child.node).trim_start_matches(TOP_LEVEL_SIGN);

            // ask for each kind of call that a class can have
            let known_value = self
                .add_process_call(class_name, object_value, called_method, child_readings)
                .or_else(|| self.find_built_path(class_name, called_method, child_readings))
                .or_else(|| self.find_built_address(class_name, called_method))
                .or_else(|| self.find_markdown_page(class_name, called_method, child_readings))
                .or_else(|| self.find_known_class_value(class_name, called_method, child_readings));

            // take any other method like one of an object
            if known_value.is_some() {
                return known_value;
            }
        }

        // follow the texts, the paths and the addresses that a call changes
        let changed_text = self
            .find_changed_text(receiver_child, called_method, child_readings)
            .or_else(|| self.find_path_value(object_value, called_method, child_readings))
            .or_else(|| self.find_address_value(receiver_child, object_value, called_method));
        if changed_text.is_some() {
            return changed_text;
        }

        // read the methods that say something on every object
        match method_name {
            "new" if self.is_class(object_value) => Some(self.add_new_object(object_value, called_method)),
            "class" => self.find_own_class(object_value),
            "root" if self.node_text(receiver_child.node) == APPLICATION_SETTINGS => Some(self.add_project_folder()),
            "tap" => {
                self.add_method_call(object_value, called_method);
                Some(self.find_tapped_value(object_value, called_method.argument_list))
            }
            "join" => self.join_items(object_value, child_readings),
            "print" | "puts" | "write" => self.add_sent_command(object_value, called_method),
            HTML_SAFE_METHOD => self.find_escaped_text(object_value),

            // repeat the block of `1.upto(count)` over a list that no one knows, unless the code writes its end
            "upto" | "downto" | "step" if !self.has_written_arguments(called_method.argument_list) => {
                Some(self.add_method_call(UNKNOWN_EXPRESSION, called_method))
            }
            "each_record" => self.add_record_loop(object_value, called_method),

            // follow the items of a list, and ask for the arrays that `concat` joins
            "append" | "insert" | "prepend" | "push" | "unshift" => {
                self.find_longer_list(receiver_child, called_method, child_readings)
            }
            "concat" => {
                for argument_child in list_argument_children(child_readings) {
                    self.read_array_value(argument_child.value, argument_child.node);
                }
                self.find_longer_list(receiver_child, called_method, child_readings)
            }
            "flatten" | "flatten!" => {
                self.flatten_block_results(object_value, called_method.name_node);
                None
            }

            // go on with the text that a method of a model only quotes or binds
            _ if method_name.starts_with(SANITIZING_START) => {
                self.find_sanitized_text(method_name, called_method.argument_list)
            }
            "preload" if self.is_new_preloader(object_value) => {
                self.read_older_preloader(child_readings);
                None
            }
            _ if SENDING_METHODS.contains(&method_name) => self.add_sent_call(object_value, called_method),
            _ if KEPT_OBJECT_METHODS.contains(&method_name) => Some(object_value),
            _ if KEPT_TEXT_METHODS.contains(&method_name) => (called_method.argument_list == EMPTY_LIST
                && (self.holds_text(object_value)
                    || self.holds_path(object_value)
                    || self.is_longer_path(object_value)))
            .then_some(object_value),
            _ => None,
        }
    }

    /// Returns the result of a call on one of the other classes that the reader knows.
    fn find_known_class_value(
        &mut self,
        class_name: &str,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let argument_values = self
            .fact_builder
            .file_facts
            .list_values(called_method.argument_list)
            .to_vec();
        match (class_name, called_method.method_name, &argument_values[..]) {
            ("Kernel", "format" | "sprintf", _) => Some(self.join_format(child_readings)),
            ("Kernel", method_name, _) if KERNEL_FUNCTIONS.contains(&method_name) => {
                let call_value = self.add_kernel_call(called_method, child_readings);
                self.name_function_class(call_value, "Kernel");
                Some(call_value)
            }
            ("String", "new", [given_text, ..]) => Some(*given_text),
            ("String", "new", []) => Some(self.fact_builder.add_text("")),
            (PRELOADER_CLASS, "new", [_, ..]) => {
                self.read_preloader(child_readings);
                None
            }
            _ => None,
        }
    }

    /// Marks a function call with the class that the code writes, because the project can have a method of that name too.
    fn name_function_class(&mut self, call_value: FactId, class_name: &'static str) {
        let class_name = self.fact_builder.intern(class_name);
        let call_expression = self.fact_builder.file_facts.expressions.get_mut(call_value as usize);
        if let Some(Expression::FunctionCall { namespace_name, .. }) = call_expression {
            *namespace_name = class_name;
        }
    }

    /// Returns the result of a function with no receiver if the reader knows it.
    pub(super) fn find_known_function_value(
        &mut self,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        let method_name = called_method.method_name;
        let argument_list = called_method.argument_list;
        let first_argument = self.fact_builder.file_facts.list_values(argument_list).first().copied();
        let own_value = self.code_context.own_value;
        match method_name {
            "new" if self.has_own_class() => Some(self.add_new_object(own_value, called_method)),
            "lambda" | "proc" => first_argument,
            "format" | "sprintf" => Some(self.join_format(child_readings)),
            "t" | "translate" if self.has_page_text_key(argument_list) => Some(CONSTANT_EXPRESSION),
            "Array" => first_argument.map(|given_value| self.read_array_value(given_value, called_method.name_node)),
            _ if SENDING_METHODS.contains(&method_name) => self.add_sent_call(own_value, called_method),
            PATH_CLASS => first_argument.map(|given_value| self.add_path_value(given_value)),
            _ if method_name.starts_with(SANITIZING_START) => self.find_sanitized_text(method_name, argument_list),
            _ if RETURNING_FUNCTIONS.contains(&method_name) => first_argument,
            _ if NUMBER_FUNCTIONS.contains(&method_name) => Some(CONSTANT_EXPRESSION),
            _ => None,
        }
    }

    /// Says whether a value names a class: a constant or the own class.
    fn is_class(&self, object_value: FactId) -> bool {
        matches!(
            self.fact_builder.file_facts.expression(object_value),
            Expression::ConstantName { .. } | Expression::OwnClass(_)
        )
    }

    /// Says whether the code writes each argument of a call itself. Its block is no argument.
    fn has_written_arguments(&self, argument_list: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        file_facts.list_values(argument_list).iter().all(|argument_value| {
            let given_value = match file_facts.expression(*argument_value) {
                Expression::NamedArgument { argument_value, .. } => argument_value,
                _ => *argument_value,
            };
            matches!(
                file_facts.expression(given_value),
                Expression::Constant | Expression::Text(_) | Expression::ConstantName { .. } | Expression::Closure(_)
            )
        })
    }

    /// Writes down `query.in_batches.each_record` as `query.find_each`, because both read one row after another.
    fn add_record_loop(
        &mut self,
        batches_value: FactId,
        called_method: &CalledMethod<'source, 'tree>,
    ) -> Option<FactId> {
        let Expression::Call { object_value, .. } = self.fact_builder.file_facts.expression(batches_value) else {
            return None;
        };
        let method_name = self.fact_builder.intern("find_each");
        let call_line = called_method.to_call_line();
        Some(self.add_named_call(object_value, method_name, called_method.argument_list, call_line))
    }

    /// Writes down the creation of an object.
    fn add_new_object(&mut self, class_value: FactId, called_method: &CalledMethod<'source, 'tree>) -> FactId {
        let new_object = Expression::New {
            class_value,
            argument_list: called_method.argument_list,
        };
        self.fact_builder.add_call(new_object, called_method.to_call_line())
    }

    /// Returns the class of the own object for `self.class`.
    fn find_own_class(&mut self, object_value: FactId) -> Option<FactId> {
        let Expression::OwnObject(type_id) = self.fact_builder.file_facts.expression(object_value) else {
            return None;
        };
        Some(self.fact_builder.share_expression(Expression::OwnClass(type_id)))
    }

    /// Writes down the call that `rental.public_send(:total, 5)` makes, if the code writes the name out.
    fn add_sent_call(&mut self, object_value: FactId, called_method: &CalledMethod<'source, 'tree>) -> Option<FactId> {
        let file_facts = &mut self.fact_builder.file_facts;
        let (name_value, later_arguments) = file_facts.list_values(called_method.argument_list).split_first()?;
        let Expression::Text(method_name) = file_facts.expression(*name_value) else {
            return None;
        };

        // pass the arguments after the name on
        let later_arguments = later_arguments.to_vec();
        let argument_list = file_facts.add_list(&later_arguments);
        let call_line = called_method.to_call_line();
        if object_value != UNKNOWN_EXPRESSION {
            return Some(self.add_named_call(object_value, method_name, argument_list, call_line));
        }

        // call a function if no type is around the code
        let call_expression = Expression::FunctionCall {
            function_name: method_name,
            namespace_name: NO_FACT,
            argument_list,
        };
        Some(self.fact_builder.add_call(call_expression, call_line))
    }

    /// Joins the items of a list that the code writes.
    fn join_items(&mut self, object_value: FactId, child_readings: &[ChildReading<'tree>]) -> Option<FactId> {
        let Expression::Array(item_list) = self.fact_builder.file_facts.expression(object_value) else {
            return None;
        };
        let list_items = self.fact_builder.file_facts.list_values(item_list).to_vec();
        let separator_child = child_readings.iter().find(|child_reading| child_reading.field == 0);
        let separator_value = separator_child.map(|child_reading| self.child_value(child_reading));

        // put the separator between two items
        let mut joined_values = Vec::new();
        let (item_pairs, _) = list_items.as_chunks::<2>();
        for [_, item_value] in item_pairs {
            if !joined_values.is_empty() {
                joined_values.extend(separator_value);
            }
            joined_values.push(*item_value);
        }

        // join them to one text
        Some(self.fact_builder.join_values(&joined_values))
    }

    /// Joins the text of `format("%s rentals", total)` with its values.
    fn join_format(&mut self, child_readings: &[ChildReading<'tree>]) -> FactId {
        self.join_children(&list_argument_children(child_readings))
    }
}
