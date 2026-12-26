//! Reads the calls that configure a Ruby class: its mixins, its filters, its aliases and the methods that symbols
//! name.

use tree_sitter::Node;

use super::calls::CalledMethod;
use super::relations::is_relation_macro;
use super::{ChildReading, RubyReader};
use crate::untyped_languages::facts::{AttributeFact, AttributeTarget, EMPTY_LIST, Expression, FactId};

/// Lists the calls that the link step reads for the class around them.
const KEPT_MACROS: [&str; 5] = [
    "devise",
    "extend",
    "helper_method",
    "module_function",
    "with_collection_parameter",
];

/// Lists the calls that say nothing more once the walk has read their names and their blocks.
const READ_MACROS: [&str; 30] = [
    "attr_accessor",
    "attr_reader",
    "attr_writer",
    "class_methods",
    "concerning",
    "default_scope",
    "define_method",
    "define_singleton_method",
    "has_secure_password",
    "helper",
    "included",
    "layout",
    "prepended",
    "private",
    "private_class_method",
    "private_constant",
    "protected",
    "public",
    "public_class_method",
    "queue_as",
    "sidekiq_options",
    "skip_after_action",
    "skip_around_action",
    "skip_before_action",
    "undef_method",
    "validates",
    "validates_associated",
    "validates_presence_of",
    "validates_uniqueness_of",
    "with_options",
];

/// Lists the starts of the calls that run a method before or after a step of an object.
const CALLBACK_STARTS: [&str; 7] = [
    "before_",
    "after_",
    "around_",
    "prepend_before_",
    "prepend_after_",
    "append_before_",
    "append_after_",
];

/// Lists the other calls that name methods of an object.
const METHOD_NAMING_MACROS: [&str; 4] = ["helper_method", "rescue_from", "validate", "validates_each"];

/// Lists the options that name a method of an object.
const METHOD_OPTIONS: [&str; 3] = ["if", "unless", "with"];

/// Names the macro of RubyLLM that lets a model ask an AI model.
const CHAT_MACRO: &str = "acts_as_chat";

/// Names the module that the macro mixes in.
const CHAT_MODULE: &str = "RubyLLM::ActiveRecord::ChatMethods";

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Reads a call in the body of a class. Says whether the call says nothing more, so that it is no call of a class
    /// method of the project.
    pub(super) fn read_class_call(
        &mut self,
        call_node: Node<'tree>,
        called_method: &CalledMethod<'source, 'tree>,
    ) -> bool {
        let macro_name = called_method.method_name;
        let argument_list = called_method.argument_list;
        match macro_name {
            "include" | "prepend" => self.add_mixins(argument_list),
            "delegate" | "def_delegator" | "def_instance_delegator" | "def_delegators" | "def_instance_delegators" => {
                self.read_delegation(macro_name, argument_list);
            }
            "alias_method" => {
                if let [new_method_name, old_method_name] = *self.fact_builder.file_facts.list_values(argument_list) {
                    self.add_alias(new_method_name, old_method_name);
                }
            }
            "scope" => self.add_scope_class(argument_list),
            "enum" => self.add_enums(argument_list),
            _ if is_relation_macro(macro_name) && !self.is_in_serializer() => {
                self.add_relation(call_node, macro_name, argument_list);
            }
            _ if self.shows_members(macro_name, argument_list) => self.add_member_macro(called_method),
            _ if READ_MACROS.contains(&macro_name) => {}

            // call the methods that the macro names, and keep what the link step reads
            _ => {
                self.mix_in_library_module(macro_name);
                self.mark_delayed_method(called_method);
                let is_callback = is_callback_macro(macro_name);
                let names_methods = is_callback || METHOD_NAMING_MACROS.contains(&macro_name);
                if names_methods {
                    self.add_named_methods(called_method);
                }

                // keep a callback and the listed macros
                let is_kept = is_callback || KEPT_MACROS.contains(&macro_name);
                if is_kept {
                    self.add_type_attribute(macro_name, argument_list, called_method.to_call_line());
                }
                return is_kept || names_methods;
            }
        }

        // leave out the operation of a macro that is read
        true
    }

    /// Adds the modules that a class includes. The modules of a later call come before the ones of an earlier call.
    fn add_mixins(&mut self, argument_list: FactId) {
        let module_values = self.fact_builder.file_facts.list_values(argument_list).to_vec();
        let module_names: Vec<FactId> = module_values
            .into_iter()
            .map(|module_value| self.add_ancestor_name(module_value))
            .collect();
        self.add_module_names(module_names);
    }

    /// Adds the module that a macro of a gem mixes in, such as `acts_as_chat` of RubyLLM.
    pub(super) fn mix_in_library_module(&mut self, macro_name: &str) {
        if macro_name == CHAT_MACRO {
            let module_name = self.fact_builder.intern(CHAT_MODULE);
            self.add_module_names(vec![module_name]);
        }
    }

    /// Puts the names of modules in front of the ones that the innermost type has already.
    fn add_module_names(&mut self, module_names: Vec<FactId>) {
        let type_index = self.open_types.last().map(|open_type| open_type.type_id as usize);
        if let Some(type_fact) =
            type_index.and_then(|type_index| self.fact_builder.file_facts.types.get_mut(type_index))
        {
            type_fact.ancestor_names.splice(0..0, module_names);
        }
    }

    /// Writes down a call of each method that the arguments of a macro name.
    fn add_named_methods(&mut self, called_method: &CalledMethod<'source, 'tree>) {
        let argument_values = self
            .fact_builder
            .file_facts
            .list_values(called_method.argument_list)
            .to_vec();
        let own_object = self.share_own_object();

        // call the method behind each name
        for argument_value in argument_values {
            let file_facts = &self.fact_builder.file_facts;
            let method_value = match file_facts.expression(argument_value) {
                Expression::NamedArgument {
                    argument_name,
                    argument_value,
                } if METHOD_OPTIONS.contains(&self.fact_builder.name_text(argument_name)) => argument_value,
                _ => argument_value,
            };

            // take a name that the code writes as a symbol
            if let Expression::Text(method_name) = file_facts.expression(method_value) {
                self.add_named_call(own_object, method_name, EMPTY_LIST, called_method.to_call_line());
            }
        }
    }

    /// Reads `alias sum total`.
    pub(super) fn read_alias(&mut self, child_readings: &[ChildReading<'tree>]) {
        let [new_method_name, old_method_name] = child_readings else {
            return;
        };

        // read both names as texts
        let alias_names = [new_method_name, old_method_name].map(|child_reading| {
            let method_name = self.to_symbol_name(child_reading.node);
            let method_name = self.fact_builder.intern(method_name);
            self.fact_builder.share_expression(Expression::Text(method_name))
        });

        // add the new name with the old one
        self.add_alias(alias_names[0], alias_names[1]);
    }

    /// Adds the second name of a method as a method that calls the first one. In `class << self` both are class methods.
    fn add_alias(&mut self, new_method_name: FactId, old_method_name: FactId) {
        let (Some(new_method_name), Some(old_method_name)) =
            (self.to_known_name(new_method_name), self.to_known_name(old_method_name))
        else {
            return;
        };

        // call the first method on the class or on an object of it
        let own_value = self.share_method_owner();
        self.add_delegated_method(own_value, old_method_name, new_method_name);
    }

    /// Keeps a call that configures the type around it.
    pub(super) fn add_type_attribute(&mut self, macro_name: &'source str, argument_list: FactId, macro_line: u32) {
        let Some(type_id) = self.open_types.last().map(|open_type| open_type.type_id) else {
            return;
        };
        let class_name = self.fact_builder.intern(macro_name);
        self.fact_builder.file_facts.attributes.push(AttributeFact {
            class_name,
            argument_list,
            target: AttributeTarget::Type(type_id),
            line: macro_line,
        });
    }
}

/// Says whether a macro runs a method or a block before or after a step of an object.
pub(super) fn is_callback_macro(macro_name: &str) -> bool {
    CALLBACK_STARTS
        .iter()
        .any(|callback_start| macro_name.starts_with(callback_start))
}
