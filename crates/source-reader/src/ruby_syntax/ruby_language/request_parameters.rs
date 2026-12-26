//! Types the parameters that hold what a visitor sent: the data of an action in a channel and the arguments of a GraphQL
//! field.

use super::library_calls::is_library_type;
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, ParameterKey};
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the classes whose public methods get the data of a message as their first argument.
const CHANNEL_CLASSES: [&str; 2] = ["ActionCable::Channel::Base", "ApplicationCable::Channel"];

/// Lists the classes whose methods get the arguments of a field by their names.
const GRAPHQL_FIELD_CLASSES: [&str; 5] = [
    "GraphQL::Schema::Interface",
    "GraphQL::Schema::Mutation",
    "GraphQL::Schema::Object",
    "GraphQL::Schema::RelayClassicMutation",
    "GraphQL::Schema::Resolver",
];

/// Names the class of the values in a request.
const REQUEST_PARAMETERS_CLASS: &str = "ActionController::Parameters";

/// Types a parameter of a function of the file if the function's class gets it from a visitor.
pub(super) fn type_request_parameter(
    file_typing: &FileTyping<'_, '_>,
    function_index: FactId,
    parameter_key: ParameterKey,
) -> ValueType {
    let request_classes = match parameter_key {
        ParameterKey::Index(0) => &CHANNEL_CLASSES[..],
        ParameterKey::Index(_) => return ValueType::UNKNOWN,
        ParameterKey::Label(_) => &GRAPHQL_FIELD_CLASSES,
    };

    // look for the class around the function among the ones that handle requests
    let link_index = file_typing.link_index;
    let outer_type = file_typing.find_outer_type(function_index);
    if outer_type == NO_FACT {
        return ValueType::UNKNOWN;
    }
    let own_class = link_index.find_named_class(file_typing.linked_file, Expression::OwnObject(outer_type));
    let gets_request = link_index.class_roles(own_class).has(ClassRoles::CONTROLLER)
        && is_library_type(link_index, own_class, request_classes);

    // type the parameter like a value that a call on the request returns
    match link_index
        .name_table
        .find(REQUEST_PARAMETERS_CLASS)
        .filter(|_| gets_request)
    {
        Some(type_name) => ValueType::new(ValueKind::CallResult, TypeRef::outside(type_name)),
        None => ValueType::UNKNOWN,
    }
}
