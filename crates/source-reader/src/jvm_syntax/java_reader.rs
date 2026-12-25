//! Reads a Java file's declarations and uses into facts.

// what the reader reads, one module for each kind of declaration or use
mod java_expressions;
mod java_fields;
mod java_functions;
mod java_lambdas;
mod java_loops;
mod java_types;
mod java_written_types;

use std::collections::HashSet;

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{OpenNode, SyntaxReader, read_syntax_tree};
use crate::jvm_syntax::symbols::first_child_of_kind;
use crate::language::SyntaxLanguage;
use crate::name_table::SharedNames;
use crate::syntax_tree::{list_syntax_children, to_text};
use crate::typed_languages::fact_builder::FactBuilder;
use crate::typed_languages::facts::{FileFacts, ImportFact, NO_FACT};
use crate::typed_languages::{strip_whitespace, to_line_id};

/// Reads one Java file.
struct JavaReader<'source, 'tree> {
    /// Builds the facts.
    fact_builder: FactBuilder<'source>,
    /// Holds the file's text.
    source_text: &'source str,
    /// Holds the open nodes around the walk's position, from the root down.
    open_ancestors: Vec<OpenNode<'tree>>,
    /// Holds the dotted names that can still be a package's name.
    package_paths: HashSet<usize>,
}

/// Reads a parsed Java file's declarations and uses.
pub fn read_java<'source>(
    root_node: Node<'_>,
    source_text: &'source str,
    jvm_names: &'source SharedNames,
) -> FileFacts {
    let mut java_reader = JavaReader {
        fact_builder: FactBuilder::new(SyntaxLanguage::Java, jvm_names),
        source_text,
        open_ancestors: Vec::new(),
        package_paths: HashSet::new(),
    };
    read_syntax_tree(&mut java_reader, root_node);
    java_reader.fact_builder.finish_facts()
}

impl<'source, 'tree> SyntaxReader<'source, 'tree> for JavaReader<'source, 'tree> {
    fn fact_builder(&mut self) -> &mut FactBuilder<'source> {
        &mut self.fact_builder
    }

    fn open_ancestors(&mut self) -> &mut Vec<OpenNode<'tree>> {
        &mut self.open_ancestors
    }

    fn enter(&mut self, node: Node<'tree>, node_kind: &str) {
        match node_kind {
            // keep the package's name without the spaces that a file can write in it
            "package_declaration" => {
                if let Some(name_node) = list_syntax_children(node).into_iter().last() {
                    let package_name = strip_whitespace(self.text(name_node));
                    self.fact_builder.file_facts.package_name = self.fact_builder.intern(&package_name);
                }
            }
            "import_declaration" => self.add_import(node),
            "class_declaration"
            | "interface_declaration"
            | "enum_declaration"
            | "record_declaration"
            | "annotation_type_declaration" => self.enter_type(node),
            "class_body" => self.enter_anonymous_type(node),
            "method_declaration" | "constructor_declaration" | "compact_constructor_declaration" => {
                self.enter_function(node);
            }
            "lambda_expression" => self.enter_lambda(node),
            "enhanced_for_statement" | "for_statement" | "while_statement" | "do_statement" => self.enter_loop(node),
            "block" | "catch_clause" | "try_with_resources_statement" | "switch_block" => {
                self.fact_builder.enter_scope(node);
            }
            "type_identifier" | "scoped_type_identifier" => self.add_type_use(node),
            "marker_annotation" | "annotation" | "method_reference" => self.add_named_type_use(node),
            _ => {}
        }
    }

    fn leave(&mut self, node: Node<'tree>, node_kind: &str) {
        match node_kind {
            "method_invocation" => self.leave_call(node),
            "object_creation_expression" => self.leave_construction(node),
            "field_access" => self.leave_field_access(node),
            "binary_expression" => self.leave_binary(node),
            "cast_expression" => self.leave_cast(node),
            "array_access" => self.leave_array_access(node),
            "local_variable_declaration" => self.declare_locals(node),
            "field_declaration" | "constant_declaration" => self.finish_fields(node),
            "resource" | "catch_formal_parameter" => self.declare_resource(node),
            "assignment_expression" => self.read_assignment(node),
            _ => {}
        }

        // read a node that is the collection or the first part of the loop around it
        self.bind_loop_variable(node);
        self.leave_loop_start(node);
    }
}

impl<'source> JavaReader<'source, '_> {
    /// Returns a node's text.
    fn text(&self, node: Node<'_>) -> &'source str {
        to_text(node, self.source_text)
    }

    /// Adds an import with its package, its star and its `static` keyword.
    fn add_import(&mut self, import_node: Node<'_>) {
        let Some(name_node) = list_syntax_children(import_node)
            .into_iter()
            .find(|child_node| matches!(child_node.kind(), "scoped_identifier" | "identifier"))
        else {
            return;
        };

        // add the import under the dotted name that the file writes
        let import_name = self.fact_builder.intern(&strip_whitespace(self.text(name_node)));
        self.fact_builder.file_facts.imports.push(ImportFact {
            name: import_name,
            alias: NO_FACT,
            is_wildcard: first_child_of_kind(import_node, "asterisk").is_some(),
            is_static: first_child_of_kind(import_node, "static").is_some(),
            is_global: false,
            is_inside_namespace: false,
            line: to_line_id(import_node),
        });
    }
}
