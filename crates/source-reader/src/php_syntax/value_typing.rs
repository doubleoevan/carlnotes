//! Gives each value of a PHP file its type. A value reads the ones that stand before it in the file, so one pass types
//! most files. Only a closure can stand before the list that it gets its elements from.

// the arguments of a call, what the call returns, what a closure gets, what a library's method returns, the relations
// that a query loads by name or a row leads to, the row that an API resource gets, and the calls that start a query
mod arguments;
mod calls;
mod closure_parameters;
mod library_calls;
mod loaded_relation_names;
mod relations;
mod resource_rows;
mod started_queries;

use std::collections::HashMap;

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{PhpExpression, PhpFileFacts, PhpTypeKind, to_fact_id};
use crate::php_syntax::link_index::{LinkIndex, LinkedFile};
use crate::php_syntax::loaded_relations::NO_RELATIONS_LOADED;
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::passed_rows::RowDestination;
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::type_ref::TypeRef;

/// Limits the passes over the values of a file. Two passes type the closure of an `array_map`, and each further one
/// types a closure inside it.
const MAXIMUM_PASSES: usize = 4;

/// Holds the types of one file's values.
#[derive(Debug)]
pub struct FileTyping<'link, 'read> {
    /// Holds every declaration of the read.
    pub link_index: &'link LinkIndex<'read>,
    /// Holds the file.
    pub linked_file: LinkedFile<'read>,
    /// Holds the file's facts.
    pub file_facts: &'link PhpFileFacts,
    /// Holds the rows that other files pass to a template's variables or to the file's API resources.
    pub received_rows: HashMap<RowDestination, ValueType>,
    /// Holds the type of each value.
    value_types: Vec<ValueType>,
    /// Marks the function that each call reaches, or none.
    called_functions: Vec<u32>,
    /// Lists the functions of each call that can reach the functions of several files.
    pub candidate_functions: Vec<u32>,
    /// Lists the later values that a pass read, each with the type that it had.
    later_types: Vec<(FactId, ValueType)>,
}

impl<'link, 'read> FileTyping<'link, 'read> {
    /// Types the values of a file.
    pub fn new(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link PhpFileFacts,
    ) -> Self {
        Self::with_received_rows(link_index, linked_file, file_facts, HashMap::new())
    }

    /// Types the values of a file that gets rows from other files.
    pub fn with_received_rows(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link PhpFileFacts,
        received_rows: HashMap<RowDestination, ValueType>,
    ) -> Self {
        let value_count = file_facts.expressions.len();
        let mut file_typing = Self {
            link_index,
            linked_file,
            file_facts,
            received_rows,
            value_types: vec![ValueType::UNKNOWN; value_count],
            called_functions: vec![NO_FACT; value_count],
            candidate_functions: Vec::new(),
            later_types: Vec::new(),
        };

        // read the values again until each type stays, because the closure of
        // `array_map(fn ($order) => ..., Order::all())` stands before its list
        for _ in 0..MAXIMUM_PASSES {
            file_typing.type_values();

            // stop if no type changed after a closure read it
            let mut later_types = file_typing.later_types.iter();
            if later_types.all(|(value_id, read_type)| file_typing.value_type(*value_id) == *read_type) {
                break;
            }
        }
        file_typing
    }

    /// Returns the type of a value.
    pub fn value_type(&self, expression_id: FactId) -> ValueType {
        self.value_types
            .get(expression_id as usize)
            .copied()
            .unwrap_or_default()
    }

    /// Types a value that a function returns. The object around the code counts as the one that the function is called
    /// on.
    pub fn type_returned_value(&self, returned_value: FactId) -> ValueType {
        let is_own_object = match self.file_facts.expression(returned_value) {
            PhpExpression::OwnObject(_) => true,
            PhpExpression::New { class_value, .. } => {
                matches!(self.file_facts.expression(class_value), PhpExpression::OwnClass(_))
            }
            _ => false,
        };
        if is_own_object {
            ValueType {
                kind: ValueKind::CalledObject,
                ..ValueType::UNKNOWN
            }
        } else {
            self.value_type(returned_value)
        }
    }

    /// Returns the index of the class that declares a function of the file, or none.
    pub fn find_outer_type(&self, function_index: FactId) -> FactId {
        let php_function = self.file_facts.functions.get(function_index as usize);
        php_function.map_or(NO_FACT, |php_function| php_function.owner)
    }

    /// Returns the roles of the class that declares a function of the file.
    pub fn find_outer_roles(&self, function_index: FactId) -> ClassRoles {
        let outer_type = self.find_outer_type(function_index);
        if outer_type == NO_FACT {
            return ClassRoles::default();
        }
        let type_id = self.linked_file.first_type_id + outer_type;
        self.link_index.class_roles(TypeRef::project(type_id))
    }

    /// Returns the function that a call reaches.
    pub fn called_function(&self, expression_id: FactId) -> Option<u32> {
        let called_function = self.called_functions.get(expression_id as usize).copied();
        called_function.filter(|function_id| *function_id != NO_FACT)
    }

    /// Types every value in its order.
    fn type_values(&mut self) {
        self.later_types.clear();
        self.candidate_functions.clear();
        let assigned_relation_set_id = self.linked_file.assigned_relation_set_id;
        for expression_id in 0..to_fact_id(self.file_facts.expressions.len()) {
            let mut value_type = self.type_expression(expression_id);

            // add the relations that `$item->setRelation('order', $order)` sets. they count for every row of the file,
            // no matter what its query loads
            if assigned_relation_set_id != NO_RELATIONS_LOADED && value_type.holds_rows() {
                let loaded_relations = &self.link_index.loaded_relations;
                value_type.relation_set_id =
                    loaded_relations.add_relation_set(value_type.relation_set_id, assigned_relation_set_id);
            }
            self.value_types[expression_id as usize] = value_type;
        }
    }

    /// Types one value.
    fn type_expression(&mut self, expression_id: FactId) -> ValueType {
        let php_expression = self.file_facts.expression(expression_id);
        match php_expression {
            PhpExpression::Typed(declared_type) => self.link_index.type_declaration(self.linked_file, declared_type),
            PhpExpression::ClassName(_) | PhpExpression::OwnClass(_) | PhpExpression::ParentClass(_) => {
                ValueType::new(ValueKind::ClassName, self.find_named_class(php_expression))
            }
            PhpExpression::OwnObject(_) => self.type_own_object(self.find_named_class(php_expression)),
            PhpExpression::New { class_value, .. } => self.link_index.type_object(self.value_type(class_value).class),

            // return an object of the enum for each of its cases
            PhpExpression::ClassConstant { class_value, .. } => {
                let class_type = self.value_type(class_value).class;
                let linked_type = class_type
                    .to_project()
                    .and_then(|type_id| self.link_index.linked_type(type_id));
                match linked_type.is_some_and(|linked_type| linked_type.kind == PhpTypeKind::Enum) {
                    true => ValueType::new(ValueKind::Object, class_type),
                    false => ValueType::UNKNOWN,
                }
            }

            // read what the code that renders a template passes to it
            PhpExpression::PassedVariable(variable_name) => {
                let received_rows = self.received_rows.get(&RowDestination::Variable(variable_name));
                received_rows.copied().unwrap_or_default()
            }

            // read the elements of lists
            PhpExpression::Element(list_value) => self.value_type(list_value).to_element(),
            PhpExpression::ItemOf(list_value) => self.value_type(list_value).to_item(),
            PhpExpression::Spread(list_value) => self.value_type(list_value).to_element(),
            PhpExpression::AppendedList {
                earlier_list,
                added_item,
            } => match self.value_type(earlier_list) {
                ValueType {
                    kind: ValueKind::Unknown,
                    ..
                } => self.value_type(added_item).to_list(),
                list_type => list_type,
            },
            PhpExpression::Array(value_list) => self.type_array(value_list),

            // follow the values that a value stands for
            PhpExpression::NamedArgument { argument_value, .. } => self.value_type(argument_value),
            PhpExpression::Choice(value_list) => {
                let choice_values = self.file_facts.list_values(value_list).iter();
                let choice_types = choice_values.map(|choice_value| self.value_type(*choice_value));
                choice_types.fold(ValueType::UNKNOWN, |known_type, choice_type| {
                    self.join_types(known_type, choice_type)
                })
            }

            // take the changed query for the variable of `$query->with('customer');`, which goes on with it
            PhpExpression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                let (value_type, changed_type) = (self.value_type(earlier_value), self.value_type(changing_call));
                let has_same_kind = value_type.is_query() && changed_type.is_query()
                    || value_type.holds_rows() && changed_type.kind == value_type.kind;
                match has_same_kind {
                    true => changed_type,
                    false => value_type,
                }
            }

            // read the parameter of a closure from the call that takes the closure
            PhpExpression::ClosureParameter {
                context_id,
                parameter_index,
            } => self.type_closure_parameter(expression_id, context_id, parameter_index),

            // read the members and the calls
            PhpExpression::Property {
                object_value,
                property_name,
            } => self.type_property(object_value, property_name),
            PhpExpression::Call {
                object_value,
                method_name,
                argument_list,
            } => self.type_call(expression_id, object_value, method_name, argument_list),
            PhpExpression::FunctionCall {
                function_name,
                namespace_name,
                argument_list,
            } => self.type_function_call(expression_id, function_name, namespace_name, argument_list),
            _ => ValueType::UNKNOWN,
        }
    }

    /// Types an array by its first item, or by the list that the code spreads into it first.
    fn type_array(&self, value_list: FactId) -> ValueType {
        let (item_pairs, _) = self.file_facts.list_values(value_list).as_chunks::<2>();
        for [_, item_value] in item_pairs {
            let PhpExpression::Spread(spread_list) = self.file_facts.expression(*item_value) else {
                return self.value_type(*item_value).to_list();
            };

            // read the next item if the list has no known type
            let list_type = self.value_type(spread_list);
            if list_type.kind != ValueKind::Unknown {
                return list_type;
            }
        }
        ValueType::UNKNOWN
    }

    /// Types the object around the code. A model reads its relations without a query of its own, so its row brings what
    /// the file loads anywhere.
    fn type_own_object(&self, own_class: TypeRef) -> ValueType {
        let object_type = self.link_index.type_object(own_class);
        if !object_type.holds_rows() {
            return object_type;
        }
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            relation_set_id: loaded_relations
                .add_relation_set(self.linked_file.declared_relation_set_id, object_type.relation_set_id),
            ..object_type
        }
    }

    /// Returns the class that a value names.
    fn find_named_class(&self, php_expression: PhpExpression) -> TypeRef {
        self.link_index.find_named_class(self.linked_file, php_expression)
    }

    /// Joins the types of two values of which the program takes one. The later one wins if both tell as much. A value
    /// with no known type can still say what the rows of the other one bring.
    pub fn join_types(&self, first_type: ValueType, second_type: ValueType) -> ValueType {
        let (better_type, other_type) = if second_type.detail_rank() >= first_type.detail_rank() {
            (second_type, first_type)
        } else {
            (first_type, second_type)
        };

        // join both types. an element of an unknown list stays an element if a declaration types it
        let is_other_type_unknown = other_type.kind == ValueKind::Unknown;
        let has_same_kind_rank = better_type.detail_rank() / 2 == other_type.detail_rank() / 2;
        let loaded_relations = &self.link_index.loaded_relations;
        ValueType {
            is_limited: better_type.is_limited || other_type.is_limited,
            is_item: better_type.is_item || is_other_type_unknown && other_type.is_item,
            relation_set_id: if has_same_kind_rank || is_other_type_unknown {
                loaded_relations.join_relation_sets(better_type.relation_set_id, other_type.relation_set_id)
            } else {
                better_type.relation_set_id
            },
            ..better_type
        }
    }
}
