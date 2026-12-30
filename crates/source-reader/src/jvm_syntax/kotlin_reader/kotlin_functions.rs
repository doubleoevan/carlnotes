//! Reads the functions and the constructors that a Kotlin file declares, with their parameters, and the variable of
//! each `catch` block.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{declare_local, declare_parameters, is_type_private};
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_written_types::{first_type_child, is_type_node};
use crate::jvm_syntax::symbols::{first_child_of_kind, has_modifier, to_declared_name};
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::{FactId, FunctionFact, NO_FACT, UNKNOWN_EXPRESSION};
use crate::typed_languages::to_line_id;

impl<'tree> KotlinReader<'_, 'tree> {
    /// Adds a function or a constructor and declares its parameters. A function inside a body is only a scope.
    pub(super) fn enter_function(&mut self, function_node: Node<'tree>) {
        let jvm_parameters = self.list_parameters(function_node);
        let function_name = self.read_function_name(function_node);
        match function_name {
            // add a function that a type or the file declares. callers in other files can name it
            Some(function_name) if self.is_member_or_top_level() => {
                let function_fact = self.read_function(function_node, function_name, &jvm_parameters);
                self.fact_builder.enter_function(function_node, function_fact);
            }
            // declare a local function's name to the scope around it. a call of the name stays in the file
            Some(function_name) => {
                self.fact_builder.bind_local(function_name, UNKNOWN_EXPRESSION);
                self.fact_builder.enter_scope(function_node);
            }
            None => self.fact_builder.enter_scope(function_node),
        }
        declare_parameters(&mut self.fact_builder, &jvm_parameters);
    }

    /// Lists the names of a function's parameters, each with its written type.
    fn list_parameters(&mut self, function_node: Node<'_>) -> Vec<(FactId, FactId)> {
        first_child_of_kind(function_node, "function_value_parameters")
            .map(list_syntax_children)
            .unwrap_or_default()
            .into_iter()
            .filter_map(|parameter_node| self.read_parameter(parameter_node))
            .collect()
    }

    /// Reads the name and the written type of one parameter. Returns nothing for a parameter with no name.
    fn read_parameter(&mut self, parameter_node: Node<'_>) -> Option<(FactId, FactId)> {
        let name_node = first_child_of_kind(parameter_node, "simple_identifier")?;
        let written_type = self.read_optional_type(first_type_child(parameter_node));
        Some((self.fact_builder.intern(self.text(name_node)), written_type))
    }

    /// Returns a function's name. A constructor has the name of its type.
    fn read_function_name(&mut self, function_node: Node<'_>) -> Option<FactId> {
        match function_node.kind() {
            "anonymous_function" => None,
            "secondary_constructor" => self
                .fact_builder
                .file_facts
                .types
                .get(self.fact_builder.current_type as usize)
                .map(|type_fact| type_fact.name),
            _ => to_declared_name(function_node, self.source_text, None)
                .map(|function_name| self.fact_builder.intern(&function_name)),
        }
    }

    /// Reads the facts of a declared function.
    fn read_function(
        &mut self,
        function_node: Node<'_>,
        function_name: FactId,
        jvm_parameters: &[(FactId, FactId)],
    ) -> FunctionFact {
        let return_type = self.read_return_type(function_node);
        let extension_receiver = self.read_extension_receiver(function_node);
        let owner_id = self.fact_builder.current_type;
        let name_node = first_child_of_kind(function_node, "simple_identifier").unwrap_or(function_node);
        FunctionFact {
            name: function_name,
            owner: owner_id,
            extension_receiver,
            return_type,
            parameters: jvm_parameters.iter().map(|(_, written_type)| *written_type).collect(),
            annotations: self.list_annotations(function_node),
            line: to_line_id(name_node),
            is_private: has_modifier(function_node, self.source_text, "private")
                || is_type_private(&self.fact_builder, owner_id),
            is_suspend: has_modifier(function_node, self.source_text, "suspend"),
            is_local: false,
            required_count: 0,
            has_variable_arguments: false,
            has_no_code: false,
            is_public: false,
            has_fixed_result: false,
            is_static: false,
            labels: NO_FACT,
        }
    }

    /// Reads a function's return type, the first type after the parameters. A receiver's type comes before them.
    fn read_return_type(&mut self, function_node: Node<'_>) -> FactId {
        let type_node = list_syntax_children(function_node)
            .into_iter()
            .skip_while(|child_node| child_node.kind() != "function_value_parameters")
            .find(|child_node| is_type_node(*child_node));
        self.read_optional_type(type_node)
    }

    /// Opens a `catch` block and declares its variable.
    pub(super) fn enter_catch(&mut self, catch_node: Node<'tree>) {
        self.fact_builder.enter_scope(catch_node);
        let (Some(name_node), Some(type_node)) = (
            first_child_of_kind(catch_node, "simple_identifier"),
            first_type_child(catch_node),
        ) else {
            return;
        };

        // declare the variable with the type that the block catches
        let written_type = self.read_written_type(type_node, 0);
        let exception_name = self.text(name_node);
        declare_local(&mut self.fact_builder, exception_name, written_type, UNKNOWN_EXPRESSION);
    }
}
