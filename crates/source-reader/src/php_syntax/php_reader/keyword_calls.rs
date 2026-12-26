//! Reads the parts of the language that a check reads as the call of a function: what a page prints, a `require`, a
//! command in backticks and a call whose name comes from the request.

use tree_sitter::Node;

use super::declarations::is_name_kind;
use super::{ChildReading, PhpReader};
use crate::php_syntax::node_kinds::PhpKind;
use crate::read_result::to_line_number;
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Names the operation of an `echo`, a `print`, an `exit` and a `<?=`.
const ECHO_NAME: &str = "echo";

/// Lists the functions that print their arguments, as an `echo` does.
pub(super) const PRINTING_FUNCTIONS: [&str; 4] = ["die", "exit", "printf", "wp_die"];

/// Names the operation of a `require` and an `include`.
const INCLUDE_NAME: &str = "include";

/// Names the function that a command in backticks stands for.
const SHELL_NAME: &str = "shell_exec";

/// Names the function that a call by a name of the request stands for.
const NAMED_CALL_NAME: &str = "call_user_func";

impl<'tree> PhpReader<'_, 'tree> {
    /// Reads an `echo`, a `print` or an `exit`. Only request data needs a check, so the facts keep the statement as a
    /// call with that value.
    pub(super) fn read_echo(&mut self, echo_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) {
        let printed_values = match child_readings.first() {
            Some(child_reading) if child_reading.kind == PhpKind::Sequence => {
                self.fact_builder.file_facts.list_values(child_reading.value).to_vec()
            }
            Some(child_reading) => vec![self.child_value(child_reading)],
            None => Vec::new(),
        };
        self.read_printed_values(&printed_values, echo_node);
    }

    /// Writes down the printed values that are made from request data, as one text.
    pub(super) fn read_printed_values(&mut self, printed_values: &[FactId], printed_node: Node<'tree>) {
        // leave out every value that no visitor sent
        let mut request_values = Vec::new();
        for printed_value in printed_values {
            let page_value = self.read_page_value(*printed_value, printed_node);
            let text_value = self.fact_builder.to_text_value(page_value);
            if self.fact_builder.uses_request_value(text_value) {
                request_values.push(text_value);
            }
        }

        // add no call for a text that no visitor changes
        if request_values.is_empty() {
            return;
        }

        // join the printed values, because one statement gives one candidate
        let printed_text = match request_values.as_slice() {
            [request_value] => *request_value,
            _ => self.fact_builder.join_values(&request_values),
        };
        let argument_list = self.fact_builder.file_facts.add_list(&[printed_text]);
        self.add_keyword_call(ECHO_NAME, argument_list, printed_node);
    }

    /// Reads a `require` or an `include`.
    pub(super) fn read_include(&mut self, include_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) {
        let path_value = child_readings
            .last()
            .map_or(UNKNOWN_EXPRESSION, |child_reading| self.child_value(child_reading));
        let argument_list = self.fact_builder.file_facts.add_list(&[path_value]);
        self.add_keyword_call(INCLUDE_NAME, argument_list, include_node);
    }

    /// Reads a command in backticks and returns its output.
    pub(super) fn read_shell_command(
        &mut self,
        command_node: Node<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let text_parts = self.list_text_parts(child_readings);
        let command_value = self.fact_builder.join_text_parts(&text_parts);
        let argument_list = self.fact_builder.file_facts.add_list(&[command_value]);
        self.add_keyword_call(SHELL_NAME, argument_list, command_node)
    }

    /// Reads the name of a function, a method or a class that is a value, as in `$_GET['action']()`. A visitor who
    /// sends the name chooses the code that runs.
    pub(super) fn read_requested_name(&mut self, name_child: &ChildReading<'tree>) {
        // skip a name that the code writes
        if is_name_kind(name_child.kind) {
            return;
        }

        // write the call down as `call_user_func`, which runs the function that its first argument names
        let name_value = self.child_value(name_child);
        if self.fact_builder.uses_request_value(name_value) {
            let argument_list = self.fact_builder.file_facts.add_list(&[name_value]);
            self.add_keyword_call(NAMED_CALL_NAME, argument_list, name_child.node);
        }
    }

    /// Writes down a part of the language that a check reads as the call of a function.
    fn add_keyword_call(
        &mut self,
        function_name: &'static str,
        argument_list: FactId,
        call_node: Node<'tree>,
    ) -> FactId {
        let call_expression = self.create_function_call(function_name, argument_list);
        self.fact_builder
            .add_call(call_expression, to_line_number(to_line(call_node)))
    }

    /// Returns the call of a function of PHP itself.
    pub(super) fn create_function_call(&mut self, function_name: &'static str, argument_list: FactId) -> Expression {
        Expression::FunctionCall {
            function_name: self.fact_builder.intern(function_name),
            namespace_name: NO_FACT,
            argument_list,
        }
    }
}
