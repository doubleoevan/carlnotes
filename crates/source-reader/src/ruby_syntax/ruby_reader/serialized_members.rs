//! Reads the macros by which a serializer shows the members of its row, such as `attributes :id, :title`. Each macro gets
//! a call of the method behind each name.

use super::RubyReader;
use super::calls::CalledMethod;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId};

/// Lists the macros that show one member, which the first argument names.
const MEMBER_MACROS: [&str; 8] = [
    "association",
    "attribute",
    "belongs_to",
    "field",
    "has_many",
    "has_one",
    "many",
    "one",
];

/// Lists the macros that show a member for each of their names.
const MEMBER_LIST_MACROS: [&str; 3] = ["attributes", "expose", "fields"];

/// Names the macro of a GraphQL resolver that declares the type of what its method returns.
const RESOLVER_MACRO: &str = "type";

/// Names the method of a GraphQL resolver that returns its value.
const RESOLVING_METHOD: &str = "resolve";

/// Lists the options that name the method of a member.
const MEMBER_METHOD_OPTIONS: [&str; 2] = ["method", "resolver_method"];

/// Lists the options that take the value of a member from elsewhere, such as a loader that reads the rows of many
/// objects at once.
const MEMBER_SOURCE_OPTIONS: [&str; 13] = [
    "dataload",
    "dig",
    "extensions",
    "extractor",
    "hash_key",
    "id_method_name",
    "object_method_name",
    "preload",
    "resolve_batch",
    "resolve_each",
    "resolve_static",
    "resolver",
    "source",
];

/// Ends the name of a serializer.
const SERIALIZER_END: &str = "Serializer";

/// Ends the name of a serializer of Alba and the name of its parent. One such name is not enough, because a model can
/// have it too.
const RESOURCE_END: &str = "Resource";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Writes down a macro with a call of the method behind each member that it shows.
    pub(super) fn add_member_macro(&mut self, called_method: &CalledMethod<'source, 'tree>) {
        let macro_name = called_method.method_name;
        let argument_list = called_method.argument_list;
        let mut macro_arguments = self.fact_builder.file_facts.list_values(argument_list).to_vec();

        // put the call of a resolver's method in front of the type that it returns
        if macro_name == RESOLVER_MACRO {
            let resolving_method = self.fact_builder.intern(RESOLVING_METHOD);
            macro_arguments.insert(0, self.share_member_call(resolving_method));
        } else if !self.has_other_member_source(&macro_arguments) {
            let named_method = self.find_named_method(&macro_arguments);
            let name_count = match MEMBER_LIST_MACROS.contains(&macro_name) {
                true => macro_arguments.len(),
                false => 1,
            };

            // replace each name by the call of its method
            for macro_argument in macro_arguments.iter_mut().take(name_count) {
                if let Expression::Text(member_name) = self.fact_builder.file_facts.expression(*macro_argument) {
                    *macro_argument = self.share_member_call(named_method.unwrap_or(member_name));
                }
            }
        }

        // call the macro with these arguments
        let argument_list = self.fact_builder.file_facts.add_list(&macro_arguments);
        self.add_own_method_call(called_method.name_node, macro_name, argument_list);
    }

    /// Says whether the arguments of a macro can name members. The type of a resolver is a class or a list of one.
    pub(super) fn shows_members(&self, macro_name: &str, argument_list: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let first_argument = file_facts.list_values(argument_list).first();
        first_argument.is_some_and(|first_argument| {
            let names_resolver_type = matches!(
                file_facts.expression(*first_argument),
                Expression::ConstantName { .. } | Expression::Array(_) | Expression::Call { .. }
            );
            is_member_macro(macro_name) || macro_name == RESOLVER_MACRO && names_resolver_type
        })
    }

    /// Says whether the type around the code is a serializer by its name or by the name of a parent, so that `has_many`
    /// shows rows and declares no relation.
    pub(super) fn is_in_serializer(&self) -> bool {
        let Some(open_type) = self.open_types.last() else {
            return false;
        };
        let type_fact = self.fact_builder.file_facts.types.get(open_type.type_id as usize);
        let ancestor_names = type_fact.map_or(&[][..], |type_fact| &type_fact.ancestor_names);

        // compare the ends of the names
        let has_ancestor = |name_end: &str| {
            let mut ancestor_names = ancestor_names.iter();
            ancestor_names.any(|ancestor_name| self.fact_builder.name_text(*ancestor_name).ends_with(name_end))
        };
        open_type.name.ends_with(SERIALIZER_END)
            || has_ancestor(SERIALIZER_END)
            || open_type.name.ends_with(RESOURCE_END) && has_ancestor(RESOURCE_END)
    }

    /// Returns the call of a method of the serializer. The link step looks for the method in the serializer first and
    /// then in its row.
    fn share_member_call(&mut self, member_name: FactId) -> FactId {
        let own_object = self.share_own_object();
        self.fact_builder.share_expression(Expression::Call {
            object_value: own_object,
            method_name: member_name,
            argument_list: EMPTY_LIST,
        })
    }

    /// Says whether a member gets its value from a block or from an option, so that no method of its name runs. A block
    /// after the type of a GraphQL field declares its arguments.
    fn has_other_member_source(&self, macro_arguments: &[FactId]) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let is_named_argument = |argument_value: &FactId| {
            matches!(file_facts.expression(*argument_value), Expression::NamedArgument { .. })
        };

        // look for a block with nothing but options before it. a block that only groups members has no value
        let later_arguments = macro_arguments.get(1..).unwrap_or_default();
        let has_block = later_arguments
            .split_last()
            .is_some_and(|(last_argument, macro_options)| {
                let is_block = matches!(
                    file_facts.expression(*last_argument),
                    Expression::Closure(_) | Expression::Constant | Expression::Unknown
                );
                is_block && macro_options.iter().all(is_named_argument)
            });

        // an option can name the source too
        has_block
            || self
                .find_option_value(later_arguments, &MEMBER_SOURCE_OPTIONS)
                .is_some()
    }

    /// Finds the method that an option names for a member, as in `field :late, Boolean, method: :late?`.
    fn find_named_method(&self, macro_arguments: &[FactId]) -> Option<FactId> {
        let option_value = self.find_option_value(macro_arguments, &MEMBER_METHOD_OPTIONS)?;
        match self.fact_builder.file_facts.expression(option_value) {
            Expression::Text(method_name) => Some(method_name),
            _ => None,
        }
    }
}

/// Says whether a macro shows members by their names.
pub(super) fn is_member_macro(macro_name: &str) -> bool {
    MEMBER_MACROS.contains(&macro_name) || MEMBER_LIST_MACROS.contains(&macro_name)
}
