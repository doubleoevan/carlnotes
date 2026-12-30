//! Reads the fields that a Java file declares, with the value that each field starts as.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::is_type_private;
use crate::jvm_syntax::java_reader::JavaReader;
use crate::jvm_syntax::symbols::has_modifier;
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::{FactId, FieldFact, NO_FACT, UNKNOWN_EXPRESSION};

impl JavaReader<'_, '_> {
    /// Adds the fields that a body declares directly. An enum declares its fields after its constants.
    pub(super) fn add_fields(&mut self, body_node: Node<'_>, type_id: FactId) {
        for member_node in list_syntax_children(body_node) {
            match member_node.kind() {
                "enum_body_declarations" => self.add_fields(member_node, type_id),
                "field_declaration" | "constant_declaration" => self.add_field_declaration(member_node, type_id),
                _ => {}
            }
        }
    }

    /// Adds a record component as a field.
    pub(super) fn add_parameter_field(&mut self, parameter_node: Node<'_>, type_id: FactId) {
        let (Some(type_node), Some(name_node)) = (
            parameter_node.child_by_field_name("type"),
            parameter_node.child_by_field_name("name"),
        ) else {
            return;
        };
        let written_type = self.read_written_type(type_node, 0);
        let field_fact = FieldFact {
            name: self.fact_builder.intern(self.text(name_node)),
            owner: type_id,
            written_type,
            extension_receiver: NO_FACT,
            annotations: self.list_annotations(parameter_node),
            is_private: false,
            is_constant: false,
            is_virtual: false,
            is_fixed_size_list: false,
            is_unlimited_select: false,
            is_loaded_on_read: false,
            is_static: false,
            has_code: false,
        };
        let expression_id = self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
        self.fact_builder.add_field(field_fact, expression_id);
    }

    /// Gives each field the value that it starts as and marks a constant, once the walk read the initializers.
    pub(super) fn finish_fields(&mut self, field_node: Node<'_>) {
        // count an interface's field as a constant too. it is static and final without the keywords
        let is_in_interface = self
            .open_ancestors
            .get(self.open_ancestors.len().saturating_sub(2))
            .is_some_and(|type_node| type_node.kind == "interface_declaration");
        let is_static_final = is_in_interface
            || (has_modifier(field_node, self.source_text, "static")
                && has_modifier(field_node, self.source_text, "final"));

        // read each name that the declaration gives an initializer
        for declarator_node in list_syntax_children(field_node) {
            let (Some(name_node), Some(value_node)) = (
                declarator_node.child_by_field_name("name"),
                declarator_node.child_by_field_name("value"),
            ) else {
                continue;
            };

            // find the field and mark a static final field with a constant initializer as a constant
            let field_name = self.fact_builder.intern(self.text(name_node));
            let origin_id = self.value_of(value_node);
            let is_constant = is_static_final && self.fact_builder.is_constant(origin_id);
            let Some(field_fact) = self.fact_builder.find_field(field_name) else {
                continue;
            };
            field_fact.is_constant = is_constant;
            let written_type = field_fact.written_type;

            // rebind the field to a constant, or to the initializer under the field's written type
            let expression_id = if is_constant {
                self.fact_builder.constant_expression()
            } else {
                self.fact_builder.declared_value(written_type, origin_id)
            };
            self.fact_builder.rebind_field(field_name, expression_id);
        }
    }

    /// Adds each field of one declaration.
    fn add_field_declaration(&mut self, field_node: Node<'_>, type_id: FactId) {
        let Some(type_node) = field_node.child_by_field_name("type") else {
            return;
        };
        let written_type = self.read_written_type(type_node, 0);
        let annotation_facts = self.list_annotations(field_node);
        let is_private =
            has_modifier(field_node, self.source_text, "private") || is_type_private(&self.fact_builder, type_id);

        // add one field for each name of the declaration
        for declarator_node in list_syntax_children(field_node) {
            let Some(name_node) = declarator_node
                .child_by_field_name("name")
                .filter(|_| declarator_node.kind() == "variable_declarator")
            else {
                continue;
            };
            let field_fact = FieldFact {
                name: self.fact_builder.intern(self.text(name_node)),
                owner: type_id,
                written_type,
                extension_receiver: NO_FACT,
                annotations: annotation_facts.clone(),
                is_private,
                is_constant: false,
                is_virtual: false,
                is_fixed_size_list: false,
                is_unlimited_select: false,
                is_loaded_on_read: false,
                is_static: false,
                has_code: false,
            };
            let expression_id = self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION);
            self.fact_builder.add_field(field_fact, expression_id);
        }
    }
}
