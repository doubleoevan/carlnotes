//! Reads the assignments of a Ruby file: to variables, properties, constants, items and attributes.

use tree_sitter::Node;

use super::changed_texts::to_changed_child;
use super::checked_values::CheckedValue;
use super::open_nodes::RoutePart;
use super::{ChildReading, OpenNode, RubyReader};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;
use crate::syntax_tree::to_line;
use crate::untyped_languages::facts::{
    AttributeFact, AttributeTarget, CONSTANT_EXPRESSION, ConstantFact, DeclaredType, Expression, FactId, FunctionFact,
    NO_FACT, UNKNOWN_EXPRESSION,
};

/// Marks an assignment that keeps an earlier value.
pub(super) const KEEPING_OPERATOR: &str = "||=";

/// Limits the instance variables that the reader keeps for one method.
const MAXIMUM_KEPT_VARIABLES: usize = 64;

/// Limits the calls between a value and the property that it comes from.
const MAXIMUM_CHAIN_CALLS: usize = 16;

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Reads an assignment and returns the assigned value. A class that the assignment creates is no constant.
    pub(super) fn read_assignment(
        &mut self,
        open_node: &OpenNode<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let [target_child, .., value_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };
        let assigned_value = self.child_value(value_child);

        // close a class that the constant names. it is no constant with a value
        if self.open_types.len() > open_node.outer_type_count {
            self.leave_assigned_type(assigned_value);
            return assigned_value;
        }

        // write the value down, and say what the code after it knows about it
        self.assign_value(target_child, assigned_value);
        self.keep_text_variable(target_child, value_child);
        self.keep_address_value(value_child, assigned_value);
        self.check_assigned_item(target_child, value_child);
        assigned_value
    }

    /// Reads an assignment such as `total += 1` or `@rental ||= find_rental` and returns the new value.
    pub(super) fn read_operator_assignment(
        &mut self,
        assignment_node: Node<'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> FactId {
        let [target_child, .., value_child] = child_readings else {
            return UNKNOWN_EXPRESSION;
        };
        let operator_node = to_field(assignment_node, RUBY_FIELDS.operator);
        let operator_text = operator_node.map_or("", |operator_node| self.node_text(operator_node));

        // take the value from before the assignment. a property that has none so far gets the new value alone
        let mut earlier_value_child = ChildReading {
            value: self.find_assigned_value(target_child).unwrap_or(UNKNOWN_EXPRESSION),
            ..*target_child
        };
        self.limit_checked_value(&mut earlier_value_child);
        let given_value = self.child_value(value_child);

        // keep both values for `||=`, or work out the one that the operator gives
        let new_value = if operator_text == KEEPING_OPERATOR {
            match earlier_value_child.value {
                UNKNOWN_EXPRESSION => given_value,
                earlier_value => self.fact_builder.add_choice(&[earlier_value, given_value]),
            }
        } else {
            let operator_text = operator_text.strip_suffix('=').unwrap_or(operator_text);
            self.read_operator(operator_text, &earlier_value_child, value_child)
                .unwrap_or(CONSTANT_EXPRESSION)
        };

        // write the value down for the code after it
        self.assign_value(target_child, new_value);
        self.forget_changed_item(target_child, value_child);
        new_value
    }

    /// Returns the value of a variable before an assignment changes it.
    fn find_assigned_value(&self, target_child: &ChildReading<'tree>) -> Option<FactId> {
        let is_variable = matches!(target_child.kind, RubyKind::Identifier | RubyKind::InstanceVariable);
        is_variable
            .then(|| self.scoped_variables.find_variable(self.node_text(target_child.node)))
            .flatten()
    }

    /// Gives a variable, a property, a constant or an attribute its new value.
    fn assign_value(&mut self, target_child: &ChildReading<'tree>, assigned_value: FactId) {
        let target_node = target_child.node;
        match target_child.kind {
            RubyKind::Identifier => self.assign_variable(self.node_text(target_node), assigned_value),
            RubyKind::InstanceVariable => self.assign_instance_variable(target_node, assigned_value),
            RubyKind::GlobalVariable => {
                let variable_name = self.fact_builder.intern(self.node_text(target_node));
                self.add_constant(variable_name, NO_FACT, assigned_value);
            }

            // give a constant to the type around it
            RubyKind::Constant => {
                let owner_type = self.open_types.last().map_or(NO_FACT, |open_type| open_type.type_id);
                let constant_name = self.fact_builder.intern(self.node_text(target_node));
                self.add_constant(constant_name, owner_type, assigned_value);
            }
            RubyKind::ScopedConstant => self.add_scoped_constant(target_node, assigned_value),

            // call the method that sets an attribute or an item
            RubyKind::Call => self.add_attribute_call(target_child, assigned_value),
            RubyKind::ElementRead => self.assign_item(target_child, assigned_value),
            RubyKind::AssignmentTargets => self.assign_targets(target_node, assigned_value),
            _ => {}
        }
    }

    /// Sets a variable for the code that follows. A block changes a variable of the code around it.
    pub(super) fn assign_variable(&mut self, variable_name: &'source str, assigned_value: FactId) {
        self.forget_checked_values(variable_name);
        let changes_outer_variable = self.open_code.last().is_some_and(|open_code| {
            let is_known_variable = match variable_name.starts_with('@') {
                true => open_code.route_part != RoutePart::Route,
                false => self.scoped_variables.find_captured_variable(variable_name).is_some(),
            };
            open_code.closure_id != NO_FACT && is_known_variable
        });

        // share the variable with the code around the block
        if changes_outer_variable {
            self.scoped_variables.share_variable(variable_name);
        }
        self.scoped_variables.set_variable(variable_name, assigned_value);
    }

    /// Sets a property of the own object.
    pub(super) fn assign_instance_variable(&mut self, variable_node: Node<'tree>, assigned_value: FactId) {
        let variable_name = self.node_text(variable_node);
        self.assign_variable(variable_name, assigned_value);
        let Some(owner_type) = self.open_types.last().map(|open_type| open_type.type_id) else {
            return;
        };

        // keep the first value for the methods that read the property. a value that the property makes itself, as in
        // `@rentals = @rentals.page(2)`, does not say what the property holds
        let property_name = self.fact_builder.intern(variable_name);
        let property_value = match self.comes_from_property(assigned_value, property_name) {
            true => UNKNOWN_EXPRESSION,
            false => assigned_value,
        };
        self.fact_builder
            .assign_property(owner_type, property_name, property_value);
    }

    /// Marks the instance variables that a condition compares with known values if any other value goes no further. The
    /// statement for such a value leaves the code, gives the variable a new value or calls a method of the own object.
    /// `head :not_found unless KINDS.include?(@kind)` is such a call.
    pub(super) fn mark_checked_variables(
        &mut self,
        checked_values: &[CheckedValue<'source>],
        guarded_statement: Node<'tree>,
    ) {
        let Some(owner_type) = self.open_types.last().map(|open_type| open_type.type_id) else {
            return;
        };

        // read what the statement does with any other value
        let statement_kind = to_ruby_kind(guarded_statement);
        let assigned_node = to_field(guarded_statement, RUBY_FIELDS.left);
        let assigned_name = assigned_node.map_or("", |assigned_node| self.node_text(assigned_node));
        let calls_own_method = statement_kind == RubyKind::Identifier
            || statement_kind == RubyKind::Call && to_field(guarded_statement, RUBY_FIELDS.receiver).is_none();
        let ends_request = calls_own_method || self.leaves_code(guarded_statement);

        // mark each variable that no other value stays in
        let is_checked_variable = |checked_value: &&CheckedValue<'source>| {
            checked_value.checked_code.starts_with('@') && (ends_request || checked_value.checked_code == assigned_name)
        };
        for checked_variable in checked_values.iter().filter(is_checked_variable) {
            let property_name = self.fact_builder.intern(checked_variable.checked_code);
            self.fact_builder.mark_checked_property(owner_type, property_name);
        }
    }

    /// Says whether a chain of calls starts at a property of the own object.
    fn comes_from_property(&self, assigned_value: FactId, wanted_name: FactId) -> bool {
        let mut chain_value = assigned_value;
        for _ in 0..MAXIMUM_CHAIN_CALLS {
            match self.fact_builder.file_facts.expression(chain_value) {
                Expression::Call { object_value, .. } => chain_value = object_value,
                Expression::Property { property_name, .. } => return property_name == wanted_name,
                _ => return false,
            }
        }
        false
    }

    /// Writes down what the instance variables hold at the end of a method or a route, because its template reads them
    /// then.
    pub(super) fn keep_instance_variables(&mut self, function_id: FactId) {
        let last_line = to_line_number(self.previous_end_line);
        let instance_variables = self.scoped_variables.list_variables('@');
        for (variable_name, last_value) in instance_variables.into_iter().take(MAXIMUM_KEPT_VARIABLES) {
            if last_value <= CONSTANT_EXPRESSION {
                continue;
            }

            // give the value to the function under the name of the variable
            let attribute_fact = AttributeFact {
                class_name: self.fact_builder.intern(variable_name),
                argument_list: self.fact_builder.file_facts.add_list(&[last_value]),
                target: AttributeTarget::Function(function_id),
                line: last_line,
            };
            self.fact_builder.file_facts.attributes.push(attribute_fact);
        }
    }

    /// Adds a constant such as `Fleet::MAXIMUM_BIKES = 5`. The type before it can stand in another file, and then the
    /// constant keeps its full name.
    fn add_scoped_constant(&mut self, constant_node: Node<'tree>, constant_value: FactId) {
        let full_name = self.to_full_name(self.node_text(constant_node));

        // look for the type before the name in the file
        let own_constant = full_name
            .rsplit_once(MODULE_SEPARATOR)
            .and_then(|(type_name, own_name)| {
                let type_name = self.fact_builder.intern(type_name.to_owned());
                let owner_type = *self.type_ids.get(&type_name)?;
                Some((self.fact_builder.intern(own_name.to_owned()), owner_type))
            });

        // give the constant to the type if the file declares it
        let (constant_name, owner_type) =
            own_constant.unwrap_or_else(|| (self.fact_builder.intern(full_name), NO_FACT));
        self.add_constant(constant_name, owner_type, constant_value);
    }

    /// Adds a constant of a type or of the whole program.
    fn add_constant(&mut self, constant_name: FactId, owner_type: FactId, constant_value: FactId) {
        let file_facts = &mut self.fact_builder.file_facts;
        file_facts.constants.push(ConstantFact {
            name: constant_name,
            owner: owner_type,
            value: constant_value,
        });

        // return an object that the constant holds from a function of its name, because the link step types what a
        // function returns
        let holds_object = matches!(
            file_facts.expression(constant_value),
            Expression::Call { .. } | Expression::New { .. } | Expression::Choice(_)
        );
        if holds_object {
            file_facts.functions.push(FunctionFact {
                name: constant_name,
                owner: owner_type,
                return_type: DeclaredType::NONE,
                returned_values: vec![constant_value],
            });
        }
    }

    /// Writes down `rental.total = 5` as a call of `total=`. The child holds the object before the dot.
    fn add_attribute_call(&mut self, target_child: &ChildReading<'tree>, assigned_value: FactId) {
        let Some(name_node) = to_field(target_child.node, RUBY_FIELDS.method) else {
            return;
        };
        let attribute_name = self.node_text(name_node);
        let object_value = target_child.value;

        // set the property that an accessor of the own object writes
        if object_value == self.code_context.own_value
            && let Some(open_type) = self.open_types.last()
        {
            let property_name = self.fact_builder.intern(format!("@{attribute_name}"));
            self.fact_builder
                .assign_property(open_type.type_id, property_name, assigned_value);
        }

        // leave out the attribute of an unknown object
        if object_value == UNKNOWN_EXPRESSION {
            return;
        }
        let call_expression = Expression::Call {
            object_value,
            method_name: self.fact_builder.intern(format!("{attribute_name}=")),
            argument_list: self.fact_builder.file_facts.add_list(&[assigned_value]),
        };
        let call_line = to_line_number(to_line(name_node));
        let call_value = self.fact_builder.add_call(call_expression, call_line);
        self.keep_autoload_call(call_value);
        self.add_class_setting(object_value, attribute_name, assigned_value);

        // follow the address that the attribute is a part of
        if let Some(object_node) = to_field(target_child.node, RUBY_FIELDS.receiver) {
            self.change_address(
                &to_changed_child(object_node, object_value),
                attribute_name,
                assigned_value,
            );
        }
    }

    /// Adds what the code sets on a class, as `Current.session = session` does, as a function that returns the value.
    fn add_class_setting(&mut self, object_value: FactId, attribute_name: &str, assigned_value: FactId) {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::ConstantName { constant_name, .. } = file_facts.expression(object_value) else {
            return;
        };
        let setting_name = to_setting_name(self.fact_builder.name_text(constant_name), attribute_name);
        let function_fact = FunctionFact {
            name: self.fact_builder.intern(setting_name),
            owner: NO_FACT,
            return_type: DeclaredType::NONE,
            returned_values: vec![assigned_value],
        };
        self.fact_builder.file_facts.functions.push(function_fact);
    }
}

/// Returns the name under which the facts keep what the code sets on a class. No method has a name with a dot.
pub(in crate::ruby_syntax) fn to_setting_name(class_name: &str, attribute_name: &str) -> String {
    let own_name = class_name.rsplit(MODULE_SEPARATOR).next().unwrap_or_default();
    format!("{own_name}.{attribute_name}")
}
