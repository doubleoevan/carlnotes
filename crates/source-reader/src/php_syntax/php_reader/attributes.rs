//! Reads the attributes of a PHP file and the annotations that older code writes in comments in their place.

use tree_sitter::Node;

use super::declarations::is_name_kind;
use super::{ChildReading, PhpReader};
use crate::leading_comments::LeadingComments;
use crate::php_syntax::doc_comments::{DocAnnotation, find_annotation_value, read_doc_tags, to_first_annotation_text};
use crate::php_syntax::node_kinds::PhpKind;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::read_result::to_line_number;
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, EMPTY_LIST, Expression, FactId, NO_FACT};
use crate::untyped_languages::name_words::to_last_part;

/// Lists the attributes and the annotations that a check or a link reads, by the last part of their names.
const READ_ATTRIBUTES: [&str; 13] = [
    "OneToMany",
    "ManyToOne",
    "ManyToMany",
    "OneToOne",
    "Entity",
    "Route",
    "Template",
    "AsMessageHandler",
    "AsCronTask",
    "AsPeriodicTask",
    "AsCommand",
    "Scope",
    "UseResource",
];

/// Lists the named values of an annotation that a link reads.
const ANNOTATION_VALUE_NAMES: [&str; 3] = ["targetEntity", "repositoryClass", "fetch"];

/// Marks the property that follows an attribute. The walk writes down its index after the attribute.
pub(super) const NEXT_PROPERTY: AttributeTarget = AttributeTarget::Property(NO_FACT);

impl<'source, 'tree> PhpReader<'source, 'tree> {
    /// Reads an attribute for the declaration that it stands before.
    pub(super) fn read_attribute(&mut self, attribute_node: Node<'tree>, child_readings: &[ChildReading<'tree>]) {
        let Some(name_child) = child_readings
            .first()
            .filter(|child_reading| is_name_kind(child_reading.kind))
        else {
            return;
        };

        // list the attribute's class among the classes that the file names
        let class_name = self.intern_class(self.node_text(name_child.node));
        self.fact_builder.add_class_name(class_name);

        // find the declaration. the attribute's group and its list stand before it
        let declaration_kind = self.open_nodes.iter().rev().nth(2).map(|open_node| open_node.kind);
        let attribute_target = match declaration_kind {
            Some(PhpKind::Class | PhpKind::Interface | PhpKind::Trait | PhpKind::Enum | PhpKind::AnonymousClass) => {
                AttributeTarget::Type(self.current_type())
            }
            Some(PhpKind::Method | PhpKind::Function) => AttributeTarget::Function(self.fact_builder.current_function),
            Some(PhpKind::Properties | PhpKind::PromotedParameter) => NEXT_PROPERTY,
            _ => return,
        };

        // keep the attributes that a check or a link reads
        if READ_ATTRIBUTES.contains(&to_last_part(self.fact_builder.name_text(class_name))) {
            let arguments_child = child_readings
                .iter()
                .find(|child_reading| child_reading.kind == PhpKind::Arguments);
            self.fact_builder.file_facts.attributes.push(AttributeFact {
                class_name,
                argument_list: arguments_child.map_or(EMPTY_LIST, |child_reading| child_reading.value),
                target: attribute_target,
                line: to_line_number(to_line(attribute_node)),
            });
        }
    }

    /// Writes down the annotations of a declaration's comment as attributes.
    pub(super) fn read_annotations(&mut self, attribute_target: AttributeTarget, leading_comments: &LeadingComments) {
        let doc_tags = read_doc_tags(leading_comments.to_doc_comment(self.source_text));
        let comment_line = leading_comments.last_comment_start_line(self.source_text);

        // keep the ones that a check or a link reads
        for doc_annotation in &doc_tags.annotations {
            if READ_ATTRIBUTES.contains(&to_last_part(doc_annotation.name)) {
                self.add_annotation(attribute_target, doc_annotation, comment_line);
            }
        }
    }

    /// Writes down one annotation at its own line.
    fn add_annotation(
        &mut self,
        attribute_target: AttributeTarget,
        doc_annotation: &DocAnnotation<'source>,
        comment_line: usize,
    ) {
        // take the text that the annotation starts with
        let mut argument_values = Vec::new();
        if let Some(first_text) = to_first_annotation_text(doc_annotation.argument_text) {
            argument_values.push(self.fact_builder.add_text(first_text));
        }

        // take the named values
        for value_name in ANNOTATION_VALUE_NAMES {
            if let Some(value_text) = find_annotation_value(doc_annotation.argument_text, value_name) {
                let annotation_value = self.read_annotation_value(value_text);
                let value_name = self.fact_builder.intern(value_name);
                argument_values.push(self.fact_builder.add_expression(Expression::NamedArgument {
                    argument_name: value_name,
                    argument_value: annotation_value,
                }));
            }
        }

        // write down the annotation as an attribute
        let attribute_fact = AttributeFact {
            class_name: self.intern_class(doc_annotation.name),
            argument_list: self.fact_builder.file_facts.add_list(&argument_values),
            target: attribute_target,
            line: to_line_number(comment_line + doc_annotation.earlier_line_count),
        };
        self.fact_builder.file_facts.attributes.push(attribute_fact);
    }

    /// Reads a value of an annotation. Doctrine takes a short class name from the entity's own namespace.
    fn read_annotation_value(&mut self, value_text: &'source str) -> FactId {
        // keep a word in capital letters, such as `EAGER`, as a text. it names no class
        let is_capital_or_underscore =
            |text_character: char| text_character.is_ascii_uppercase() || text_character == '_';
        if value_text.chars().all(is_capital_or_underscore) {
            return self.fact_builder.add_text(value_text);
        }

        // resolve a class that the code writes. a text with a separator holds the full name
        let class_name = match value_text.strip_suffix("::class") {
            Some(written_name) => self.intern_class(written_name),
            None if value_text.contains(NAME_SEPARATOR) => {
                self.fact_builder.intern(value_text.trim_start_matches(NAME_SEPARATOR))
            }
            // look for a short name in the namespace around the entity
            None => {
                let full_name = self.written_names.to_declared_name(value_text);
                self.fact_builder.intern(full_name)
            }
        };

        // name the class as `Item::class` does
        self.fact_builder.share_expression(Expression::ClassName(class_name))
    }
}
