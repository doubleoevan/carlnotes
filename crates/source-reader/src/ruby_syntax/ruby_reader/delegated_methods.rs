//! Reads the methods that a Ruby class passes on to another object, as `delegate :email, to: :customer` does.

use super::RubyReader;
use crate::untyped_languages::facts::{DeclaredType, EMPTY_LIST, Expression, FactId, TRUE_TEXT};

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Adds each method that a macro passes on. The new method calls a method of the other object.
    pub(super) fn read_delegation(&mut self, macro_name: &str, argument_list: FactId) {
        let argument_values = self.fact_builder.file_facts.list_values(argument_list).to_vec();
        let method_names: Vec<FactId> = argument_values
            .iter()
            .filter_map(|argument_value| self.to_known_name(*argument_value))
            .collect();

        // read `def_delegators :@totals, :net, :gross`, which names the object first
        if macro_name != "delegate" {
            let Some((object_name, method_names)) = method_names.split_first() else {
                return;
            };
            let object_value = self.read_delegate_object(*object_name);

            // add one method with a new name
            match (macro_name, method_names) {
                ("def_delegator" | "def_instance_delegator", [method_name, new_method_name]) => {
                    self.add_delegated_method(object_value, *method_name, *new_method_name);
                }

                // add each method with its own name
                _ => {
                    for method_name in method_names {
                        self.add_delegated_method(object_value, *method_name, *method_name);
                    }
                }
            }
            return;
        }

        // find the object and the start of the names in the options
        let object_value = self.find_option_value(&argument_values, &["to"]);
        let Some(object_name) = object_value.and_then(|object_value| self.to_known_name(object_value)) else {
            return;
        };
        let name_start = self
            .find_option_value(&argument_values, &["prefix"])
            .and_then(|prefix_value| self.to_method_name_part(prefix_value, object_name));

        // add each method with the start in front of its name
        let object_value = self.read_delegate_object(object_name);
        for method_name in method_names {
            let new_method_name = match &name_start {
                Some(name_start) => {
                    let prefixed_name = format!("{name_start}_{}", self.fact_builder.name_text(method_name));
                    self.fact_builder.intern(prefixed_name)
                }
                None => method_name,
            };
            self.add_delegated_method(object_value, method_name, new_method_name);
        }
    }

    /// Returns the start or the end of the new names: the given name for `prefix: true`, or the one that the code writes.
    pub(super) fn to_method_name_part(&self, option_value: FactId, default_name: FactId) -> Option<String> {
        let option_name = self.to_known_name(option_value)?;
        let name_part = match self.fact_builder.name_text(option_name) {
            TRUE_TEXT => self.fact_builder.name_text(default_name),
            written_part => written_part,
        };
        Some(name_part.to_owned())
    }

    /// Returns the object that takes the calls: a property, a constant, the own class or what a method returns.
    fn read_delegate_object(&mut self, object_name: FactId) -> FactId {
        let own_object = self.share_method_owner();
        let written_name = self.fact_builder.name_text(object_name);
        let is_constant = written_name.starts_with(|first_letter: char| first_letter.is_ascii_uppercase());
        let object_expression = if written_name.starts_with('@') {
            Expression::Property {
                object_value: own_object,
                property_name: object_name,
            }
        } else if is_constant {
            Expression::ConstantName {
                constant_name: object_name,
                namespace_name: self.code_context.constant_scopes,
            }
        } else if written_name == "class" || written_name == "self.class" {
            return self.code_context.own_value;
        } else {
            Expression::Call {
                object_value: own_object,
                method_name: object_name,
                argument_list: EMPTY_LIST,
            }
        };
        self.fact_builder.share_expression(object_expression)
    }

    /// Adds a scope whose code is a class, as in `scope :late, LateRentals`.
    pub(super) fn add_scope_class(&mut self, argument_list: FactId) {
        let argument_values = self.fact_builder.file_facts.list_values(argument_list);
        let [scope_name, scope_class, ..] = *argument_values else {
            return;
        };
        let Some(scope_name) = self.to_known_name(scope_name) else {
            return;
        };

        // leave out a scope with a lambda, which the walk of its block adds
        let scope_expression = self.fact_builder.file_facts.expression(scope_class);
        if matches!(scope_expression, Expression::ConstantName { .. }) {
            let call_name = self.fact_builder.intern("call");
            self.add_delegated_class_method(scope_class, call_name, scope_name);
        }
    }

    /// Adds a class method that calls another object.
    pub(super) fn add_delegated_class_method(
        &mut self,
        object_value: FactId,
        method_name: FactId,
        new_method_name: FactId,
    ) {
        let outer_declares_class_methods = std::mem::replace(&mut self.code_context.declares_class_methods, true);
        self.add_delegated_method(object_value, method_name, new_method_name);
        self.code_context.declares_class_methods = outer_declares_class_methods;
    }

    /// Adds a method that calls another object.
    pub(super) fn add_delegated_method(&mut self, object_value: FactId, method_name: FactId, new_method_name: FactId) {
        let returned_value = self.fact_builder.add_expression(Expression::Call {
            object_value,
            method_name,
            argument_list: EMPTY_LIST,
        });

        // name a class method apart
        let mut function_name = new_method_name;
        if self.code_context.declares_class_methods {
            let class_method_name = self.fact_builder.name_text(new_method_name).to_owned();
            function_name = self.intern_class_method(&class_method_name);
        }
        let function_id = self.add_function(function_name, DeclaredType::NONE);
        self.fact_builder.add_returned_value(function_id, returned_value);
    }

    /// Returns the name that a symbol or a text holds.
    pub(super) fn to_known_name(&self, given_value: FactId) -> Option<FactId> {
        match self.fact_builder.file_facts.expression(given_value) {
            Expression::Text(known_name) => Some(known_name),
            _ => None,
        }
    }
}
