//! Reads the fields, the properties and the other members of a C# type, and the names that a statement declares.

use tree_sitter::Node;

use super::{CSharpReader, ChildReading, OpenNode};
use crate::csharp_syntax::name_roles::{RELATION_LOADER, RELATION_READER};
use crate::csharp_syntax::node_kinds::{CSHARP_FIELDS, CSharpKind, to_field};
use crate::read_result::SymbolKind;
use crate::shared_text::SharedText;
use crate::typed_languages::facts::{Expression, FactId, FieldFact, NO_FACT, UNKNOWN_EXPRESSION};

/// Names an indexer, which has no name of its own.
const INDEXER_NAME: &str = "this[]";

/// Holds what the modifiers of one line say about each field of the line.
#[derive(Clone, Copy)]
struct FieldModifiers {
    /// Says whether the fields always hold their first value.
    is_fixed: bool,
    /// Says whether code of another type can give the fields a value.
    can_change_elsewhere: bool,
}

impl<'source, 'tree> CSharpReader<'source, 'tree, '_> {
    /// Starts the facts of a field of the type around the walk's position.
    pub(super) fn start_field_fact(&mut self, name_text: &str, written_type: FactId) -> FieldFact {
        FieldFact {
            name: self.fact_builder.intern(name_text),
            owner: self.fact_builder.current_type,
            written_type,
            extension_receiver: self.extension_receiver,
            annotations: Vec::new(),
            is_private: false,
            is_constant: false,
            is_virtual: false,
            is_fixed_size_list: false,
            is_unlimited_select: false,
            is_loaded_on_read: false,
            is_static: false,
            has_code: false,
        }
    }

    /// Reads a declared variable with its first value.
    pub(super) fn read_declarator(&mut self, open_node: &OpenNode<'tree>) -> ChildReading<'tree> {
        let mut read_node = ChildReading::new(open_node.node, open_node.kind, open_node.field);
        let first_child = open_node.first_child;
        let Some(name_child) = self.child_readings.get(first_child) else {
            return read_node;
        };
        read_node.node = name_child.node;

        // a variable with a value has a child after its name
        let last_index = self.child_readings.len() - 1;
        read_node.has_value = last_index > first_child;

        // read the value after the name. an array can start with its items alone, as in `int[] sizes = { 1, 2 }`
        read_node.value = if self.has_child_of_kind(open_node, CSharpKind::InitializerStart) {
            self.read_list_items(first_child)
        // take the last child, which stands after the `=`
        } else if read_node.has_value {
            self.read_child_value(last_index)
        } else {
            UNKNOWN_EXPRESSION
        };
        read_node
    }

    /// Reads the variables of one declaration: the fields of a type or the names of a function's code.
    pub(super) fn read_variables(&mut self, open_node: &OpenNode<'tree>) {
        let field_node = self
            .open_nodes
            .last()
            .copied()
            .filter(|outer_node| outer_node.kind == CSharpKind::Fields);

        // a field can have the type that a type parameter stands for
        let written_type = if field_node.is_some() {
            self.read_property_type(open_node)
        } else {
            self.read_declared_type(open_node)
        };

        // add each name of the line. the modifiers count for all of them
        let field_modifiers = field_node.map(|field_node| self.read_field_modifiers(&field_node));
        for child_index in open_node.first_child..self.child_readings.len() {
            let declarator_child = self.child_readings[child_index];
            if declarator_child.kind != CSharpKind::VariableDeclarator {
                continue;
            }

            // a field belongs to the type. any other name belongs to the code after it
            let name_text = self.node_text(declarator_child.node);
            if let Some(field_modifiers) = field_modifiers {
                self.add_field(field_modifiers, declarator_child, written_type);
            } else {
                // read the value of a local name
                let declared_value = self.read_declared_value(written_type, declarator_child.value);
                let has_value = declarator_child.has_value;
                self.local_names.declare_name(name_text, declared_value, has_value);
                self.name_value(name_text, declared_value);
            }
        }
    }

    /// Returns the value of a name from the type that the code writes and the value that the name starts as. A fixed
    /// value says more than its type.
    pub(super) fn read_declared_value(&mut self, written_type: FactId, first_value: FactId) -> FactId {
        if self.fact_builder.is_constant(first_value) {
            return first_value;
        }
        self.fact_builder.declared_value(written_type, first_value)
    }

    /// Reads the modifiers of a line of fields.
    fn read_field_modifiers(&self, field_node: &OpenNode<'tree>) -> FieldModifiers {
        let is_constant = self.has_modifier(field_node, "const");
        let is_read_only = is_constant || self.has_modifier(field_node, "readonly");
        FieldModifiers {
            is_fixed: is_constant || (is_read_only && self.has_modifier(field_node, "static")),
            can_change_elsewhere: !is_read_only && self.is_visible_member(field_node),
        }
    }

    /// Adds a field. A value that no code can change keeps what it says about a query or a loop.
    fn add_field(
        &mut self,
        field_modifiers: FieldModifiers,
        declarator_child: ChildReading<'tree>,
        written_type: FactId,
    ) {
        let field_fact = self.start_field_fact(self.node_text(declarator_child.node), written_type);
        let field_fact = self.to_fixed_field(field_fact, declarator_child.value, field_modifiers.is_fixed);
        let has_fixed_value = field_fact.is_constant && self.find_kind_of_known_text(declarator_child.value).is_none();
        self.fact_builder.file_facts.fields.push(field_fact);

        // the mark of a fixed value says all about it but what its text holds
        if !has_fixed_value {
            let first_value = declarator_child.has_value.then_some(declarator_child.value);
            self.write_declared_value(declarator_child.node, first_value, field_modifiers.can_change_elsewhere);
        }
    }

    /// Writes down what a field or a property starts as for a Security check. A member that other code can change can
    /// hold anything.
    fn write_declared_value(
        &mut self,
        name_node: Node<'tree>,
        first_value: Option<FactId>,
        can_change_elsewhere: bool,
    ) {
        if !self.is_security() {
            return;
        }

        // other code can give the member any value
        if can_change_elsewhere {
            self.write_member_start_value(name_node, UNKNOWN_EXPRESSION);
        } else if let Some(first_value) = first_value {
            self.write_member_start_value(name_node, first_value);
        }
    }

    /// Says whether other code can name a member of the type around the walk's position.
    fn is_visible_member(&self, open_node: &OpenNode<'tree>) -> bool {
        let visibility_words = ["public", "internal", "protected"];
        visibility_words
            .iter()
            .any(|visibility_word| self.has_modifier(open_node, visibility_word))
    }

    /// Adds what the fixed value of a field says.
    fn to_fixed_field(&self, field_fact: FieldFact, first_value: FactId, is_fixed: bool) -> FieldFact {
        if !is_fixed {
            return field_fact;
        }
        let file_facts = &self.fact_builder.file_facts;
        let list_value = match file_facts.expression(first_value) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => first_value,
        };
        FieldFact {
            is_constant: self.fact_builder.is_constant(first_value),
            is_fixed_size_list: file_facts.expression(list_value) == Expression::FixedSizeList,
            is_unlimited_select: file_facts.expression(first_value) == Expression::UnlimitedSelect,
            ..field_fact
        }
    }

    /// Returns the index of the type that a field or a property holds.
    fn read_property_type(&mut self, open_node: &OpenNode<'tree>) -> FactId {
        let type_child = self.find_child(open_node, CSHARP_FIELDS.written_type);
        type_child.map_or(NO_FACT, |type_child| {
            self.read_member_type(type_child, self.type_parameters.len())
        })
    }

    /// Reads a property. One with code of its own is a symbol.
    pub(super) fn read_property(&mut self, open_node: &OpenNode<'tree>) {
        let property_annotations = std::mem::take(&mut self.property_attributes);
        let has_relation_attribute = std::mem::take(&mut self.has_relation_attribute);
        let written_type = self.read_property_type(open_node);
        let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) else {
            return;
        };

        // a property that only returns a fixed value is as fixed as a constant
        let value_child_index = self.find_child_index(open_node, CSHARP_FIELDS.value);
        let has_arrow_body =
            value_child_index.is_some_and(|value_index| self.child_readings[value_index].kind == CSharpKind::ArrowBody);
        let should_read_value = self.is_security() || self.has_modifier(open_node, "static");
        let first_value = match value_child_index {
            Some(value_child_index) if should_read_value => self.read_child_value(value_child_index),
            _ => UNKNOWN_EXPRESSION,
        };
        let has_setter = value_child_index.is_some() && !has_arrow_body && self.has_setter(open_node);

        // add the property as a field of its type
        let field_fact = FieldFact {
            annotations: property_annotations,
            is_private: self.has_child_of_kind(open_node, CSharpKind::ExplicitInterface),
            is_virtual: self.has_modifier(open_node, "virtual"),
            is_loaded_on_read: has_relation_attribute || self.is_relation_loader(open_node),
            is_static: false,
            has_code: false,
            ..self.start_field_fact(self.node_text(name_child.node), written_type)
        };
        let is_fixed = !has_setter && (has_arrow_body || self.has_modifier(open_node, "static"));
        let field_fact = self.to_fixed_field(field_fact, first_value, is_fixed);
        let has_fixed_value = field_fact.is_constant && self.find_kind_of_known_text(first_value).is_none();
        self.fact_builder.file_facts.fields.push(field_fact);
        if !has_fixed_value {
            // the code of an accessor can return anything
            let can_change_elsewhere = self.has_accessor_body(open_node) || self.has_visible_setter(open_node);
            let first_value = value_child_index.map(|_| first_value);
            self.write_declared_value(name_child.node, first_value, can_change_elsewhere);
        }

        // list a property with code of its own
        if has_arrow_body || self.has_accessor_body(open_node) {
            let is_exported = self.is_member_exported(open_node);
            self.add_symbol(open_node, SymbolKind::Method, is_exported);
        }
    }

    /// Says whether the code of a property loads a relation of its own instance, as `loader.Load(this, ref _items)`
    /// does and the older `manager.GetRelatedCollection<Item>("Order_Item", "Item")`.
    fn is_relation_loader(&self, open_node: &OpenNode<'tree>) -> bool {
        let (file_facts, name_roles) = (&self.fact_builder.file_facts, &self.reader_input.name_roles);
        let mut property_operations = file_facts.operations.iter().skip(open_node.operation_count);

        // look for a call that loads a relation of the object itself
        property_operations.any(|operation_fact| {
            let first_argument = file_facts.first_argument(operation_fact);
            let first_value = first_argument.map(|argument_id| file_facts.expression(argument_id));
            name_roles.has_mark(operation_fact.name, RELATION_READER)
                || (name_roles.has_mark(operation_fact.name, RELATION_LOADER)
                    && matches!(first_value, Some(Expression::Own(_))))
        })
    }

    /// Says whether a property has an accessor other than a plain `get;`, such as `private set;`.
    fn has_setter(&self, open_node: &OpenNode<'tree>) -> bool {
        self.child_readings[open_node.first_child..]
            .iter()
            .any(|child_reading| {
                child_reading.kind == CSharpKind::Accessor && !self.node_text(child_reading.node).ends_with("get;")
            })
    }

    /// Says whether other code can change a property that it can name.
    fn has_visible_setter(&self, open_node: &OpenNode<'tree>) -> bool {
        self.is_visible_member(open_node)
            && self.child_readings[open_node.first_child..]
                .iter()
                .any(|child_reading| {
                    child_reading.kind == CSharpKind::Accessor && {
                        // a getter alone and a private setter show no way to change the property
                        let accessor_text = self.node_text(child_reading.node);
                        !accessor_text.ends_with("get;") && !accessor_text.starts_with("private")
                    }
                })
    }

    /// Says whether an accessor of a property, an indexer or an event has code of its own.
    fn has_accessor_body(&self, open_node: &OpenNode<'tree>) -> bool {
        self.child_readings[open_node.first_child..]
            .iter()
            .any(|child_reading| {
                child_reading.kind == CSharpKind::Accessor && to_field(child_reading.node, CSHARP_FIELDS.body).is_some()
            })
    }

    /// Lists an indexer or an event with code of its own.
    pub(super) fn read_member_with_body(&mut self, open_node: &OpenNode<'tree>) {
        self.read_declared_type(open_node);
        let has_arrow_body = self
            .find_child(open_node, CSHARP_FIELDS.value)
            .is_some_and(|value_child| value_child.kind == CSharpKind::ArrowBody);
        if !has_arrow_body && !self.has_accessor_body(open_node) {
            return;
        }

        // name an indexer by the brackets that it is read with
        let is_exported = self.is_member_exported(open_node);
        if open_node.kind == CSharpKind::Indexer {
            self.add_named_symbol(
                open_node,
                SharedText::from(INDEXER_NAME),
                SymbolKind::Method,
                is_exported,
            );
        } else {
            self.add_symbol(open_node, SymbolKind::Method, is_exported);
        }
    }

    /// Reads a value of an enum. The value is a constant of the enum's type.
    pub(super) fn read_enum_member(&mut self, open_node: &OpenNode<'tree>) {
        if let Some(name_child) = self.find_child(open_node, CSHARP_FIELDS.name) {
            let field_fact = FieldFact {
                is_constant: true,
                ..self.start_field_fact(self.node_text(name_child.node), NO_FACT)
            };
            self.fact_builder.file_facts.fields.push(field_fact);
        }
    }
}
