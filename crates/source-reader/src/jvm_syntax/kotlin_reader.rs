//! Reads a Kotlin file's declarations and uses into facts.

// what the reader reads, one module for each kind of declaration or use
mod kotlin_expressions;
mod kotlin_functions;
mod kotlin_lambdas;
mod kotlin_loops;
mod kotlin_properties;
mod kotlin_types;
mod kotlin_written_types;

use std::collections::HashSet;

use tree_sitter::Node;

use crate::jvm_syntax::both_readers::{OpenNode, SyntaxReader, read_syntax_tree};
use crate::jvm_syntax::find_literal_text;
use crate::jvm_syntax::symbols::first_child_of_kind;
use crate::language::SyntaxLanguage;
use crate::name_table::SharedNames;
use crate::syntax_tree::{list_syntax_children, to_text};
use crate::typed_languages::fact_builder::FactBuilder;
use crate::typed_languages::facts::{FileFacts, ImportFact, NO_FACT};
use crate::typed_languages::{strip_whitespace, to_line_id};

/// Reads one Kotlin file.
struct KotlinReader<'source, 'tree> {
    /// Builds the facts.
    fact_builder: FactBuilder<'source>,
    /// Holds the file's text.
    source_text: &'source str,
    /// Holds the open nodes around the walk's position, from the root down.
    open_ancestors: Vec<OpenNode<'tree>>,
    /// Holds the dotted names that can still be a package's name.
    package_paths: HashSet<usize>,
    /// Counts the kept calls on a receiver with no known type.
    untyped_call_count: usize,
}

/// Reads a parsed Kotlin file's declarations and uses.
pub fn read_kotlin<'source>(
    root_node: Node<'_>,
    source_text: &'source str,
    jvm_names: &'source SharedNames,
) -> FileFacts {
    let mut kotlin_reader = KotlinReader {
        fact_builder: FactBuilder::new(SyntaxLanguage::Kotlin, jvm_names),
        source_text,
        open_ancestors: Vec::new(),
        package_paths: HashSet::new(),
        untyped_call_count: 0,
    };
    read_syntax_tree(&mut kotlin_reader, root_node);
    kotlin_reader.fact_builder.finish_facts()
}

impl<'source, 'tree> SyntaxReader<'source, 'tree> for KotlinReader<'source, 'tree> {
    fn fact_builder(&mut self) -> &mut FactBuilder<'source> {
        &mut self.fact_builder
    }

    fn open_ancestors(&mut self) -> &mut Vec<OpenNode<'tree>> {
        &mut self.open_ancestors
    }

    fn enter(&mut self, node: Node<'tree>, node_kind: &str) {
        match node_kind {
            // add the file's properties and the names of its functions before the walk reads the functions
            "source_file" => {
                self.add_properties(node, NO_FACT);
                self.add_own_function_names(node);
            }
            // keep the name that `@file:JvmName` gives the file's facade class
            "file_annotation" if self.text(node).contains("JvmName") => {
                if let Some(facade_name) = find_literal_text(node, self.source_text) {
                    self.fact_builder.file_facts.facade_name = self.fact_builder.intern(facade_name);
                }
            }
            // keep the package's name without the spaces that a file can write in it
            "package_header" => {
                if let Some(name_node) = first_child_of_kind(node, "identifier") {
                    let package_name = strip_whitespace(self.text(name_node));
                    self.fact_builder.file_facts.package_name = self.fact_builder.intern(&package_name);
                }
            }
            "import_header" => self.add_import(node),
            "type_alias" => self.add_type_alias(node),
            "class_declaration" | "object_declaration" | "companion_object" | "object_literal" => {
                self.enter_type(node);
            }
            "function_declaration" | "secondary_constructor" | "anonymous_function" => self.enter_function(node),
            "lambda_literal" => self.enter_lambda(node),
            "for_statement" | "while_statement" | "do_while_statement" => self.enter_loop(node),
            "catch_block" => self.enter_catch(node),
            "function_body"
            | "control_structure_body"
            | "finally_block"
            | "when_entry"
            | "anonymous_initializer"
            | "getter"
            | "setter" => self.fact_builder.enter_scope(node),
            "user_type" => self.add_type_use(node),
            _ => {}
        }
    }

    fn leave(&mut self, node: Node<'tree>, node_kind: &str) {
        match node_kind {
            "call_expression" => self.leave_call(node),
            "navigation_expression" => self.leave_navigation(node),
            "additive_expression" => self.leave_additive(node),
            "string_literal" => self.leave_template(node),
            "as_expression" => self.leave_cast(node),
            "indexing_expression" | "elvis_expression" => self.leave_first_value(node),
            "property_declaration" => self.leave_property(node),
            "assignment" => self.read_assignment(node),
            _ => {}
        }

        // read a node that is the collection of the loop around it
        self.bind_loop_variable(node);
    }
}

impl<'source> KotlinReader<'source, '_> {
    /// Returns a node's text.
    fn text(&self, node: Node<'_>) -> &'source str {
        to_text(node, self.source_text)
    }

    /// Says whether the node at the walk's position is a member of a type or a top-level declaration of the file.
    fn is_member_or_top_level(&self) -> bool {
        self.open_ancestors
            .last()
            .is_some_and(|parent_node| matches!(parent_node.kind, "source_file" | "class_body" | "enum_class_body"))
    }

    /// Adds an import with its alias or its star.
    fn add_import(&mut self, import_node: Node<'_>) {
        let Some(name_node) = first_child_of_kind(import_node, "identifier") else {
            return;
        };

        // add the import with its alias, the name after `as`
        let alias_name = first_child_of_kind(import_node, "import_alias")
            .and_then(|alias_node| list_syntax_children(alias_node).into_iter().last())
            .map_or(NO_FACT, |alias_node| self.fact_builder.intern(self.text(alias_node)));
        let import_name = self.fact_builder.intern(&strip_whitespace(self.text(name_node)));
        self.fact_builder.file_facts.imports.push(ImportFact {
            name: import_name,
            alias: alias_name,
            is_wildcard: first_child_of_kind(import_node, "wildcard_import").is_some(),
            is_static: false,
            is_global: false,
            is_inside_namespace: false,
            line: to_line_id(import_node),
        });
    }
}
