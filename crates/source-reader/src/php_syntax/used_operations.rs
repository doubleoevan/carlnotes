//! Holds an operation with the value that its chain of calls starts at. The links and the checks compare both with the
//! rule lists.

mod query_calls;

use std::cell::OnceCell;

use crate::linked_checks::{NameSet, OperationList};
use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::facts::{EMPTY_LIST, PhpExpression, PhpOperation, UNKNOWN_EXPRESSION};
use crate::php_syntax::value_types::{ValueKind, ValueType};
use crate::php_syntax::value_typing::FileTyping;

/// Limits the calls that the search for the start of a chain goes back.
const MAXIMUM_CHAIN_CALLS: usize = 64;

/// Says what an operation does.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum OperationKind {
    /// Calls a method.
    Method,
    /// Calls a function.
    Function,
    /// Creates an object.
    Creation,
    /// Reads a property.
    Property,
}

/// Holds one call of the chain before an operation.
#[derive(Clone, Copy, Debug)]
pub struct ChainCall {
    /// Names the called method or the read property as the code writes it.
    pub member_name: FactId,
    /// Marks the list of the arguments.
    pub argument_list: FactId,
}

/// Holds one operation with what the link knows about it.
#[derive(Debug)]
pub struct UsedOperation {
    /// Holds the operation.
    pub php_operation: PhpOperation,
    /// Says what the operation does.
    pub operation_kind: OperationKind,
    /// Names the called method, the called function or the read property as the code writes it.
    pub operation_name: FactId,
    /// Marks the list of the arguments.
    pub argument_list: FactId,
    /// Marks the value that the operation is made on: an object, a class, or the class of a new object.
    pub object_value: FactId,
    /// Holds that value's type.
    pub object_type: ValueType,
    /// Holds the type of the value that the chain of calls starts at.
    pub root_type: ValueType,
    /// Marks that value.
    root_value: FactId,
    /// Lists the calls between that value and the operation.
    pub call_chain: Vec<ChainCall>,
    /// Keeps whether the operation runs a query once a check has asked.
    has_query: OnceCell<bool>,
}

impl UsedOperation {
    /// Reads every operation of a file.
    pub fn read_all_operations(file_typing: &FileTyping<'_, '_>) -> Vec<Self> {
        let php_operations = file_typing.file_facts.operations.iter();
        php_operations
            .filter_map(|php_operation| Self::read(file_typing, *php_operation))
            .collect()
    }

    /// Reads an operation by its value alone. Its line and the code around it stay unknown.
    pub fn read_call(file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Option<Self> {
        let php_operation = PhpOperation {
            expression: call_value,
            line: 0,
            context: NO_FACT,
            function: NO_FACT,
        };
        Self::read(file_typing, php_operation)
    }

    /// Reads an operation.
    pub fn read(file_typing: &FileTyping<'_, '_>, php_operation: PhpOperation) -> Option<Self> {
        let (operation_kind, object_value, operation_name, argument_list) =
            match file_typing.file_facts.expression(php_operation.expression) {
                PhpExpression::Call {
                    object_value,
                    method_name,
                    argument_list,
                } => (OperationKind::Method, object_value, method_name, argument_list),
                PhpExpression::FunctionCall {
                    function_name,
                    argument_list,
                    ..
                } => (
                    OperationKind::Function,
                    UNKNOWN_EXPRESSION,
                    function_name,
                    argument_list,
                ),
                PhpExpression::New {
                    class_value,
                    argument_list,
                } => (OperationKind::Creation, class_value, NO_FACT, argument_list),
                PhpExpression::Property {
                    object_value,
                    property_name,
                } => (OperationKind::Property, object_value, property_name, EMPTY_LIST),
                _ => return None,
            };
        let (root_value, call_chain) = find_chain_root(file_typing, object_value);

        // find the type that the member belongs to, because an API resource passes most members on to its row
        let object_type = file_typing.find_member_owner(object_value, operation_name);
        let root_type = if root_value == object_value {
            object_type
        } else {
            file_typing.value_type(root_value)
        };
        Some(Self {
            php_operation,
            operation_kind,
            operation_name,
            argument_list,
            object_value,
            object_type,
            root_type,
            root_value,
            call_chain,
            has_query: OnceCell::new(),
        })
    }

    /// Says whether a list names the operation, with the type that its chain starts at and the calls of the chain.
    pub fn is_listed(&self, file_typing: &FileTyping<'_, '_>, operation_list: &OperationList) -> bool {
        let link_index = file_typing.link_index;
        if self.operation_kind == OperationKind::Creation {
            let class_name = self.object_type.class.to_outside();
            return class_name
                .is_some_and(|class_name| operation_list.is_constructed(link_index.lower_name(class_name)));
        }

        // rule out most calls by their name
        let lower_name = link_index.lower_name(self.operation_name);
        if self.operation_kind != OperationKind::Method || !operation_list.has_name(lower_name) {
            return false;
        }

        // compare the calls between the root and the method in lower case
        let is_root_type = |type_name| link_index.is_type(self.root_type.class, type_name);
        operation_list.has_operation(is_root_type, &self.list_chain_names(file_typing), lower_name)
    }

    /// Says whether the operation calls one of the listed functions. A function of the project can have the name of a
    /// listed one, and then it is another function.
    pub fn is_listed_function(&self, file_typing: &FileTyping<'_, '_>, function_names: &NameSet) -> bool {
        self.operation_kind == OperationKind::Function
            && function_names.contains(&file_typing.link_index.lower_name(self.operation_name))
            && file_typing.called_function(self.php_operation.expression).is_none()
    }

    /// Says whether an earlier call of the chain has one of the names. The names are in lower case.
    pub fn follows_call(&self, file_typing: &FileTyping<'_, '_>, call_names: &NameSet) -> bool {
        let lower_chain = self.list_chain_names(file_typing);
        lower_chain.iter().any(|call_name| call_names.contains(call_name))
    }

    /// Lists the names of the chain's calls in lower case.
    fn list_chain_names(&self, file_typing: &FileTyping<'_, '_>) -> Vec<FactId> {
        let chain_calls = self.call_chain.iter();
        chain_calls
            .map(|chain_call| file_typing.link_index.lower_name(chain_call.member_name))
            .collect()
    }

    /// Says whether the operation calls a method that a class of the project declares itself, and not one of a listed
    /// library that the repository holds.
    pub fn calls_project_method(&self, file_typing: &FileTyping<'_, '_>) -> bool {
        let link_index = file_typing.link_index;
        let type_id = self.object_type.class.to_project();
        file_typing.called_function(self.php_operation.expression).is_some()
            && type_id
                .is_none_or(|type_id| link_index.is_project_method(type_id, link_index.lower_name(self.operation_name)))
    }

    /// Names the operation by the own name of its class, the calls of its chain and its own name, such as
    /// `Order::latest->get`. Never names an argument.
    pub fn describe_operation(&self, file_typing: &FileTyping<'_, '_>) -> String {
        let link_index = file_typing.link_index;
        let (first_type, relation_name) = match self.find_relation_owner(file_typing) {
            Some((owner_type, relation_name)) => (owner_type, Some(relation_name)),
            None => (self.root_type, None),
        };
        let class_text = link_index.own_class_name(first_type.class);
        let chain_names = self.call_chain.iter().map(|chain_call| chain_call.member_name);

        // write the name of each call of the chain
        let member_texts: Vec<&str> = relation_name
            .into_iter()
            .chain(chain_names)
            .chain([self.operation_name])
            .map(|member_name| link_index.own_name(member_name))
            .filter(|member_text| !member_text.is_empty())
            .collect();

        // return the class alone for a new object
        let member_text = member_texts.join("->");
        if class_text.is_empty() || member_text.is_empty() {
            return format!("{class_text}{member_text}");
        }

        // write two colons before the name of a call on a class
        let name_separator = if first_type.kind == ValueKind::ClassName {
            "::"
        } else {
            "->"
        };
        format!("{class_text}{name_separator}{member_text}")
    }

    /// Finds the object whose own member gives the rows that the chain starts at, and the member's name. So
    /// `$order->items()->count()` is named by the order and not by its items.
    fn find_relation_owner(&self, file_typing: &FileTyping<'_, '_>) -> Option<(ValueType, FactId)> {
        let is_own_call = file_typing.called_function(self.root_value).is_some();
        let (object_value, member_name) = match file_typing.file_facts.expression(self.root_value) {
            PhpExpression::Property {
                object_value,
                property_name,
            } => (object_value, property_name),
            PhpExpression::Call {
                object_value,
                method_name,
                ..
            } if is_own_call => (object_value, method_name),
            _ => return None,
        };

        // keep the member of a relation. any other one says less than the class of its value, and so does the property
        // that holds a resource's row
        let owner_type = file_typing.find_member_owner(object_value, member_name);
        let has_rows = self.root_type.holds_rows() || self.root_type.is_query();
        let is_relation = has_rows && file_typing.find_wrapped_row(object_value, member_name).is_none();
        (is_relation && !owner_type.class.is_none()).then_some((owner_type, member_name))
    }
}

/// Finds the value that a chain of calls starts at and the calls that lead from it to a value. A chain starts at a
/// declared value, at a class or at the result of a function of the read.
pub fn find_chain_root(file_typing: &FileTyping<'_, '_>, object_value: FactId) -> (FactId, Vec<ChainCall>) {
    let mut call_chain = Vec::new();
    let mut next_value = object_value;
    for _ in 0..MAXIMUM_CHAIN_CALLS {
        let value_type = file_typing.value_type(next_value);
        let can_be_call_result = value_type.kind == ValueKind::CallResult || value_type.is_query();

        // stop at a value that no library's call returned
        if !can_be_call_result || file_typing.called_function(next_value).is_some() {
            break;
        }

        // go back to the value that the call is made on
        next_value = match file_typing.file_facts.expression(next_value) {
            PhpExpression::Call {
                object_value,
                method_name,
                argument_list,
            } => {
                call_chain.push(ChainCall {
                    member_name: method_name,
                    argument_list,
                });
                object_value
            }

            // add the property of a library's object to the chain, because one of a class of the read has a type of its
            // own
            PhpExpression::Property {
                object_value,
                property_name,
            } if file_typing.value_type(object_value).class.to_outside().is_some() => {
                call_chain.push(ChainCall {
                    member_name: property_name,
                    argument_list: EMPTY_LIST,
                });
                object_value
            }

            // follow the value that gave the type
            PhpExpression::NamedArgument { argument_value, .. } => argument_value,
            PhpExpression::ChangedVariable {
                earlier_value,
                changing_call,
            } => {
                if file_typing.value_type(changing_call) == value_type {
                    changing_call
                } else {
                    earlier_value
                }
            }

            // follow the last choice that has the value's type
            PhpExpression::Choice(value_list) => {
                let mut choice_values = file_typing.file_facts.list_values(value_list).iter().rev();
                let typed_choice = choice_values.find(|choice_value| {
                    let choice_type = file_typing.value_type(**choice_value);
                    (choice_type.kind, choice_type.class) == (value_type.kind, value_type.class)
                });
                match typed_choice {
                    Some(typed_choice) => *typed_choice,
                    None => break,
                }
            }
            _ => break,
        };
    }
    call_chain.reverse();
    (next_value, call_chain)
}
