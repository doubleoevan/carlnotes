//! Reads the types and the type aliases that a Kotlin file declares, with their supertypes and the names of their
//! functions.

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::is_type_private;
use crate::jvm_syntax::kotlin_reader::KotlinReader;
use crate::jvm_syntax::kotlin_reader::kotlin_written_types::first_type_child;
use crate::jvm_syntax::symbols::{first_child_of_kind, has_modifier, to_declared_name, to_type_body};
use crate::syntax_tree::list_syntax_children;
use crate::typed_languages::facts::{FactId, NO_FACT, TypeAliasFact, TypeFact};

impl<'tree> KotlinReader<'_, 'tree> {
    /// Adds a class, an object or a companion with its supertypes and its properties.
    pub(super) fn enter_type(&mut self, type_node: Node<'tree>) {
        let container_id = self.fact_builder.current_type;
        let is_anonymous = type_node.kind() == "object_literal";

        // give an object expression no name. no code can name its type
        let type_name = if is_anonymous {
            NO_FACT
        } else {
            let Some(type_name) = to_declared_name(type_node, self.source_text, None) else {
                return;
            };
            self.fact_builder.intern(&type_name)
        };

        // read the supertypes and whether other files can name the type
        let supertype_ids = self.list_supertypes(type_node);
        let is_private = is_anonymous
            || has_modifier(type_node, self.source_text, "private")
            || is_type_private(&self.fact_builder, container_id);
        let type_fact = TypeFact {
            name: type_name,
            container: container_id,
            package_name: self.fact_builder.file_facts.package_name,
            supertypes: supertype_ids,
            annotations: self.list_annotations(type_node),
            is_private,
            is_companion: type_node.kind() == "companion_object",
            is_partial: false,
            is_constrained: false,
        };

        // open the type and add its properties before the walk reads its functions
        let type_id = self.fact_builder.enter_type(type_node, type_fact);
        self.add_constructor_properties(type_node, type_id);
        if let Some(body_node) = to_type_body(type_node) {
            self.add_properties(body_node, type_id);
            self.bind_companion_properties(body_node, type_id);
            self.add_own_function_names(body_node);
        }
    }

    /// Adds a type alias with the type that it stands for.
    pub(super) fn add_type_alias(&mut self, alias_node: Node<'_>) {
        let Some(alias_name) = to_declared_name(alias_node, self.source_text, None) else {
            return;
        };
        let written_type = self.read_optional_type(first_type_child(alias_node));
        let alias_name_id = self.fact_builder.intern(&alias_name);
        self.fact_builder.file_facts.type_aliases.push(TypeAliasFact {
            name: alias_name_id,
            written_type,
            is_private: has_modifier(alias_node, self.source_text, "private"),
            is_inside_namespace: false,
        });
    }

    /// Keeps the names of the functions that a body or the file declares directly.
    pub(super) fn add_own_function_names(&mut self, body_node: Node<'_>) {
        for function_node in list_syntax_children(body_node) {
            if function_node.kind() != "function_declaration" {
                continue;
            }

            // keep the name. a call of the name with no receiver stays in the file
            if let Some(name_node) = first_child_of_kind(function_node, "simple_identifier") {
                let function_name = self.fact_builder.intern(self.text(name_node));
                self.fact_builder.add_own_function_name(function_name);
            }
        }
    }

    /// Lists the written types that a declaration extends or implements.
    fn list_supertypes(&mut self, type_node: Node<'_>) -> Vec<FactId> {
        list_syntax_children(type_node)
            .into_iter()
            .filter(|specifier_node| specifier_node.kind() == "delegation_specifier")
            .map(|specifier_node| self.read_optional_type(find_supertype_node(specifier_node)))
            .collect()
    }
}

/// Finds the written type of one supertype. A supertype with arguments is a call of its constructor and holds the
/// type below the call.
fn find_supertype_node(specifier_node: Node<'_>) -> Option<Node<'_>> {
    first_type_child(specifier_node).or_else(|| {
        list_syntax_children(specifier_node)
            .into_iter()
            .find_map(first_type_child)
    })
}
