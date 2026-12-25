//! Reads the attributes of a C# file, such as `[HttpGet("visits")]`.

use super::{CSharpReader, OpenNode};
use crate::csharp_syntax::ATTRIBUTE_ENDING;
use crate::csharp_syntax::csharp_reader::declarations::is_type_declaration;
use crate::csharp_syntax::csharp_reader::written_types::to_name_with_type_count;
use crate::csharp_syntax::name_roles::{JOB_ATTRIBUTE, ROUTE_ATTRIBUTE};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind};
use crate::syntax_tree::to_line;
use crate::typed_languages::facts::{AnnotationFact, FetchMode, NO_FACT};
use crate::typed_languages::{strip_whitespace, to_line_id};

impl<'tree> CSharpReader<'_, 'tree, '_> {
    /// Reads an attribute and gives it to the type, the function or the property that it stands on. An attribute of a
    /// parameter belongs to the function, because a trigger such as `[QueueTrigger("orders")]` starts the function.
    pub(super) fn read_attribute(&mut self, open_node: &OpenNode<'tree>) {
        let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) else {
            return;
        };
        let (written_name, _) = self.read_generic_name(name_child.node);

        // write the ending of the class name out
        let attribute_name = strip_whitespace(written_name);
        let class_name = if attribute_name.ends_with(ATTRIBUTE_ENDING) {
            attribute_name.clone()
        } else {
            format!("{attribute_name}{ATTRIBUTE_ENDING}")
        };

        // the number of its type parameters stands after the ending, as in ``ColumnAttribute`1`` for `[Column<int>]`
        let name_with_type_count = to_name_with_type_count(self.node_text(name_child.node));
        let parameter_count = name_with_type_count.strip_prefix(&attribute_name).unwrap_or_default();
        self.fact_builder
            .add_type_use(&format!("{class_name}{parameter_count}"), name_child.node);

        // take the name with no namespace before it and no ending
        let own_name = attribute_name.rsplit('.').next().unwrap_or(&attribute_name);
        let own_name = own_name.strip_suffix(ATTRIBUTE_ENDING).unwrap_or(own_name);
        let attribute_name_id = self.fact_builder.intern(own_name);

        // mark the line of a route or a job for the map
        let attribute_line = to_line(name_child.node);
        let name_roles = self.reader_input.name_roles;
        if name_roles.has_mark(attribute_name_id, ROUTE_ATTRIBUTE) {
            self.map_lines.routes.push(attribute_line);
        }
        if name_roles.has_mark(attribute_name_id, JOB_ATTRIBUTE) {
            self.map_lines.jobs.push(attribute_line);
        }

        // find the declaration that the attribute stands on. it opens before the brackets of the attribute
        let annotation_fact = AnnotationFact {
            name: attribute_name_id,
            line: to_line_id(name_child.node),
            literal_id: NO_FACT,
            fetch_mode: FetchMode::Unset,
            has_join_fetch: false,
        };
        let mut outer_nodes = self.open_nodes.iter().rev();
        let owner_node = outer_nodes.find(|outer_node| {
            !matches!(
                outer_node.kind,
                CSharpKind::AttributeList | CSharpKind::Parameter | CSharpKind::ParameterList
            )
        });
        let Some(owner_kind) = owner_node.map(|owner_node| owner_node.kind) else {
            return;
        };

        // give the attribute to the open type, to the open function or to the property that ends after it
        let file_facts = &mut self.fact_builder.file_facts;
        if is_type_declaration(owner_kind) {
            let type_fact = file_facts.types.get_mut(self.fact_builder.current_type as usize);
            type_fact
                .into_iter()
                .for_each(|type_fact| type_fact.annotations.push(annotation_fact));
        } else if matches!(owner_kind, CSharpKind::Method | CSharpKind::LocalFunction) {
            // add it to the function around the walk's position
            let function_fact = file_facts
                .functions
                .get_mut(self.fact_builder.current_function as usize);
            function_fact
                .into_iter()
                .for_each(|function_fact| function_fact.annotations.push(annotation_fact));
        } else if owner_kind == CSharpKind::Property {
            // keep it until the walk leaves the property
            self.has_relation_attribute |= self.reader_input.name_roles.is_relation_attribute(&class_name);
            if self.is_security() {
                self.property_attributes.push(annotation_fact);
            }
        }
    }
}
