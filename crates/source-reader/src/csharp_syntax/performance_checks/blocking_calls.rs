//! Finds the calls that block a thread that serves requests, and a client that each call creates anew.

use super::PerformanceReader;
use crate::linked_checks::OperationList;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{
    ContextFact, ContextKind, Expression, FactId, FunctionFact, NO_FACT, OperationFact, OperationKind,
    to_operation_index,
};

/// Names the method that a program starts with.
const MAIN_METHOD: &str = "Main";

/// Says what the lambdas around code say about the thread that runs it.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct LambdaThread {
    /// Says whether the code has to leave its thread free. It is empty if no lambda decides that.
    must_not_block: Option<bool>,
    /// Says whether the code belongs to a route.
    is_in_route: bool,
}

/// Says which listed values a function takes or extends.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct ListedParameters {
    /// Says whether the function takes the request that a middleware gets.
    has_request: bool,
    /// Says whether the function takes a value that only the start of a program has.
    has_startup_value: bool,
}

impl PerformanceReader<'_, '_, '_> {
    /// Adds an operation that blocks its thread where the thread has to stay free, and a client that each call of a
    /// method creates.
    pub(super) fn read_blocking_operation(&mut self, operation_index: usize, used_operation: &UsedOperation) {
        let blocking_lists = &self.performance_lists.blocking_request;
        let operation_fact = &used_operation.operation_fact;
        let is_blocking = self.is_blocking_wait(operation_index, used_operation)
            || used_operation.is_listed(&blocking_lists.blocking_operations);

        // a client blocks nothing, but each new one opens connections of its own
        let is_candidate = if used_operation.operation_resolution.is_construction {
            self.is_client_creation(used_operation) && self.is_created_for_each_call(operation_index, operation_fact)
        } else {
            // any other operation has to block a thread that serves requests
            is_blocking && self.must_not_block(operation_fact)
        };
        if is_candidate {
            self.add_candidate(&blocking_lists.check_name, used_operation);
        }
    }

    /// Says whether an operation waits for a task without giving its thread back. A task that is done makes nothing
    /// wait.
    fn is_blocking_wait(&self, operation_index: usize, used_operation: &UsedOperation) -> bool {
        let operation_fact = &used_operation.operation_fact;
        let task_operations = &self.performance_lists.blocking_request.task_operations;
        let is_task = used_operation.operation_resolution.receiver_type.is_task;
        is_task
            && task_operations.contains(&operation_fact.name)
            && !self.is_done(operation_index, operation_fact.receiver)
    }

    /// Says whether the file asks a task whether it is done before an operation waits for it. A call such as
    /// `GetAwaiter` returns the same task.
    fn is_done(&self, operation_index: usize, task_id: FactId) -> bool {
        let file_facts = self.file_typing.file_facts();
        let value_type_lists = &self.file_typing.link_index().linked_rules.value_type_lists;
        let waited_task = match file_facts.expression(task_id) {
            Expression::Result {
                receiver_id,
                member_name,
            } if value_type_lists.is_same_task_call(member_name) => receiver_id,
            _ => task_id,
        };

        // a member of a value has one key wherever the code reads it
        let first_check_index = self.done_tasks.get(&file_facts.to_value_key(waited_task));
        first_check_index.is_some_and(|check_index| *check_index < operation_index)
    }

    /// Finds what the lambdas around the code of each loop and of each lambda say about its thread. The innermost one
    /// that says something decides.
    pub(super) fn read_lambda_threads(&mut self) {
        let blocking_lists = &self.performance_lists.blocking_request;
        for context_fact in &self.file_typing.file_facts().contexts {
            // the loop or the lambda around this one is earlier in the list
            let mut lambda_thread = self.thread_of_context(context_fact.parent);
            if context_fact.kind == ContextKind::Lambda {
                // a lambda of a route serves requests
                let is_route = blocking_lists.request_operations.contains(&context_fact.name);
                lambda_thread.is_in_route |= is_route;

                // work on another thread keeps no request waiting
                if self.is_lambda_of_operation(context_fact, &blocking_lists.background_operations) {
                    lambda_thread.must_not_block = Some(false);
                } else if context_fact.is_async || is_route {
                    lambda_thread.must_not_block = Some(true);
                }
            }

            // keep it for the lambdas inside this one
            self.lambda_threads.push(lambda_thread);
        }
    }

    /// Returns what the lambdas around code say about its thread. No lambda is around code outside every context.
    fn thread_of_context(&self, context_id: FactId) -> LambdaThread {
        let lambda_thread = self.lambda_threads.get(context_id as usize);
        lambda_thread.copied().unwrap_or_default()
    }

    /// Says whether the code around an operation serves a request or is async itself.
    fn must_not_block(&mut self, operation_fact: &OperationFact) -> bool {
        if let Some(must_not_block) = self.thread_of_context(operation_fact.context).must_not_block {
            return must_not_block;
        }

        // ask the function around the code
        let function_id = operation_fact.function;
        let used_function = self.file_typing.file_facts().functions.get(function_id as usize);
        used_function.is_some_and(|function_fact| {
            !self.is_main(function_fact)
                && (function_fact.is_suspend || self.is_request_code(function_id, function_fact))
        })
    }

    /// Says whether a lambda is what a listed operation of a type runs.
    fn is_lambda_of_operation(&mut self, context_fact: &ContextFact, operation_list: &OperationList) -> bool {
        if !operation_list.has_name(context_fact.name) {
            return false;
        }
        let receiver_type = self.file_typing.type_of(context_fact.receiver);
        let receiver_names = self.file_typing.list_outside_names(receiver_type);
        operation_list.has_operation(|type_name| receiver_names.contains(&type_name), &[], context_fact.name)
    }

    /// Says whether a program starts with a function.
    fn is_main(&self, function_fact: &FunctionFact) -> bool {
        self.file_typing.link_index().name_table.text(function_fact.name) == MAIN_METHOD
    }

    /// Says whether a function serves requests, as a method of a controller, of a page or of a hub does. The method of
    /// a middleware that gets the request does too.
    fn is_request_code(&mut self, function_id: FactId, function_fact: &FunctionFact) -> bool {
        let middleware_names = &self.performance_lists.blocking_request.middleware_names;
        self.is_handler_type(function_fact.owner)
            || (middleware_names.contains(&function_fact.name)
                && self.find_listed_parameters(function_id, function_fact).has_request)
    }

    /// Says whether an attribute or a base class marks a type of the file whose methods serve requests.
    fn is_handler_type(&mut self, type_id: FactId) -> bool {
        if let Some(is_handler_type) = self.handler_types.get(&type_id) {
            return *is_handler_type;
        }

        // look at each attribute of the type
        let blocking_lists = &self.performance_lists.blocking_request;
        let type_fact = self.file_typing.file_facts().types.get(type_id as usize);
        let is_handler_type = type_fact.is_some_and(|type_fact| {
            let has_attribute = type_fact.annotations.iter().any(|annotation_fact| {
                self.file_typing
                    .is_visible_attribute(&blocking_lists.handler_attributes, annotation_fact.name)
            });

            // the name of the base class can be one of the listed types
            let own_type = self.file_typing.type_of_local(type_id);
            has_attribute
                || self
                    .file_typing
                    .has_listed_type(own_type, &blocking_lists.handler_types)
        });

        // remember the result, because every operation of the type can ask for it
        self.handler_types.insert(type_id, is_handler_type);
        is_handler_type
    }

    /// Says whether a construction creates a client with connections of its own. One that gets a handler shares the
    /// connections of the handler, unless the code creates that too.
    fn is_client_creation(&mut self, used_operation: &UsedOperation) -> bool {
        let created_type = used_operation.operation_resolution.value_type;
        let client_types = &self.performance_lists.blocking_request.client_types;
        if !self.file_typing.has_listed_type(created_type, client_types) {
            return false;
        }

        // a client that gets a handler from elsewhere shares its connections
        let file_facts = self.file_typing.file_facts();
        let first_argument = file_facts.first_argument(&used_operation.operation_fact);
        first_argument.is_none_or(|argument_id| self.find_creation(argument_id).is_some())
    }

    /// Finds the index of the operation that creates a value. A value from elsewhere has none.
    pub(super) fn find_creation(&self, expression_id: FactId) -> Option<usize> {
        let file_facts = self.file_typing.file_facts();
        let created_id = match file_facts.expression(expression_id) {
            Expression::Typed { origin_id, .. } => origin_id,
            _ => expression_id,
        };
        to_operation_index(created_id).filter(|operation_index| {
            let creation_operation = file_facts.operations.get(*operation_index);
            creation_operation.is_some_and(|operation_fact| operation_fact.kind == OperationKind::Construct)
        })
    }

    /// Says whether code creates a client for each call of a method. The code of a field, of a constructor and of the
    /// start of the program runs once, and a client that a field holds stays. A new controller serves each request, so
    /// its constructor counts.
    fn is_created_for_each_call(&mut self, operation_index: usize, operation_fact: &OperationFact) -> bool {
        let file_facts = self.file_typing.file_facts();
        let function_id = operation_fact.function;

        // the code of a constructor or of a field creates the client once, unless each request gets a new object
        let used_function = file_facts.functions.get(function_id as usize);
        self.thread_of_context(operation_fact.context).is_in_route
            || used_function.is_some_and(|function_fact| {
                if function_fact.name == NO_FACT {
                    return !function_fact.is_private && self.is_request_code(function_id, function_fact);
                }

                // a method creates one for each call, unless it keeps the client or starts the program
                !self.is_main(function_fact)
                    && !self.stored_clients.contains(&operation_index)
                    && !self
                        .find_listed_parameters(function_id, function_fact)
                        .has_startup_value
            })
    }

    /// Finds which listed values a function takes or extends.
    fn find_listed_parameters(&mut self, function_id: FactId, function_fact: &FunctionFact) -> ListedParameters {
        if let Some(listed_parameters) = self.listed_parameters.get(&function_id) {
            return *listed_parameters;
        }

        // an extension method has the value that it extends beside its other parameters
        let blocking_lists = &self.performance_lists.blocking_request;
        let mut listed_parameters = ListedParameters::default();
        let extended_type = [&function_fact.extension_receiver];

        // compare the type of each parameter with both lists
        for written_type in function_fact.parameters.iter().chain(extended_type) {
            let parameter_type = self.file_typing.file_scope.type_of_written(*written_type);
            for type_name in self.file_typing.list_outside_names(parameter_type) {
                listed_parameters.has_request |= blocking_lists.middleware_parameter_types.contains(&type_name);
                listed_parameters.has_startup_value |= blocking_lists.startup_types.contains(&type_name);
            }
        }

        // remember the result, because every operation of the function can ask for it
        self.listed_parameters.insert(function_id, listed_parameters);
        listed_parameters
    }
}
