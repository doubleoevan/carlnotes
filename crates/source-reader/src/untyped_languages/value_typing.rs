//! Gives each value of a file its type. A value reads the ones that stand before it in the file, so one pass types most
//! files. Only a closure can stand before the list that it gets its elements from.

// the functions of the file, the arguments of a call, what the call returns, what a closure gets and what a library's
// method returns
mod arguments;
mod calls;
mod closure_parameters;
mod file_functions;
mod library_calls;

// the relations that a query loads by name or a row leads to, the row that a serializer gets, and the calls that start
// a query
mod loaded_relation_names;
mod relations;
mod resource_rows;
mod started_queries;

use std::cell::OnceCell;

use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{DeclaredType, Expression, FileFacts, TypeKind, to_fact_id};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};
use crate::untyped_languages::loaded_relations::{NO_RELATIONS_LOADED, RELATIONS_KNOWN_TO_CALLERS};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::passed_rows::{ReceivedRows, RowDestination};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
pub use crate::untyped_languages::value_typing::calls::to_result_type;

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
    pub file_facts: &'link FileFacts,
    /// Holds the rows that other code passes to a template's variables, to a serializer or to a parameter.
    pub received_rows: ReceivedRows,
    /// Holds the roles that the file's path gives its code.
    path_roles: ClassRoles,
    /// Lists the functions of the file in the order of the index once a step has asked.
    ordered_functions: OnceCell<Vec<u32>>,
    /// Holds the index of each function of the file among the functions of the read once a step has asked.
    function_ids: OnceCell<Vec<u32>>,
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
    /// Types the values of a file that gets no rows from other code.
    pub fn new(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link FileFacts,
    ) -> Self {
        let no_rows = ReceivedRows {
            is_last_check: true,
            ..ReceivedRows::default()
        };
        Self::with_received_rows(link_index, linked_file, file_facts, no_rows)
    }

    /// Types the values of a file that gets rows from other code.
    pub fn with_received_rows(
        link_index: &'link LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &'link FileFacts,
        received_rows: ReceivedRows,
    ) -> Self {
        let value_count = file_facts.expressions.len();
        let mut file_typing = Self {
            link_index,
            linked_file,
            file_facts,
            received_rows,
            path_roles: link_index.linked_language.path_roles(linked_file.path),
            ordered_functions: OnceCell::new(),
            function_ids: OnceCell::new(),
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

    /// Returns the type of what other code passes to a variable, to a serializer or to a parameter.
    pub fn type_received_rows(&self, row_destination: RowDestination) -> ValueType {
        let row_type = self.received_rows.row_types.get(&row_destination);
        row_type.map_or(ValueType::UNKNOWN, |row_type| ValueType {
            has_received_rows: true,
            ..*row_type
        })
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
        let value_expression = self.file_facts.expression(expression_id);
        match value_expression {
            Expression::Typed(declared_type) => self.type_declared_value(declared_type),
            Expression::ClassName(_) | Expression::OwnClass(_) | Expression::ParentClass(_) => {
                ValueType::new(ValueKind::ClassName, self.find_named_class(value_expression))
            }
            Expression::OwnObject(_) => self.type_own_object(self.find_named_class(value_expression)),
            Expression::New { class_value, .. } => self.link_index.type_object(self.value_type(class_value).class),

            // read the class that a constant names, or the value that it holds
            Expression::ConstantName {
                constant_name,
                namespace_name,
            } => {
                let linked_language = &self.link_index.linked_language;
                linked_language.type_constant(self, constant_name, namespace_name)
            }

            // return an object of the enum for each of its cases
            Expression::ClassConstant { class_value, .. } => {
                let class_type = self.value_type(class_value).class;
                let linked_type = class_type
                    .to_project()
                    .and_then(|type_id| self.link_index.linked_type(type_id));
                match linked_type.is_some_and(|linked_type| linked_type.kind == TypeKind::Enum) {
                    true => ValueType::new(ValueKind::Object, class_type),
                    false => ValueType::UNKNOWN,
                }
            }

            // read what other code passes to a template or to a method
            Expression::PassedVariable(variable_name) => {
                self.type_received_rows(RowDestination::Variable(variable_name))
            }
            Expression::Parameter {
                function_index,
                parameter_key,
            } => self.type_parameter(function_index, parameter_key),

            // read the elements of lists
            Expression::Element(list_value) => self.type_list(list_value).to_element(),
            Expression::ItemOf(list_value) => self.type_list(list_value).to_item(),
            Expression::Spread(list_value) => self.type_list(list_value).to_element(),
            Expression::AppendedList {
                earlier_list,
                added_item,
            } => match self.value_type(earlier_list) {
                ValueType {
                    kind: ValueKind::Unknown,
                    ..
                } => self.value_type(added_item).to_list(),
                list_type => list_type,
            },
            Expression::Array(value_list) => self.type_array(value_list),

            // follow the values that a value stands for
            Expression::NamedArgument { argument_value, .. } => self.value_type(argument_value),
            Expression::Choice(value_list) => {
                let choice_values = self.file_facts.list_values(value_list).iter();
                let choice_types = choice_values.map(|choice_value| self.value_type(*choice_value));
                choice_types.fold(ValueType::UNKNOWN, |known_type, choice_type| {
                    self.join_types(known_type, choice_type)
                })
            }

            // take the changed query for the variable of `$query->with('customer');`, which goes on with it
            Expression::ChangedVariable {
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
            Expression::ClosureParameter {
                context_id,
                parameter_index,
            } => self.type_closure_parameter(expression_id, context_id, parameter_index),

            // read the members and the calls
            Expression::Property {
                object_value,
                property_name,
            } => self
                .link_index
                .linked_language
                .type_property(self, object_value, property_name),
            Expression::Call {
                object_value,
                method_name,
                argument_list,
            } => {
                let link_index = self.link_index;
                link_index
                    .linked_language
                    .type_call(self, expression_id, object_value, method_name, argument_list)
            }
            Expression::FunctionCall {
                function_name,
                namespace_name,
                argument_list,
            } => self.type_function_call(expression_id, function_name, namespace_name, argument_list),
            _ => ValueType::UNKNOWN,
        }
    }

    /// Types a value by its declaration. If the link follows the callers of a parameter, their rows say which relations
    /// they bring until the last check.
    fn type_declared_value(&self, declared_type: DeclaredType) -> ValueType {
        let declared_value = self.link_index.type_declaration(self.linked_file, declared_type);
        let can_get_rows = self.link_index.language_data.keeps_query_rows && !self.received_rows.is_last_check;
        match can_get_rows && declared_value.class.to_project().is_some() {
            true => ValueType {
                relation_set_id: RELATIONS_KNOWN_TO_CALLERS,
                ..declared_value
            },
            false => declared_value,
        }
    }

    /// Types a value whose elements the code reads. A query of Ruby gives its rows to a loop.
    fn type_list(&self, list_value: FactId) -> ValueType {
        let list_type = self.value_type(list_value);
        if list_type.is_query() && self.link_index.language_data.has_query_items {
            return list_type.to_rows(ValueKind::Rows);
        }
        list_type
    }

    /// Types an array by its first item, or by the list that the code spreads into it first.
    fn type_array(&self, value_list: FactId) -> ValueType {
        let (item_pairs, _) = self.file_facts.list_values(value_list).as_chunks::<2>();
        for [_, item_value] in item_pairs {
            let Expression::Spread(spread_list) = self.file_facts.expression(*item_value) else {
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

    /// Types the object around the code, which is a class in a module that adds class methods. A model reads its relations
    /// without a query of its own, so its row brings what the file loads anywhere.
    fn type_own_object(&self, own_class: TypeRef) -> ValueType {
        if self.link_index.class_roles(own_class).has(ClassRoles::CLASS_MODULE) {
            return ValueType::new(ValueKind::ClassName, own_class);
        }

        // add the relations to a row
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
    fn find_named_class(&self, class_expression: Expression) -> TypeRef {
        self.link_index.find_named_class(self.linked_file, class_expression)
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
