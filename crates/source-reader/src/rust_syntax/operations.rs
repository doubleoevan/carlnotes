//! Checks a Rust operation against the rules of the inspection kind.
//! An operation counts if its path or its receiver is bound to a crate that the rule names. A query on a value of
//! unknown type counts if the file names the crate and the call passes a connection or runs on one.

use tree_sitter::Node;

use super::Reader;
use super::expressions::{to_macro_name, to_method_chain};
use super::names::ValueOrigin;
use super::operation_rules::RustRule;
use super::path_resolution::PathResolution;
use super::values::holds_shell_flag;
use crate::file_reading::OperationCandidateOptions;
use crate::syntax_tree::{MAXIMUM_VALUE_BYTES, to_syntax_child, to_text};

/// Lists the request paths of the model providers' apis.
const PROVIDER_PATHS: [&str; 5] = [
    "/v1/messages",
    "/v1/chat/completions",
    "/v1/completions",
    "/v1/responses",
    "/v1/embeddings",
];

/// Lists what limits how many tasks of one function run at once.
const FAN_OUT_CONTROLS: [&str; 8] = [
    "buffer_unordered",
    "buffered(",
    ".chunks(",
    "Semaphore",
    "semaphore",
    "acquire_owned(",
    ".take(",
    "for_each_concurrent",
];

/// Holds one use of a function, a method, a macro or an attribute.
pub(super) struct Operation<'tree, 'text> {
    /// Holds the whole call.
    pub node: Node<'tree>,
    /// Holds the line of the operation's own name.
    pub line: usize,
    /// Names the method, the function or the macro. A macro's name ends in `!`.
    pub name: &'text str,
    /// Names the type before the function in a path, such as `Command` in `Command::new`.
    pub type_name: Option<&'text str>,
    /// Holds the path of a call to a path, of a macro or of an attribute.
    pub qualified_path: Option<&'text str>,
    /// Holds where the receiver of a method comes from.
    pub receiver_origin: Option<&'text ValueOrigin>,
    /// Holds the receiver of a method.
    pub receiver_node: Option<Node<'tree>>,
    /// Holds the arguments of a call.
    pub arguments_node: Option<Node<'tree>>,
}

impl<'tree, 'text> Operation<'tree, 'text> {
    /// Returns a use with no type, no path, no receiver and no arguments.
    pub(super) fn new(node: Node<'tree>, line: usize, name: &'text str) -> Self {
        Self {
            node,
            line,
            name,
            type_name: None,
            qualified_path: None,
            receiver_origin: None,
            receiver_node: None,
            arguments_node: None,
        }
    }
}

impl Reader<'_> {
    /// Supplies a candidate for each rule that the operation fits.
    pub(super) fn check_operation(&mut self, operation: &Operation<'_, '_>) {
        let rust_checks = self.rust_checks;
        let is_long = operation.node.end_byte() - operation.node.start_byte() > MAXIMUM_VALUE_BYTES;
        if rust_checks.rules.is_empty() || self.is_in_skipped_test() || is_long {
            return;
        }

        // a rule applies if it names the operation and the operation is from its crate
        for rule in &rust_checks.rules {
            if !rule.names_operation(operation) || !self.is_from_rule_crate(rule, operation) {
                continue;
            }

            // every query is a signal of the map. only a query that the check holds for is a candidate
            if rule.subject == "databaseQueries" {
                self.file_reading.source_file.queries.push(operation.line);
            }
            if self.rule_holds(rule, operation) {
                self.add_candidate(rule, operation);
            }
        }
    }

    /// Says whether the operation belongs to one of the rule's crates.
    fn is_from_rule_crate(&self, rule: &RustRule, operation: &Operation<'_, '_>) -> bool {
        let origin_path = operation
            .receiver_origin
            .map(|receiver_origin| receiver_origin.qualified_path.as_str());
        let operation_path = operation
            .qualified_path
            .or(origin_path)
            .filter(|operation_path| !operation_path.is_empty());

        // the path of a call and the origin of its receiver both name the crate
        if operation_path.is_some_and(|operation_path| rule.names_crate(operation_path)) {
            return true;
        }

        // a value of another crate that the package declares is no value of the rule's crate. an origin with no package
        // is a guess from a glob import, which rules nothing out
        let crate_name = operation_path.and_then(|operation_path| operation_path.split("::").next());
        let is_guess = operation
            .receiver_origin
            .is_some_and(|receiver_origin| receiver_origin.package_name.is_none());
        let is_other_crate = crate_name.is_some_and(|crate_name| {
            let crate_resolution = self.resolve_extern_crate(crate_name).resolution;
            match crate_resolution {
                PathResolution::Unknown => false,
                PathResolution::Crate { package_name: Some(_) } => !is_guess,
                _ => true,
            }
        });
        !is_other_crate && self.is_query_on_unknown_type(rule, operation)
    }

    /// Says whether the operation is what the rule's check looks for.
    fn rule_holds(&mut self, rule: &RustRule, operation: &Operation<'_, '_>) -> bool {
        let argument_node = operation
            .arguments_node
            .and_then(|arguments_node| to_syntax_child(arguments_node, rule.argument_index));
        match (rule.check_name.as_str(), rule.subject.as_str()) {
            ("loopQuery", _) => self.is_loop_query(operation),
            ("unboundedRead", "databaseQueries") => self.is_unbounded_query(operation),
            ("unboundedRead", _) => self.is_unbounded_fan_out(operation),
            ("blockingRequest", _) => self.current_scope().is_async,
            ("modelCall", _) => operation.name != "post" || self.names_provider_path(operation, argument_node),
            ("workerQueue", _) => true,
            ("shellCommand", _) => self.runs_changing_command(operation, argument_node),
            // a query builder adds what `push` takes to its query, so any changing text there counts
            ("rawQuery", _) if !operation.name.starts_with("push") => {
                argument_node.is_some_and(|argument_node| self.is_built_text(argument_node))
            }
            ("rawQuery" | "dynamicCode" | "rawHtml" | "fileSystemPath" | "requestUrl", _) => {
                argument_node.is_some_and(|argument_node| !self.is_constant(argument_node))
            }
            _ => false,
        }
    }

    /// Says whether tasks start with no limit on how many run at once.
    fn is_unbounded_fan_out(&mut self, operation: &Operation<'_, '_>) -> bool {
        if self.has_fan_out_control() {
            return false;
        }
        if matches!(operation.name, "spawn" | "spawn_local") {
            return self.current_scope().loop_depth > 0;
        }

        // a list that the code writes out has a fixed number of tasks
        let first_argument = operation
            .arguments_node
            .and_then(|arguments_node| to_syntax_child(arguments_node, 0));

        // an array and a `vec!` are lists that the code writes out
        !first_argument.is_some_and(|argument_node| {
            let is_listed_macro = argument_node.kind() == "macro_invocation";
            let is_list = is_listed_macro && to_macro_name(argument_node, self.source_text) == "vec";
            argument_node.kind() == "array_expression" || is_list
        })
    }

    /// Says whether the function around the code limits how many tasks run at once.
    fn has_fan_out_control(&mut self) -> bool {
        if let Some(has_fan_out_control) = self.current_scope().has_fan_out_control {
            return has_fan_out_control;
        }

        // take the text of the function
        let source_text = self.source_text;
        let function_range = self.current_scope().function_range;
        let function_text = function_range
            .and_then(|(start_byte, end_byte)| source_text.get(start_byte..end_byte))
            .unwrap_or_default();

        // look for a control in it
        let has_fan_out_control = FAN_OUT_CONTROLS
            .iter()
            .any(|fan_out_control| function_text.contains(fan_out_control));

        // remember what the function's text says
        self.current_scope_mut().has_fan_out_control = Some(has_fan_out_control);
        has_fan_out_control
    }

    /// Says whether a request names a model provider's api, in the call or in the text that the argument holds.
    fn names_provider_path(&self, operation: &Operation<'_, '_>, argument_node: Option<Node<'_>>) -> bool {
        let call_text = to_text(operation.node, self.source_text);
        let argument_text = argument_node.and_then(|argument_node| self.to_text_value(argument_node));

        // look for each provider path in both texts
        PROVIDER_PATHS.iter().any(|provider_path| {
            let is_named_text = argument_text
                .as_deref()
                .is_some_and(|argument_text| argument_text.contains(provider_path));
            call_text.contains(provider_path) || is_named_text
        })
    }

    /// Says whether a changing value is the program of a command or a command line that a shell runs.
    fn runs_changing_command(&self, operation: &Operation<'_, '_>, argument_node: Option<Node<'_>>) -> bool {
        let Some(argument_node) = argument_node.filter(|argument_node| !self.is_constant(*argument_node)) else {
            return false;
        };
        match (operation.name, operation.receiver_node) {
            ("new", None) => operation.type_name == Some("Command"),
            ("arg" | "args", Some(receiver_node)) => {
                let first_value_node = to_method_chain(receiver_node, self.source_text).first_value_node;
                let first_value_binding = self.lookup_node(first_value_node);

                // a shell runs a changing argument only after the flag that takes a command line
                let is_shell = self.is_shell_start(first_value_node)
                    || first_value_binding.is_some_and(|name_binding| name_binding.is_shell);
                let has_flag = holds_shell_flag(to_text(receiver_node, self.source_text))
                    || first_value_binding.is_some_and(|name_binding| name_binding.has_shell_flag)
                    || (operation.name == "args" && holds_shell_flag(to_text(argument_node, self.source_text)));
                is_shell && has_flag
            }
            _ => false,
        }
    }

    /// Supplies one candidate for a check and a line, and the map's signal for the subject.
    fn add_candidate(&mut self, rule: &RustRule, operation: &Operation<'_, '_>) {
        let candidate_key = (rule.check_name.clone(), rule.subject.clone(), operation.line);
        if !self.candidate_keys.insert(candidate_key) {
            return;
        }

        // name the operation by its path, or by the method that a value takes
        let operation_name = operation
            .qualified_path
            .filter(|qualified_path| !qualified_path.is_empty())
            .unwrap_or(operation.name);
        self.file_reading.add_operation_candidate(&OperationCandidateOptions {
            check_name: &rule.check_name,
            subject: &rule.subject,
            language_name: "Rust",
            operation_name,
            line: operation.line,
        });
    }
}
