//! Keeps the value that each local name and each field in reach of the walk's position stands for, and reads a name
//! that the code writes as its value.

use tree_sitter::Node;

use crate::jvm_syntax::fact_builder::{FactBuilder, starts_with_uppercase};
use crate::jvm_syntax::facts::{FactId, JvmExpression, JvmField, NO_FACT, UNKNOWN_EXPRESSION};
use crate::jvm_syntax::strip_whitespace;

/// Limits the names of a dotted chain that the builder reads as members of an unbound name.
const MAXIMUM_CHAIN_NAMES: usize = 8;

/// Holds the value that a field's name stands for inside its type.
pub(super) struct FieldBinding {
    /// Marks the field's name.
    name: FactId,
    /// Marks the field's place in the facts. A type that reads its companion's property declares no field for it.
    field_place: Option<usize>,
    /// Marks the field's expression.
    expression_id: FactId,
}

impl FactBuilder<'_> {
    /// Returns the value of a declared name from its written type, the expression that it starts as, or both.
    pub fn declared_value(&mut self, written_type: FactId, origin_id: FactId) -> FactId {
        let expression_id = match (written_type != NO_FACT, origin_id != UNKNOWN_EXPRESSION) {
            (true, true) => self.add_expression(JvmExpression::Typed {
                written_type,
                origin_id,
            }),
            (true, false) => self.add_expression(JvmExpression::Value(written_type)),
            (false, _) => origin_id,
        };
        if self.is_constant(origin_id) {
            self.mark_constant(expression_id);
        }
        expression_id
    }

    /// Returns the written type that a declared name's value has, if the file wrote one.
    pub fn written_type_of(&self, expression_id: FactId) -> FactId {
        match self.file_facts.expression(expression_id) {
            JvmExpression::Value(written_type) | JvmExpression::Typed { written_type, .. } => written_type,
            _ => NO_FACT,
        }
    }

    /// Returns one element of a value, or the unknown expression for a value with no known type.
    pub fn element_of(&mut self, expression_id: FactId) -> FactId {
        if expression_id == UNKNOWN_EXPRESSION {
            return UNKNOWN_EXPRESSION;
        }
        self.add_expression(JvmExpression::Element(expression_id))
    }

    /// Declares a local name in the innermost scope.
    pub fn bind_local(&mut self, local_name: FactId, expression_id: FactId) {
        if self.local_scopes.is_empty() {
            self.local_scopes.push(Vec::new());
        }
        if let Some(local_scope) = self.local_scopes.last_mut() {
            local_scope.push((local_name, expression_id));
        }
    }

    /// Gives the innermost local of a name a new value. Returns false for a name that no scope declares.
    pub fn rebind_local(&mut self, local_name: FactId, expression_id: FactId) -> bool {
        // go through the locals from the innermost scope out
        let innermost_first = self.local_scopes.iter_mut().rev();
        let mut bound_locals = innermost_first.flat_map(|local_scope| local_scope.iter_mut().rev());

        // replace the value of the first local with the name
        let Some((_, local_expression)) = bound_locals.find(|(bound_name, _)| *bound_name == local_name) else {
            return false;
        };
        *local_expression = expression_id;
        true
    }

    /// Adds a field and the value that its name stands for.
    pub fn add_field(&mut self, jvm_field: JvmField, expression_id: FactId) {
        let field_binding = FieldBinding {
            name: jvm_field.name,
            field_place: Some(self.file_facts.fields.len()),
            expression_id,
        };

        // keep the binding with the field's type, or with the file for a top-level property
        match self.type_fields.get_mut(jvm_field.owner as usize) {
            Some(field_bindings) => field_bindings.push(field_binding),
            None => self.top_level_fields.push(field_binding),
        }
        self.file_facts.fields.push(jvm_field);
    }

    /// Lets the code of a type read a property of the type's companion by the property's name alone.
    pub fn bind_companion_field(&mut self, type_id: FactId, property_name: FactId, expression_id: FactId) {
        if let Some(field_bindings) = self.type_fields.get_mut(type_id as usize) {
            field_bindings.push(FieldBinding {
                name: property_name,
                field_place: None,
                expression_id,
            });
        }
    }

    /// Gives a field of the nearest type that declares the name a new value.
    pub fn rebind_field(&mut self, field_name: FactId, expression_id: FactId) {
        if let Some(field_binding) = self.find_field_mut(field_name) {
            field_binding.expression_id = expression_id;
        }
    }

    /// Returns the facts of a field that the walk's position can name.
    pub fn find_field(&mut self, field_name: FactId) -> Option<&mut JvmField> {
        let field_place = self.find_field_mut(field_name)?.field_place?;
        self.file_facts.fields.get_mut(field_place)
    }

    /// Says whether a scope or a type around the walk's position declares a name.
    pub fn is_bound(&mut self, name: &str) -> bool {
        let name_id = self.intern(name);
        self.find_bound_value(name_id).is_some()
    }

    /// Returns the value of a local name or of a field of the types around the walk's position.
    pub fn find_bound_value(&self, name_id: FactId) -> Option<FactId> {
        // return the innermost local of the name
        let mut bound_locals = self
            .local_scopes
            .iter()
            .rev()
            .flat_map(|local_scope| local_scope.iter().rev());
        if let Some((_, expression_id)) = bound_locals.find(|(bound_name, _)| *bound_name == name_id) {
            return Some(*expression_id);
        }

        self.list_field_bindings()
            .find(|field_binding| field_binding.name == name_id)
            .map(|field_binding| field_binding.expression_id)
    }

    /// Returns the value that a bare name stands for. The name is a local, a field or a type's name.
    pub fn value_of_name(&mut self, name: &str, name_node: Node<'_>) -> FactId {
        // return the value of a local or a field. an unbound name in lower case has no value
        let name_id = self.intern(name);
        if let Some(expression_id) = self.find_bound_value(name_id) {
            return expression_id;
        }
        if !starts_with_uppercase(name) {
            return UNKNOWN_EXPRESSION;
        }

        // read an unbound capitalized name as a type
        self.add_type_use(name, name_node);
        self.share_expression(JvmExpression::TypeName(name_id))
    }

    /// Returns the value of a bare name that a call or a read is on. An unbound name is a member that the type
    /// around the position inherits, or a Kotlin top-level property.
    pub fn receiver_of_name(&mut self, name: &str, name_node: Node<'_>) -> FactId {
        let expression_id = self.value_of_name(name, name_node);
        if expression_id != UNKNOWN_EXPRESSION {
            return expression_id;
        }
        self.member_chain(name, name_node)
    }

    /// Reads a dotted chain of names that starts at an unbound name as members of the instance around the position.
    pub fn member_chain(&mut self, dotted_names: &str, chain_node: Node<'_>) -> FactId {
        if dotted_names.split('.').count() > MAXIMUM_CHAIN_NAMES {
            return UNKNOWN_EXPRESSION;
        }

        // read each name as a member of the value before it, from the instance around the position
        let mut expression_id = self.own_expression();
        for (name_place, member_name) in dotted_names.split('.').enumerate() {
            let member_name_id = self.intern(member_name.trim());

            // list the first name. another file can declare it as a top-level property
            if name_place == 0 && self.file_facts.is_kotlin() {
                self.add_value_use(member_name_id, chain_node);
            }
            expression_id = self.add_expression(JvmExpression::Member {
                receiver_id: expression_id,
                member_name: member_name_id,
            });
        }
        expression_id
    }

    /// Reads a dotted name whose last name is capitalized as a type with its package or its containing types.
    pub fn dotted_type_name(&mut self, dotted_name: &str, name_node: Node<'_>) -> FactId {
        let dotted_name = strip_whitespace(dotted_name);
        self.add_type_use(&dotted_name, name_node);
        let type_name_id = self.intern(&dotted_name);
        self.share_expression(JvmExpression::TypeName(type_name_id))
    }

    /// Lists the fields that the walk's position can name. The types around it come from the inside out, then the top
    /// level.
    fn list_field_bindings(&self) -> impl Iterator<Item = &FieldBinding> {
        self.list_types_around()
            .into_iter()
            .filter_map(|type_place| self.type_fields.get(type_place))
            .flatten()
            .chain(&self.top_level_fields)
    }

    /// Finds the binding of a field that the walk's position can name.
    fn find_field_mut(&mut self, field_name: FactId) -> Option<&mut FieldBinding> {
        let has_name = |field_bindings: &Vec<FieldBinding>| {
            field_bindings
                .iter()
                .any(|field_binding| field_binding.name == field_name)
        };

        // find the innermost type around the position that declares the name
        let type_places = self.list_types_around();
        let declaring_place = type_places
            .into_iter()
            .find(|type_place| self.type_fields.get(*type_place).is_some_and(has_name));

        // read the name as a top-level property if no type declares it
        let field_bindings = match declaring_place {
            Some(type_place) => self.type_fields.get_mut(type_place)?,
            None => &mut self.top_level_fields,
        };
        field_bindings
            .iter_mut()
            .find(|field_binding| field_binding.name == field_name)
    }

    /// Lists the places of the types around the walk's position, from the inside out.
    fn list_types_around(&self) -> Vec<usize> {
        let mut type_places = Vec::new();
        let mut type_id = self.current_type;

        // follow the containers. a type's container always comes earlier in the list
        while let Some(jvm_type) = self.file_facts.types.get(type_id as usize) {
            type_places.push(type_id as usize);
            type_id = jvm_type.container;
        }
        type_places
    }
}
