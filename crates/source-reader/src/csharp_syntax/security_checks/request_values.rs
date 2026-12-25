//! Says whether a value of a C# file holds data that a visitor sent.

use super::SecurityReader;
use super::value_origins::ValueOrigin;
use super::value_search::{SearchKind, SearchStep};
use crate::csharp_syntax::extension_fit::is_interface_name;
use crate::linked_checks::OperationList;
use crate::typed_languages::check_candidates::to_own_name;
use crate::typed_languages::facts::{AnnotationFact, Expression, FactId, FunctionFact, NO_FACT, NamedValue};
use crate::typed_languages::value_types::ValueType;

/// Limits the names of one value that a check reads.
const MAXIMUM_VALUE_NAMES: usize = 64;

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Says whether a part of a value comes straight from a visitor.
    pub(super) fn has_request_value(&mut self, checked_value: FactId) -> bool {
        if let Some(is_known) = self.request_values.get(&checked_value) {
            return *is_known;
        }

        // a number of a request holds no text, and neither does a key
        let has_request_value = self.search_parts(checked_value, SearchKind::Request, |security_reader, value_part| {
            let value_type = security_reader.type_of(value_part);
            if security_reader.is_number_or_key(value_part, value_type) {
                return SearchStep::PassOver;
            }

            // look inside any value that is no data of a request
            if security_reader.is_request_data(value_part, value_type) {
                SearchStep::Found
            } else {
                SearchStep::GoInside
            }
        });

        // remember the result, because many checks ask for the same value
        self.request_values.insert(checked_value, has_request_value);
        has_request_value
    }

    /// Says whether a value is of a type that holds what a visitor sent.
    pub(super) fn has_request_type(&self, value_type: ValueType) -> bool {
        let request_types = &self.security_lists.request_data.request_types;
        !value_type.is_type_name && self.file_typing.has_listed_type(value_type, request_types)
    }

    /// Says whether a value is the place where the code gets the data of a visitor: the request, a member that the
    /// request fills or a parameter of a function that serves requests.
    fn is_request_data(&mut self, checked_value: FactId, value_type: ValueType) -> bool {
        if self.has_request_type(value_type) {
            return true;
        }

        // the framework fills some members of a class, and some members of a value hold input
        match self.find_value_origin(checked_value) {
            ValueOrigin::Member {
                receiver_value,
                member_name,
            } => {
                // a member of the class itself has no value before it
                let own_expression = self.file_typing.file_facts().expression(receiver_value);
                let is_filled_member = if let Expression::Own(own_type) = own_expression {
                    self.is_bound_member(own_type, member_name)
                } else {
                    let input_members = &self.security_lists.request_data.input_members;
                    self.is_listed_member(receiver_value, member_name, input_members)
                };

                // the name of a member of an unknown type can say so too
                is_filled_member || self.is_request_of_unknown_type(checked_value, member_name)
            }
            ValueOrigin::Call(origin_call) => self.is_request_call(checked_value, origin_call.name),
            _ => self.is_handler_parameter(checked_value) && !self.is_service_type(value_type),
        }
    }

    /// Says whether a list names a member of a value.
    pub(super) fn is_listed_member(
        &mut self,
        receiver_value: FactId,
        member_name: FactId,
        listed_members: &OperationList,
    ) -> bool {
        if !listed_members.has_name(member_name) {
            return false;
        }
        let receiver_type = self.type_of(receiver_value);
        let receiver_names = self.file_typing.list_outside_names(receiver_type);
        listed_members.has_operation(|type_name| receiver_names.contains(&type_name), &[], member_name)
    }

    /// Says whether a request fills a member of the type around the code. An attribute of the member or of the type
    /// says so.
    fn is_bound_member(&self, own_type: FactId, member_name: FactId) -> bool {
        let file_facts = self.file_typing.file_facts();
        let mut own_fields = file_facts.fields.iter();
        let own_field = own_fields.find(|field_fact| field_fact.owner == own_type && field_fact.name == member_name);
        let Some(own_field) = own_field else {
            return false;
        };

        // one listed attribute is enough
        let type_fact = file_facts.types.get(own_type as usize);
        let type_annotations = type_fact.map_or(&[][..], |type_fact| &type_fact.annotations);
        let bound_attributes = &self.security_lists.request_data.bound_attributes;

        // look at the attributes of the member and of its type
        let mut member_annotations = own_field.annotations.iter().chain(type_annotations);
        member_annotations.any(|member_annotation| {
            self.file_typing
                .is_visible_attribute(bound_attributes, member_annotation.name)
        })
    }

    /// Says whether a member holds a request whose type nothing tells, as `Request` does in a class whose base type no
    /// file declares and no rule lists.
    fn is_request_of_unknown_type(&mut self, checked_value: FactId, member_name: FactId) -> bool {
        self.security_lists.request_data.request_members.contains(&member_name) && self.is_untyped(checked_value)
    }

    /// Says whether a call returns what a visitor sent or writes it into an argument, as `TryUpdateModelAsync(order)`
    /// does in a controller.
    pub(super) fn is_request_call(&mut self, checked_value: FactId, called_name: FactId) -> bool {
        self.security_lists.request_data.request_calls.contains(&called_name) && self.is_untyped(checked_value)
    }

    /// Says whether nothing tells what a member or a call yields: no rule lists its type, no file declares it and the
    /// code gives it no value.
    fn is_untyped(&mut self, checked_value: FactId) -> bool {
        !self.has_later_values(checked_value)
            && self.type_of(checked_value).to_awaited().is_none()
            && self.file_typing.find_origin_member(checked_value).is_none()
    }

    /// Says whether a value is a parameter of a function that gets its arguments from a request.
    fn is_handler_parameter(&mut self, checked_value: FactId) -> bool {
        let route_operations = &self.security_lists.request_data.route_operations;
        let file_facts = self.file_typing.file_facts();
        self.list_names(checked_value).iter().any(|named_value| {
            // the parameter belongs to the lambda of a route or to a method
            let declaring_lambda = file_facts.contexts.get(named_value.context as usize);
            declaring_lambda.is_some_and(|declaring_lambda| route_operations.contains(&declaring_lambda.name))
                || self.is_request_handler(named_value.function)
        })
    }

    /// Lists the names that the code gives a value.
    pub(super) fn list_names(&self, checked_value: FactId) -> &'link [NamedValue] {
        let named_values = &self.file_typing.file_facts().named_values;
        let first_index = named_values.partition_point(|named_value| named_value.value < checked_value);
        let last_index = named_values.partition_point(|named_value| named_value.value <= checked_value);
        let last_index = last_index.min(first_index + MAXIMUM_VALUE_NAMES);
        named_values.get(first_index..last_index).unwrap_or_default()
    }

    /// Says whether a function gets its arguments from a request. The result is remembered, because every parameter
    /// of the function asks for it.
    fn is_request_handler(&mut self, function_id: FactId) -> bool {
        if let Some(is_known) = self.request_handlers.get(&function_id) {
            return *is_known;
        }
        let used_function = self.file_typing.file_facts().functions.get(function_id as usize);
        let is_request_handler = used_function.is_some_and(|function_fact| {
            // a route names its handler. any other handler is a public method
            let is_route_handler = self.route_handlers.contains(&function_fact.name);
            function_fact.name != NO_FACT
                && (is_route_handler || (function_fact.is_public && self.is_handler_method(function_fact)))
        });
        self.request_handlers.insert(function_id, is_request_handler);
        is_request_handler
    }

    /// Says whether the framework calls a public method with the data of a request.
    fn is_handler_method(&mut self, function_fact: &FunctionFact) -> bool {
        if self.is_handler_type(function_fact.owner)
            || self.has_handler_attribute(&function_fact.annotations)
            || self.has_handler_parameter(function_fact)
        {
            return true;
        }

        // a page runs only the methods with one of the listed starts
        let request_data = &self.security_lists.request_data;
        let function_name = self.file_typing.link_index().name_table.text(function_fact.name);
        let mut handler_starts = request_data.page_handler_starts.iter();
        let owner_type = self.file_typing.type_of_local(function_fact.owner);
        handler_starts.any(|handler_start| function_name.starts_with(handler_start.as_str()))
            && self.file_typing.has_listed_type(owner_type, &request_data.page_types)
    }

    /// Says whether a type of the file serves requests with every public method, as a controller, a hub and an
    /// endpoint do. An attribute of the type can say so too.
    fn is_handler_type(&mut self, type_id: FactId) -> bool {
        if let Some(is_known) = self.handler_types.get(&type_id) {
            return *is_known;
        }

        // look for a listed type that the own type is, and for a listed attribute
        let type_fact = self.file_typing.file_facts().types.get(type_id as usize);
        let own_type = self.file_typing.type_of_local(type_id);
        let listed_types = &self.security_lists.request_data.handler_types;
        let is_handler_type = self.file_typing.has_listed_type(own_type, listed_types)
            || type_fact.is_some_and(|type_fact| self.has_handler_attribute(&type_fact.annotations));

        // remember the result, because every method of the type asks for it
        self.handler_types.insert(type_id, is_handler_type);
        is_handler_type
    }

    /// Says whether one of several attributes marks a method or a type that serves requests.
    fn has_handler_attribute(&self, annotation_facts: &[AnnotationFact]) -> bool {
        let handler_attributes = &self.security_lists.request_data.handler_attributes;
        annotation_facts.iter().any(|annotation_fact| {
            self.file_typing
                .is_visible_attribute(handler_attributes, annotation_fact.name)
        })
    }

    /// Says whether a method has a parameter that only the method of a request gets. The class of a gRPC service
    /// extends generated code, so no other type says what the method does.
    fn has_handler_parameter(&mut self, function_fact: &FunctionFact) -> bool {
        let handler_parameter_types = &self.security_lists.request_data.handler_parameter_types;
        function_fact.parameters.iter().any(|written_type| {
            let parameter_type = self.file_typing.file_scope.type_of_written(*written_type);
            self.file_typing
                .has_listed_type(parameter_type, handler_parameter_types)
        })
    }

    /// Says whether a parameter of a type gets a service of the app and no data.
    fn is_service_type(&self, value_type: ValueType) -> bool {
        let service_types = &self.security_lists.request_data.service_types;
        self.file_typing.has_listed_type(value_type, service_types) || self.is_app_interface(value_type)
    }

    /// Says whether a value is a service that the type around the code keeps in a member or gets in its constructor.
    pub(super) fn is_own_service(&mut self, checked_value: FactId) -> bool {
        let is_injected_value = match self.find_value_origin(checked_value) {
            ValueOrigin::Member { receiver_value, .. } => self.is_own_instance(receiver_value),
            ValueOrigin::Other(Expression::Value(_)) => self.is_constructor_parameter(checked_value),
            _ => false,
        };
        if !is_injected_value {
            return false;
        }
        let value_type = self.type_of(checked_value);
        self.is_app_interface(value_type)
    }

    /// Says whether a value is a parameter of a constructor, which has no name of its own.
    pub(super) fn is_constructor_parameter(&self, checked_value: FactId) -> bool {
        let file_functions = &self.file_typing.file_facts().functions;
        self.list_names(checked_value).iter().any(|named_value| {
            let taking_function = file_functions.get(named_value.function as usize);
            taking_function.is_some_and(|taking_function| taking_function.name == NO_FACT)
        })
    }

    /// Says whether a type is an interface of the app or of a package. An interface of .NET, such as
    /// `IEnumerable<string>`, is none, and neither is one that holds what a visitor sent.
    fn is_app_interface(&self, value_type: ValueType) -> bool {
        !self.is_platform_type(value_type.base_type)
            && !self.has_request_type(value_type)
            && is_interface_name(self.to_own_type_name(value_type))
    }

    /// Returns the own name of a value's type.
    pub(super) fn to_own_type_name(&self, value_type: ValueType) -> &'link str {
        let link_index = self.file_typing.link_index();
        let project_type = value_type
            .base_type
            .to_project()
            .and_then(|type_id| link_index.project_types.get(type_id));
        let type_name = match project_type {
            Some(project_type) => project_type.name,
            None => value_type.base_type.to_outside().unwrap_or(NO_FACT),
        };
        to_own_name(link_index.name_table.text(type_name))
    }
}
