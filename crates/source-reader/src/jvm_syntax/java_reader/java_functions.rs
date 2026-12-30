//! Reads the methods and the constructors that a Java file declares, with their parameters and their locals.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{declare_local, declare_parameters, is_type_private};
use crate::jvm_syntax::java_reader::JavaReader;
use crate::jvm_syntax::symbols::{first_child_of_kind, has_modifier};
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::{FactId, FunctionFact, NO_FACT, UNKNOWN_EXPRESSION};
use crate::typed_languages::to_line_id;

impl<'tree> JavaReader<'_, 'tree> {
    /// Adds a method or a constructor and declares its parameters.
    pub(super) fn enter_function(&mut self, function_node: Node<'tree>) {
        let Some(name_node) = function_node.child_by_field_name("name") else {
            return;
        };
        let return_type = self.read_optional_type(function_node.child_by_field_name("type"));
        let jvm_parameters = self.list_parameters(function_node);

        // add the function with the type around it as its owner
        let owner_id = self.fact_builder.current_type;
        let function_fact = FunctionFact {
            name: self.fact_builder.intern(self.text(name_node)),
            owner: owner_id,
            extension_receiver: NO_FACT,
            return_type,
            parameters: jvm_parameters.iter().map(|(_, written_type)| *written_type).collect(),
            annotations: self.list_annotations(function_node),
            line: to_line_id(name_node),
            is_private: has_modifier(function_node, self.source_text, "private")
                || is_type_private(&self.fact_builder, owner_id),
            is_suspend: false,
            is_local: false,
            required_count: 0,
            has_variable_arguments: false,
            has_no_code: false,
            is_public: false,
            has_fixed_result: false,
            is_static: false,
            labels: NO_FACT,
        };
        self.fact_builder.enter_function(function_node, function_fact);
        declare_parameters(&mut self.fact_builder, &jvm_parameters);
    }

    /// Lists each parameter of a method or a constructor as its name and its written type.
    fn list_parameters(&mut self, function_node: Node<'_>) -> Vec<(FactId, FactId)> {
        let parameters_node = function_node.child_by_field_name("parameters");
        let parameter_nodes = parameters_node.map(list_syntax_children).unwrap_or_default();
        parameter_nodes
            .into_iter()
            .filter_map(|parameter_node| self.read_parameter(parameter_node))
            .collect()
    }

    /// Reads a parameter's name and written type. Returns nothing for a parameter with no name.
    fn read_parameter(&mut self, parameter_node: Node<'_>) -> Option<(FactId, FactId)> {
        // find the name's node. a parameter with three dots holds its name in a declarator
        let name_node = parameter_node.child_by_field_name("name").or_else(|| {
            first_child_of_kind(parameter_node, "variable_declarator")
                .and_then(|declarator_node| declarator_node.child_by_field_name("name"))
        });
        let written_type = self.read_optional_type(parameter_node.child_by_field_name("type"));
        let parameter_name = self.fact_builder.intern(self.text(name_node?));
        Some((parameter_name, written_type))
    }

    /// Declares the locals of one declaration with their written type and their initializers.
    pub(super) fn declare_locals(&mut self, declaration_node: Node<'_>) {
        let written_type = self.read_optional_type(declaration_node.child_by_field_name("type"));

        // declare one local for each name of the declaration
        for declarator_node in list_syntax_children(declaration_node) {
            let Some(name_node) = declarator_node
                .child_by_field_name("name")
                .filter(|_| declarator_node.kind() == "variable_declarator")
            else {
                continue;
            };

            // take the initializer's value for a local with `var` or with a written type
            let origin_id = declarator_node
                .child_by_field_name("value")
                .map_or(UNKNOWN_EXPRESSION, |value_node| self.value_of(value_node));
            let local_name = self.text(name_node);
            declare_local(&mut self.fact_builder, local_name, written_type, origin_id);
        }
    }

    /// Declares the variable of a `try` resource or of a `catch` clause.
    pub(super) fn declare_resource(&mut self, resource_node: Node<'_>) {
        let Some(name_node) = resource_node.child_by_field_name("name") else {
            return;
        };
        let type_node = resource_node.child_by_field_name("type").or_else(|| {
            first_child_of_kind(resource_node, "catch_type").and_then(|catch_type_node| catch_type_node.named_child(0))
        });
        let written_type = self.read_optional_type(type_node);

        // take the value that a resource starts as
        let origin_id = resource_node
            .child_by_field_name("value")
            .map_or(UNKNOWN_EXPRESSION, |value_node| self.value_of(value_node));
        let resource_name = self.text(name_node);
        declare_local(&mut self.fact_builder, resource_name, written_type, origin_id);
    }
}
