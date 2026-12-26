//! Types what a Ruby file passes on to a template or to a method, and lists the rows that a call gives to the parameters
//! of a method of the read.

use super::RubyLanguage;
use super::template_functions::can_call_helpers;
use crate::name_table::FactId;
use crate::ruby_syntax::relation_names::to_snake_case;
use crate::ruby_syntax::template_paths::is_template_path;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::ParameterKey;
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::passed_rows::{PassedRow, RowDestination};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the method that gets the arguments of a new object.
const CREATING_METHOD: &str = "initialize";

/// Names the class method of a view component that makes one for each row of a list.
const COLLECTION_METHOD: &str = "with_collection";

/// Ends the name of a view component. The parameter for the rows of a list has the rest of the name.
const COMPONENT_END: &str = "_component";

impl RubyLanguage<'_> {
    /// Lists the rows that a call passes to the parameters of a method of the read.
    pub(super) fn list_passed_arguments(
        &self,
        file_typing: &FileTyping<'_, '_>,
        used_operation: &UsedOperation,
    ) -> Vec<PassedRow> {
        let passed_types = list_row_arguments(file_typing, used_operation.argument_list);
        if passed_types.is_empty() {
            return Vec::new();
        }

        // find the method, which is the constructor for a new object
        let link_index = file_typing.link_index;
        let object_class = used_operation.object_type.class;
        let creates_object = used_operation.operation_kind == OperationKind::Creation;
        let makes_components = link_index.name_table.text(used_operation.operation_name) == COLLECTION_METHOD;
        let called_method = match creates_object || makes_components {
            true => find_constructor(link_index, object_class),
            false => file_typing.called_function(used_operation.operation_fact.expression),
        };

        // find the file that gets the rows
        let Some(method_id) = called_method else {
            return Vec::new();
        };
        let Some(method_file) = link_index.function_file(method_id) else {
            return Vec::new();
        };
        let to_passed_row = |parameter_key, value_type| PassedRow {
            file_id: method_file.file_id,
            row_destination: RowDestination::Parameter(method_id, parameter_key),
            value_type,
        };

        // give each component one row of the list
        if makes_components {
            let row_label = self.find_collection_label(link_index, object_class);
            let list_type = passed_types.first().map(|(_, list_type)| *list_type);
            let component_row = row_label
                .zip(list_type)
                .map(|(row_label, list_type)| to_passed_row(ParameterKey::Label(row_label), to_row_type(list_type)));
            return component_row.into_iter().collect();
        }

        // keep the mark of an element only for an object that a page shows. the candidate of any other method stands at
        // the call in the loop
        // ponytail: a passed query counts as limited, because no check follows the parameter back to the query
        let shows_object = creates_object && writes_page(file_typing);
        let passed_rows = passed_types.into_iter().map(|(parameter_key, value_type)| {
            let is_item = value_type.is_item && shows_object;
            to_passed_row(parameter_key, ValueType { is_item, ..value_type })
        });
        passed_rows.collect()
    }

    /// Types an instance variable of a class. If no declaration types it, the value that the file gives it can hold what
    /// other code passes to `initialize`.
    pub(super) fn type_instance_variable(
        &self,
        file_typing: &FileTyping<'_, '_>,
        type_id: u32,
        variable_name: FactId,
    ) -> ValueType {
        let own_property = file_typing.link_index.find_property(type_id, variable_name);
        let value_type = own_property.map_or(ValueType::UNKNOWN, |own_property| own_property.value_type);
        if value_type.kind != ValueKind::Unknown || file_typing.received_rows.row_types.is_empty() {
            return value_type;
        }

        // take the value of the variable in this file
        let type_index = type_id.wrapping_sub(file_typing.linked_file.first_type_id);
        let own_property_fact = file_typing.file_facts.find_property(type_index, variable_name);
        own_property_fact.map_or(ValueType::UNKNOWN, |own_property_fact| {
            file_typing.value_type(own_property_fact.assigned_value)
        })
    }

    /// Finds the parameter by which a view component gets each row of a list: the one that the class names, or the one of
    /// the component's name.
    fn find_collection_label(&self, link_index: &LinkIndex<'_>, component_class: TypeRef) -> Option<FactId> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let type_id = component_class.to_project()?;
        let named_label = ruby_declarations.template_functions.find_collection_label(type_id);

        // take the component's own name with no ending
        named_label.or_else(|| {
            let class_name = link_index.own_name(link_index.linked_type(type_id)?.name);
            let component_name = to_snake_case(class_name);
            let label_name = component_name.strip_suffix(COMPONENT_END).unwrap_or(&component_name);
            link_index.name_table.find(label_name)
        })
    }
}

/// Returns the type of a value for the code that gets it. A query counts as limited there, because the candidate stands
/// at the code that builds it, and rows count as read. The relation of an element of a loop is another one in each round.
pub(super) fn to_passed_type(file_typing: &FileTyping<'_, '_>, passed_value: FactId) -> ValueType {
    let value_type = file_typing.value_type(passed_value);
    let is_query = value_type.is_query();
    let belongs_to_element = value_type.is_relation
        && UsedOperation::read_call(file_typing, passed_value)
            .is_some_and(|relation_call| relation_call.root_type.is_item);
    ValueType {
        is_limited: value_type.is_limited || is_query,
        is_lazy: value_type.is_lazy && is_query,
        is_item: value_type.is_item || belongs_to_element,
        ..value_type
    }
}

/// Returns the row that code gets for each element of a list. One row stays as it is.
pub(super) fn to_row_type(value_type: ValueType) -> ValueType {
    if value_type.is_query() || value_type.kind == ValueKind::Rows {
        return ValueType {
            is_item: true,
            ..value_type.to_rows(ValueKind::Row)
        };
    }
    value_type
}

/// Says whether the code of a file writes a part of a page, so that an object that it makes shows what it gets.
fn writes_page(file_typing: &FileTyping<'_, '_>) -> bool {
    let (link_index, file_path) = (file_typing.link_index, file_typing.linked_file.path);
    is_template_path(file_path) || can_call_helpers(link_index, file_path)
}

/// Lists the arguments of a call that hold rows or a query of a model of the read, each with the parameter that gets it.
pub(super) fn list_row_arguments(
    file_typing: &FileTyping<'_, '_>,
    argument_list: FactId,
) -> Vec<(ParameterKey, ValueType)> {
    let named_arguments = file_typing.list_named_arguments(argument_list).into_iter();
    let row_arguments = named_arguments.filter(|(_, argument_value)| {
        let value_type = file_typing.value_type(*argument_value);
        (value_type.holds_rows() || value_type.is_query()) && value_type.class.to_project().is_some()
    });

    // type each argument for the code that gets it
    row_arguments
        .map(|(parameter_key, argument_value)| (parameter_key, to_passed_type(file_typing, argument_value)))
        .collect()
}

/// Finds the constructor of a class in the read.
fn find_constructor(link_index: &LinkIndex<'_>, object_class: TypeRef) -> Option<u32> {
    let creating_method = link_index.name_table.find(CREATING_METHOD)?;
    link_index.find_method(object_class.to_project()?, creating_method)
}
