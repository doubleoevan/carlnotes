//! Reads the relations that a Ruby model declares. Each one becomes a method that returns the rows of another model.

use tree_sitter::Node;

use super::RubyReader;
use super::declared_types::SCOPE_SEPARATOR;
use super::names::TOP_LEVEL_SIGN;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::relation_names::{MODULE_SEPARATOR, RelationSize, to_class_name};
use crate::syntax_tree::list_syntax_children;
use crate::untyped_languages::facts::{DeclaredType, Expression, FactId, NO_FACT, UNKNOWN_EXPRESSION};

/// Lists the calls that declare a relation, each with the number of its rows. The first ones are Rails' own, then come
/// Mongoid's and Sequel's.
const RELATION_MACROS: [(&str, RelationSize); 14] = [
    ("belongs_to", RelationSize::One),
    ("has_many", RelationSize::Many),
    ("has_one", RelationSize::One),
    ("has_and_belongs_to_many", RelationSize::Many),
    ("has_one_attached", RelationSize::One),
    ("has_many_attached", RelationSize::Many),
    ("has_rich_text", RelationSize::One),
    ("embedded_in", RelationSize::One),
    ("embeds_many", RelationSize::Many),
    ("embeds_one", RelationSize::One),
    ("many_to_many", RelationSize::Many),
    ("many_to_one", RelationSize::One),
    ("one_to_many", RelationSize::Many),
    ("one_to_one", RelationSize::One),
];

/// Lists the relations whose rows belong to the framework.
const FRAMEWORK_RELATIONS: [&str; 3] = ["has_one_attached", "has_many_attached", "has_rich_text"];

/// Lists the options that name the class of a relation. `source_type` names it for rows that can belong to any class.
const RELATION_CLASS_OPTIONS: [&str; 3] = ["class_name", "class", "source_type"];

/// Names the option that takes the class of a relation from another relation's name.
const RELATION_SOURCE_OPTION: &str = "source";

/// Names the option of a relation whose rows can belong to any class.
const ANY_CLASS_OPTION: &str = "polymorphic";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Adds the method that a relation gives its model. The method calls the macro with the class of the rows.
    pub(super) fn add_relation(&mut self, call_node: Node<'tree>, macro_name: &'source str, argument_list: FactId) {
        let first_argument = self.fact_builder.file_facts.list_values(argument_list).first();
        let Some(relation_name) = first_argument.and_then(|name_value| self.to_known_name(*name_value)) else {
            return;
        };

        // name the class first and keep the scope of the relation, which can load others and limit the rows
        let written_name = self.fact_builder.name_text(relation_name).to_owned();
        let mut kept_arguments = vec![self.read_related_class(call_node, macro_name, &written_name)];
        kept_arguments.extend(self.list_relation_options(argument_list));

        // return the rows from a method with the relation's name
        let relation_value = Expression::Call {
            object_value: self.share_own_object(),
            method_name: self.fact_builder.intern(macro_name),
            argument_list: self.fact_builder.file_facts.add_list(&kept_arguments),
        };
        let relation_value = self.fact_builder.add_expression(relation_value);
        self.fact_builder.set_closure_call(argument_list, relation_value);
        let function_id = self.add_function(relation_name, DeclaredType::NONE);
        self.fact_builder.add_returned_value(function_id, relation_value);
    }

    /// Gives the options of a `with_options` to the relations in its block.
    pub(super) fn share_options(&mut self) {
        let Some(call_node) = self.open_nodes.last() else {
            return;
        };

        // keep the options for the calls in the block
        let call_children = self.child_readings[call_node.first_child_index..].to_vec();
        let argument_list = self.read_arguments(&call_children);
        let shared_options = self.list_relation_options(argument_list);
        self.code_context.shared_options = self.fact_builder.file_facts.add_list(&shared_options);
    }

    /// Lists the scope and the options among the arguments of a macro, and then the options that the blocks around it
    /// share.
    fn list_relation_options(&self, argument_list: FactId) -> Vec<FactId> {
        let file_facts = &self.fact_builder.file_facts;
        let is_relation_option = |argument_value: &FactId| {
            matches!(
                file_facts.expression(*argument_value),
                Expression::Closure(_) | Expression::NamedArgument { .. }
            )
        };

        // list the options of the macro first, because they win over the shared ones
        [argument_list, self.code_context.shared_options]
            .iter()
            .flat_map(|option_list| file_facts.list_values(*option_list))
            .copied()
            .filter(is_relation_option)
            .collect()
    }

    /// Returns the class of a relation's rows: the one that an option names, or the one that the relation is named
    /// after. A relation to rows of any class has none.
    pub(super) fn read_related_class(
        &mut self,
        call_node: Node<'tree>,
        macro_name: &str,
        relation_name: &str,
    ) -> FactId {
        let has_no_class = FRAMEWORK_RELATIONS.contains(&macro_name)
            || self.find_written_option(call_node, ANY_CLASS_OPTION).is_some()
            || self.find_shared_option(&[ANY_CLASS_OPTION]).is_some();
        if has_no_class {
            return UNKNOWN_EXPRESSION;
        }

        // take the class that the code writes
        let mut class_options = RELATION_CLASS_OPTIONS.iter();
        let class_node = class_options.find_map(|class_option| self.find_written_option(call_node, class_option));
        if let Some(class_node) = class_node {
            return self.read_named_class(class_node);
        }

        // take the class that a block around the relation shares
        if let Some(class_value) = self.find_shared_option(&RELATION_CLASS_OPTIONS) {
            let class_name = self.to_known_name(class_value);
            return match class_name.map(|class_name| self.fact_builder.name_text(class_name).to_owned()) {
                Some(class_name) => self.add_related_class(&class_name),
                None => class_value,
            };
        }

        // make a class name of the relation's name or of the one that `source` names
        let source_name = match self.find_written_option(call_node, RELATION_SOURCE_OPTION) {
            Some(source_node) => self.to_literal_name(source_node),
            None => self
                .find_shared_option(&[RELATION_SOURCE_OPTION])
                .and_then(|source_value| self.to_known_name(source_value))
                .map(|source_name| self.fact_builder.name_text(source_name)),
        };

        // read how many rows the relation has
        let mut relation_macros = RELATION_MACROS.iter();
        let relation_size = relation_macros
            .find(|(known_name, _)| *known_name == macro_name)
            .map_or(RelationSize::One, |(_, relation_size)| *relation_size);
        let class_name = to_class_name(source_name.unwrap_or(relation_name), relation_size);
        self.add_related_class(&class_name)
    }

    /// Returns the class that an option such as `class_name: "Billing::Invoice"` or `class: Invoice` names.
    fn read_named_class(&mut self, class_node: Node<'tree>) -> FactId {
        if let Some(class_name) = self.to_literal_name(class_node) {
            return self.add_related_class(class_name);
        }

        // read `Invoice.name` as the class before the dot
        let constant_node = match to_ruby_kind(class_node) {
            RubyKind::Call => to_field(class_node, RUBY_FIELDS.receiver),
            _ => Some(class_node),
        };
        constant_node
            .filter(|constant_node| {
                matches!(
                    to_ruby_kind(*constant_node),
                    RubyKind::Constant | RubyKind::ScopedConstant
                )
            })
            .map_or(UNKNOWN_EXPRESSION, |constant_node| {
                self.read_constant_name(self.node_text(constant_node))
            })
    }

    /// Returns the class that Rails finds for a name in the class of the relation: first inside the class itself, then
    /// inside each class and module around it.
    fn add_related_class(&mut self, class_name: &str) -> FactId {
        let (class_name, is_top_level_name) = match class_name.strip_prefix(TOP_LEVEL_SIGN) {
            Some(full_name) => (full_name, true),
            None => (class_name, false),
        };
        let type_index = self.open_types.last().map(|open_type| open_type.type_id as usize);
        let type_fact = type_index
            .filter(|_| !is_top_level_name)
            .and_then(|type_index| self.fact_builder.file_facts.types.get(type_index));

        // search from the types around the code and from the class itself
        let class_scopes = type_fact.map(|type_fact| {
            let type_name = self.fact_builder.name_text(type_fact.name);
            type_name.replace(MODULE_SEPARATOR, &SCOPE_SEPARATOR.to_string())
        });

        // let the link step look the class up like a constant that the code writes
        let namespace_name = class_scopes.map_or(NO_FACT, |class_scopes| self.fact_builder.intern(class_scopes));
        let constant_name = self.fact_builder.intern(class_name.to_owned());
        self.fact_builder.share_expression(Expression::ConstantName {
            constant_name,
            namespace_name,
        })
    }

    /// Finds the value of an option that a block around the relation shares.
    fn find_shared_option(&self, option_names: &[&str]) -> Option<FactId> {
        let shared_options = self
            .fact_builder
            .file_facts
            .list_values(self.code_context.shared_options);
        self.find_option_value(shared_options, option_names)
    }

    /// Finds the value of an option in the code of a call, such as `class_name: "Bike"`. The code of a scope before the
    /// option needs it too.
    fn find_written_option(&self, call_node: Node<'tree>, option_name: &str) -> Option<Node<'tree>> {
        let argument_nodes = to_field(call_node, RUBY_FIELDS.arguments).map(list_syntax_children)?;

        // compare the key of each argument
        let has_option_name = |argument_node: &Node<'tree>| {
            let key_node = to_field(*argument_node, RUBY_FIELDS.key);
            key_node.and_then(|key_node| self.to_literal_name(key_node)) == Some(option_name)
        };
        to_field(argument_nodes.into_iter().find(has_option_name)?, RUBY_FIELDS.value)
    }
}

/// Says whether a call declares a relation.
pub(super) fn is_relation_macro(macro_name: &str) -> bool {
    RELATION_MACROS
        .iter()
        .any(|(relation_macro, _)| *relation_macro == macro_name)
}
