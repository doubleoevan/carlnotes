//! Reads the properties that a Kotlin file declares, with the value that each property starts as. A local is a
//! property that a body of code declares.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::is_type_private;
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_written_types::first_type_child;
use crate::jvm_syntax::symbols::{first_child_of_kind, has_modifier, to_type_body};
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::fact_builder::starts_with_uppercase;
use crate::typed_languages::facts::{FactId, FieldFact, NO_FACT, UNKNOWN_EXPRESSION};

impl KotlinReader<'_, '_> {
    /// Adds the parameters of a class's primary constructor as its properties.
    pub(super) fn add_constructor_properties(&mut self, type_node: Node<'_>, type_id: FactId) {
        let Some(constructor_node) = first_child_of_kind(type_node, "primary_constructor") else {
            return;
        };

        // add each parameter with a name as a property of the type
        for parameter_node in list_syntax_children(constructor_node) {
            let Some(name_node) = first_child_of_kind(parameter_node, "simple_identifier") else {
                continue;
            };
            let written_type = self.read_optional_type(first_type_child(parameter_node));
            let field_fact = FieldFact {
                name: self.fact_builder.intern(self.text(name_node)),
                owner: type_id,
                written_type,
                extension_receiver: NO_FACT,
                annotations: self.list_annotations(parameter_node),
                is_private: has_modifier(parameter_node, self.source_text, "private")
                    || is_type_private(&self.fact_builder, type_id),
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

    /// Adds the properties that a body or the file declares directly, before the walk reads the functions.
    pub(super) fn add_properties(&mut self, body_node: Node<'_>, type_id: FactId) {
        for property_node in list_syntax_children(body_node) {
            if property_node.kind() != "property_declaration" {
                continue;
            }

            // read what the names of one declaration share
            let annotation_facts = self.list_annotations(property_node);
            let is_private = has_modifier(property_node, self.source_text, "private")
                || is_type_private(&self.fact_builder, type_id);
            let extension_receiver = self.read_extension_receiver(property_node);
            let is_constant = has_modifier(property_node, self.source_text, "const");

            // add one property for each declared name
            for (name_node, type_node) in list_declared_names(property_node) {
                let written_type = self.read_property_type(property_node, type_node);
                let field_fact = FieldFact {
                    name: self.fact_builder.intern(self.text(name_node)),
                    owner: type_id,
                    written_type,
                    extension_receiver,
                    annotations: annotation_facts.clone(),
                    is_private,
                    is_constant,
                    is_virtual: false,
                    is_fixed_size_list: false,
                    is_unlimited_select: false,
                    is_loaded_on_read: false,
                    is_static: false,
                    has_code: false,
                };
                let expression_id = self.unread_property_value(written_type, is_constant);
                self.fact_builder.add_field(field_fact, expression_id);
            }
        }
    }

    /// Lets the code of a type read each property of the type's companion by its name alone. The companion often
    /// follows the code that reads it.
    pub(super) fn bind_companion_properties(&mut self, body_node: Node<'_>, type_id: FactId) {
        let property_nodes: Vec<Node<'_>> = list_syntax_children(body_node)
            .into_iter()
            .filter(|member_node| member_node.kind() == "companion_object")
            .filter_map(to_type_body)
            .flat_map(list_syntax_children)
            .filter(|member_node| member_node.kind() == "property_declaration")
            .collect();

        // bind each declared name. the companion adds the property itself once the walk enters the companion
        for property_node in property_nodes {
            let is_constant = has_modifier(property_node, self.source_text, "const");
            for (name_node, type_node) in list_declared_names(property_node) {
                // give the name a constant's value or a value of the property's type
                let property_name = self.fact_builder.intern(self.text(name_node));
                let written_type = self.read_property_type(property_node, type_node);
                let expression_id = self.unread_property_value(written_type, is_constant);
                self.fact_builder
                    .bind_companion_field(type_id, property_name, expression_id);
            }
        }
    }

    /// Declares a local, or gives a property the value that it starts as, once the walk read the initializer.
    pub(super) fn leave_property(&mut self, property_node: Node<'_>) {
        let origin_id =
            to_initializer(property_node).map_or(UNKNOWN_EXPRESSION, |value_node| self.value_of(value_node));
        let declared_names = list_declared_names(property_node);

        // finish a property that a type or the file declares. declare any other name as a local
        if self.is_member_or_top_level() {
            self.finish_properties(declared_names, origin_id);
        } else {
            self.declare_locals(declared_names, origin_id);
        }
    }

    /// Returns a property's written type. A property with no written type has the type whose constructor its
    /// initializer calls, such as `Semaphore(8)`.
    fn read_property_type(&mut self, property_node: Node<'_>, type_node: Option<Node<'_>>) -> FactId {
        if type_node.is_some() {
            return self.read_optional_type(type_node);
        }

        // read the bare name that the initializer calls. a constructor's name is capitalized
        let constructor_name = to_initializer(property_node)
            .filter(|value_node| value_node.kind() == "call_expression")
            .and_then(|call_node| call_node.named_child(0))
            .filter(|callee_node| callee_node.kind() == "simple_identifier")
            .map(|callee_node| self.text(callee_node))
            .filter(|callee_name| starts_with_uppercase(callee_name));

        // any other initializer leaves the type open
        constructor_name.map_or(NO_FACT, |type_name| {
            self.fact_builder.add_written_type(type_name, Vec::new())
        })
    }

    /// Returns the value of a property whose initializer the walk did not read yet. Kotlin accepts `const` only on
    /// a compile-time constant.
    fn unread_property_value(&mut self, written_type: FactId, is_constant: bool) -> FactId {
        if is_constant {
            self.fact_builder.constant_expression()
        } else {
            self.fact_builder.declared_value(written_type, UNKNOWN_EXPRESSION)
        }
    }

    /// Gives each property of a declaration the value that it starts as. A compile-time constant has its value
    /// already.
    fn finish_properties(&mut self, declared_names: Vec<(Node<'_>, Option<Node<'_>>)>, origin_id: FactId) {
        for (name_node, _) in declared_names {
            let property_name = self.fact_builder.intern(self.text(name_node));
            let field_fact = self.fact_builder.find_field(property_name);
            let Some(field_fact) = field_fact.filter(|field_fact| !field_fact.is_constant) else {
                continue;
            };

            // put the initializer under the property's type
            let written_type = field_fact.written_type;
            let expression_id = self.fact_builder.declared_value(written_type, origin_id);
            self.fact_builder.rebind_field(property_name, expression_id);
        }
    }

    /// Declares the locals of a declaration. A declaration of several names takes its value apart.
    fn declare_locals(&mut self, declared_names: Vec<(Node<'_>, Option<Node<'_>>)>, origin_id: FactId) {
        let local_origin = if declared_names.len() == 1 {
            origin_id
        } else {
            UNKNOWN_EXPRESSION
        };

        // bind each name to its written type and the value
        for (name_node, type_node) in declared_names {
            let local_name = self.fact_builder.intern(self.text(name_node));
            let written_type = self.read_optional_type(type_node);
            let expression_id = self.fact_builder.declared_value(written_type, local_origin);
            self.fact_builder.bind_local(local_name, expression_id);
        }
    }
}

/// Lists the names that a property, a loop or a lambda declares, each with its written type if it has one.
pub(super) fn list_declared_names(declaration_node: Node<'_>) -> Vec<(Node<'_>, Option<Node<'_>>)> {
    let mut declared_names = Vec::new();
    for declaration_node in list_syntax_children(declaration_node) {
        let variable_nodes = match declaration_node.kind() {
            "variable_declaration" => vec![declaration_node],
            "multi_variable_declaration" => list_syntax_children(declaration_node),
            _ => continue,
        };

        // read the name and the type of each variable
        for variable_node in variable_nodes {
            if let Some(name_node) = first_child_of_kind(variable_node, "simple_identifier") {
                declared_names.push((name_node, first_type_child(variable_node)));
            }
        }
    }
    declared_names
}

/// Returns the expression that a property starts as.
fn to_initializer(property_node: Node<'_>) -> Option<Node<'_>> {
    list_syntax_children(property_node)
        .into_iter()
        .rev()
        .find(|child_node| {
            !matches!(
                child_node.kind(),
                "getter"
                    | "setter"
                    | "modifiers"
                    | "binding_pattern_kind"
                    | "variable_declaration"
                    | "multi_variable_declaration"
                    | "type_parameters"
                    | "receiver_type"
                    | "type_constraints"
                    | "property_delegate"
            )
        })
}
