//! Reads the types that a Java file declares, with their supertypes and the names of their methods.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{is_type_private, parent_of_kind};
use crate::jvm_syntax::java_reader::JavaReader;
use crate::jvm_syntax::symbols::{has_modifier, to_declared_name};
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::{FactId, NO_FACT, TypeFact};

impl<'tree> JavaReader<'_, 'tree> {
    /// Adds a declared type with its supertypes and its fields.
    pub(super) fn enter_type(&mut self, type_node: Node<'tree>) {
        let Some(type_name) = to_declared_name(type_node, self.source_text, None) else {
            return;
        };
        let container_id = self.fact_builder.current_type;
        let is_private =
            has_modifier(type_node, self.source_text, "private") || is_type_private(&self.fact_builder, container_id);
        let type_fact = TypeFact {
            name: self.fact_builder.intern(&type_name),
            container: container_id,
            package_name: self.fact_builder.file_facts.package_name,
            supertypes: self.list_supertypes(type_node),
            annotations: self.list_annotations(type_node),
            is_private,
            is_companion: false,
            is_partial: false,
            is_constrained: false,
        };

        // open the type and add its fields before the walk reads its methods
        let type_id = self.fact_builder.enter_type(type_node, type_fact);
        self.add_members(type_node, type_id);
    }

    /// Adds the type of an anonymous class, so that its members do not join the type around it.
    pub(super) fn enter_anonymous_type(&mut self, body_node: Node<'tree>) {
        let Some(creation_node) = parent_of_kind(&self.open_ancestors, "object_creation_expression") else {
            return;
        };
        let supertype_id = self.read_optional_type(creation_node.child_by_field_name("type"));

        // give the type no name. no code can name an anonymous class
        let type_fact = TypeFact {
            name: NO_FACT,
            container: self.fact_builder.current_type,
            package_name: self.fact_builder.file_facts.package_name,
            supertypes: vec![supertype_id],
            annotations: Vec::new(),
            is_private: true,
            is_companion: false,
            is_partial: false,
            is_constrained: false,
        };
        let type_id = self.fact_builder.enter_type(body_node, type_fact);
        self.add_fields(body_node, type_id);
    }

    /// Lists the written types that a declaration extends or implements.
    fn list_supertypes(&mut self, type_node: Node<'_>) -> Vec<FactId> {
        let mut supertype_ids = Vec::new();
        for clause_node in list_syntax_children(type_node) {
            if !matches!(
                clause_node.kind(),
                "superclass" | "super_interfaces" | "extends_interfaces"
            ) {
                continue;
            }

            // read the types of the clause. an `implements` clause holds its types in a list
            for type_node in list_syntax_children(clause_node) {
                let type_nodes = match type_node.kind() {
                    "type_list" => list_syntax_children(type_node),
                    _ => vec![type_node],
                };
                supertype_ids.extend(
                    type_nodes
                        .into_iter()
                        .map(|type_node| self.read_written_type(type_node, 0)),
                );
            }
        }
        supertype_ids
    }

    /// Adds the fields of a type's body before the walk reads its methods. A method can sit above a field it names.
    fn add_members(&mut self, type_node: Node<'tree>, type_id: FactId) {
        // add a record's components as its fields
        if let Some(parameters_node) = type_node
            .child_by_field_name("parameters")
            .filter(|_| type_node.kind() == "record_declaration")
        {
            for parameter_node in list_syntax_children(parameters_node) {
                self.add_parameter_field(parameter_node, type_id);
            }
        }

        // add the fields and the method names that the body declares
        if let Some(body_node) = type_node.child_by_field_name("body") {
            self.add_fields(body_node, type_id);
            self.add_own_function_names(body_node);
        }
    }

    /// Keeps the names of the methods that a body declares. A call of one with no receiver stays in the file.
    fn add_own_function_names(&mut self, body_node: Node<'_>) {
        for member_node in list_syntax_children(body_node) {
            let is_method = member_node.kind() == "method_declaration";
            if let (true, Some(name_node)) = (is_method, member_node.child_by_field_name("name")) {
                let function_name = self.fact_builder.intern(self.text(name_node));
                self.fact_builder.add_own_function_name(function_name);
            }

            // read the methods that an enum declares after its constants
            if member_node.kind() == "enum_body_declarations" {
                self.add_own_function_names(member_node);
            }
        }
    }
}
