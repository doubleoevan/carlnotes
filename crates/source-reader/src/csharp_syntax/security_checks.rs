//! Lists the Security candidates of one C# file: each operation of the rule file that gets a text, a path or an address
//! that can change.
//!
//! A literal, a constant, a number and a setting cannot change. Any other value can if a part of it can. What the code
//! puts into a list, a text or a member counts wherever the code does so.

// the reader's searches: whether a value can change, which values are fixed, what the code gives a value later, whether
// a visitor sent a value, what the parts of a path and of an address are, what any value is made of and where it comes
// from
mod changing_values;
mod known_values;
mod later_values;
mod request_values;
mod text_parts;
mod value_origins;
mod value_search;

use std::collections::{HashMap, HashSet};

use crate::csharp_syntax::listed_operations::has_whole_word;
use crate::csharp_syntax::security_checks::later_values::LaterValues;
use crate::csharp_syntax::security_checks::value_origins::ValueOrigin;
use crate::csharp_syntax::security_checks::value_search::{SearchKind, SearchStep};
use crate::csharp_syntax::security_lists::{CSharpSecurityLists, CheckedArgumentLists, SecurityCheckLists};
use crate::csharp_syntax::security_rule::UnsafeValue;
use crate::linked_checks::FoundCandidate;
use crate::typed_languages::check_candidates::UsedOperation;
use crate::typed_languages::facts::{
    FactId, FirstArgumentKind, OperationFact, OperationKind, TextKind, UNKNOWN_EXPRESSION,
};
use crate::typed_languages::value_typing::FileTyping;

/// Reads the Security candidates of one file.
struct SecurityReader<'typing, 'link, 'paths> {
    /// Types the file's values.
    file_typing: &'typing mut FileTyping<'link, 'paths>,
    /// Holds the Security lists.
    security_lists: &'link CSharpSecurityLists,
    /// Holds what the code gives each value after its start.
    later_values: LaterValues,
    /// Holds the names of the file's functions that the code gives to a route.
    route_handlers: HashSet<FactId>,
    /// Says for each function that a check asked about whether it gets its arguments from a request.
    request_handlers: HashMap<FactId, bool>,
    /// Says for each type that a check asked about whether it serves requests with every public method.
    handler_types: HashMap<FactId, bool>,
    /// Says for each value that a check asked about whether it holds data of a request.
    request_values: HashMap<FactId, bool>,
    /// Holds what each kind of search did at a value. Many values of a file can share their parts.
    known_search_steps: HashMap<(SearchKind, FactId), SearchStep>,
    /// Counts the looks at a value that the checks of the file took.
    checked_value_count: usize,
}

/// Holds the check that a search for a part that can change is for.
#[derive(Clone, Copy, Debug)]
struct CheckSearch<'link> {
    /// Holds the lists of the check.
    security_check: &'link SecurityCheckLists,
    /// Says whether a call around the value takes back what an escape did. No escape inside it counts then.
    is_decoded: bool,
}

/// Lists the Security candidates of one C# file.
pub(crate) fn list_csharp_security_candidates<'link>(
    file_typing: &mut FileTyping<'link, '_>,
    security_lists: &'link CSharpSecurityLists,
) -> Vec<FoundCandidate<'link>> {
    let operation_count = file_typing.file_facts().operations.len();
    let mut security_reader = SecurityReader {
        file_typing,
        security_lists,
        later_values: LaterValues::default(),
        route_handlers: HashSet::new(),
        request_handlers: HashMap::new(),
        handler_types: HashMap::new(),
        request_values: HashMap::new(),
        known_search_steps: HashMap::new(),
        checked_value_count: 0,
    };

    // read what the code gives a value later before any check asks about the value
    security_reader.read_later_values();
    let mut found_candidates = Vec::new();
    for operation_index in 0..operation_count {
        security_reader.read_operation(operation_index, &mut found_candidates);
    }
    found_candidates
}

impl<'link> SecurityReader<'_, 'link, '_> {
    /// Adds the candidates of one operation. Each check finds at most one.
    fn read_operation(&mut self, operation_index: usize, found_candidates: &mut Vec<FoundCandidate<'link>>) {
        let security_lists = self.security_lists;
        let Some(operation_fact) = self.file_typing.file_facts().operations.get(operation_index).copied() else {
            return;
        };
        if !security_lists.can_check_operation(&operation_fact) && !self.has_query_argument(&operation_fact) {
            return;
        }

        // find out what the operation calls
        let Some(used_operation) = UsedOperation::read(self.file_typing, operation_index) else {
            return;
        };

        // add a candidate for each check that finds an unsafe value, and mark a value that a visitor sent
        for security_check in &security_lists.checks {
            if let Some(unsafe_value) = self.find_unsafe_value(&used_operation, security_check) {
                let has_request_data = self.has_request_value(unsafe_value);
                found_candidates.push(FoundCandidate {
                    has_request_data,
                    ..used_operation.to_candidate(self.file_typing, &security_check.check_name)
                });
            }
        }
    }

    /// Finds the argument of an operation that counts for a check. Returns the unknown value for an operation that
    /// counts with no argument.
    fn find_unsafe_value(
        &mut self,
        used_operation: &UsedOperation,
        security_check: &'link SecurityCheckLists,
    ) -> Option<FactId> {
        let mut is_listed_operation = false;
        for checked_argument in &security_check.checked_arguments {
            if self.file_typing.is_library_call(used_operation)
                || !self.is_checked_operation(used_operation, checked_argument)
            {
                continue;
            }

            // return the first argument that counts for the check
            is_listed_operation = true;
            let unsafe_value =
                self.find_unsafe_argument(&used_operation.operation_fact, checked_argument, security_check);
            if unsafe_value.is_some() {
                return unsafe_value;
            }
        }

        // look for the text of a query in a call that the check does not list
        if is_listed_operation {
            None
        } else {
            self.find_query_argument(used_operation, security_check)
        }
    }

    /// Says whether an operation is one of the operations whose arguments a check reads.
    fn is_checked_operation(&self, used_operation: &UsedOperation, checked_argument: &CheckedArgumentLists) -> bool {
        let (operation_fact, extension_methods) = (&used_operation.operation_fact, &checked_argument.extensions);
        let is_listed_operation = match operation_fact.kind {
            OperationKind::Call | OperationKind::BareCall => {
                used_operation.is_listed(&checked_argument.operations)
                    || self.file_typing.is_extension_call(used_operation, extension_methods)
            }
            OperationKind::Construct => {
                // a type of the repository that extends a listed one has a constructor of its own
                let created_type = used_operation.operation_resolution.value_type;
                let created_names = self.file_typing.list_outside_names(created_type);
                created_type.base_type.to_outside().is_some()
                    && created_names
                        .iter()
                        .any(|type_name| checked_argument.operations.is_constructed(*type_name))
            }
            // the code of a type that declares the member itself says what becomes of the value
            OperationKind::Write => {
                used_operation.operation_resolution.found_member.is_none()
                    && checked_argument.written_members.has_operation(
                        |type_name| used_operation.root_names.contains(&type_name),
                        &[],
                        operation_fact.name,
                    )
            }
            OperationKind::Read => false,
        };
        is_listed_operation || self.is_operation_on_unknown_type(used_operation, checked_argument)
    }

    /// Says whether an operation calls or writes a member that counts on a value of any type that no rule lists and no
    /// file declares.
    fn is_operation_on_unknown_type(
        &self,
        used_operation: &UsedOperation,
        checked_argument: &CheckedArgumentLists,
    ) -> bool {
        let (operation_fact, operation_resolution) =
            (&used_operation.operation_fact, &used_operation.operation_resolution);

        // a member with a known type is listed by that type
        if !matches!(operation_fact.kind, OperationKind::Call | OperationKind::Write)
            || !checked_argument.members_of_unknown_types.contains(&operation_fact.name)
            || operation_resolution.found_member.is_some()
            || self.is_own_instance(operation_fact.receiver)
        {
            return false;
        }

        // the type of the value can be unknown
        !self.file_typing.is_known_type(operation_resolution.receiver_type)
    }

    /// Finds the first argument of a listed operation that counts for a check.
    fn find_unsafe_argument(
        &mut self,
        operation_fact: &OperationFact,
        checked_argument: &CheckedArgumentLists,
        security_check: &'link SecurityCheckLists,
    ) -> Option<FactId> {
        // a lambda that returns a text is no text
        if checked_argument.can_take_other_values && operation_fact.first_argument_kind == FirstArgumentKind::Lambda {
            return None;
        }

        // a method with another number of arguments does something else
        let is_other_call = checked_argument.has_one_argument && operation_fact.argument_count != 1;
        if is_other_call
            || (!checked_argument.type_members.is_empty() && !self.has_html_type(operation_fact, checked_argument))
        {
            return None;
        }

        // the address of a client is the value before the call
        let argument_values = self.file_typing.file_facts().list_arguments(operation_fact);
        let is_checked_address = checked_argument.should_check_receiver && self.is_address(operation_fact.receiver);
        let checked_receiver = is_checked_address.then_some(operation_fact.receiver);
        let argument_indexes = checked_argument.argument_indexes.iter();

        // take the arguments at the listed indexes
        let mut checked_values = checked_receiver
            .into_iter()
            .chain(argument_indexes.filter_map(|argument_index| argument_values.get(*argument_index).copied()));
        if checked_argument.unsafe_value != UnsafeValue::Any {
            // a shell reads each of its arguments as a command
            let is_shell = checked_argument.unsafe_value == UnsafeValue::Command
                && argument_values
                    .first()
                    .is_some_and(|program_name| self.has_text_start(*program_name, TextKind::Shell));

            // any other program gets a list of arguments as it is
            return checked_values.find(|argument_value| {
                (is_shell || !self.is_argument_list(*argument_value, checked_argument))
                    && self.is_unsafe(*argument_value, checked_argument, security_check)
            });
        }

        // an operation that builds any type counts with no argument too, unless a setting such as `None` turns it off
        let checked_value = checked_values.next().unwrap_or(UNKNOWN_EXPRESSION);
        let is_turned_off = match self.find_value_origin(checked_value) {
            ValueOrigin::Member { member_name, .. } => checked_argument.safe_value_names.contains(&member_name),
            _ => false,
        };
        (!is_turned_off).then_some(checked_value)
    }

    /// Says whether the code names HTML as the type of the content that an operation gets: in an argument, or in a
    /// member of the object that it writes to.
    fn has_html_type(&self, operation_fact: &OperationFact, checked_argument: &CheckedArgumentLists) -> bool {
        let argument_values = self.file_typing.file_facts().list_arguments(operation_fact);
        let is_html_type = |checked_value: &FactId| self.has_text_start(*checked_value, TextKind::HtmlType);
        if operation_fact.kind != OperationKind::Write && argument_values.iter().any(is_html_type) {
            return true;
        }

        // a member of the response holds the type
        checked_argument.type_members.iter().any(|type_member| {
            let type_values = self.list_member_values(operation_fact.receiver, *type_member);
            type_values.iter().any(is_html_type)
        })
    }

    /// Says whether an argument is a list of arguments for another program. No shell takes the list apart.
    fn is_argument_list(&mut self, checked_value: FactId, checked_argument: &CheckedArgumentLists) -> bool {
        checked_argument.unsafe_value == UnsafeValue::Command && self.is_list(checked_value)
    }

    /// Says whether an argument counts for a check.
    fn is_unsafe(
        &mut self,
        checked_value: FactId,
        checked_argument: &CheckedArgumentLists,
        security_check: &'link SecurityCheckLists,
    ) -> bool {
        if checked_argument.can_take_other_values && !self.is_text(checked_value) {
            return false;
        }
        match checked_argument.unsafe_value {
            UnsafeValue::Any => true,
            UnsafeValue::Changing | UnsafeValue::Command => self.can_change(checked_value, security_check),
            UnsafeValue::Request => {
                self.has_request_value(checked_value) && self.can_change(checked_value, security_check)
            }
            UnsafeValue::Path => self.can_change_path(checked_value, security_check),
            UnsafeValue::Host => self.can_change_host(checked_value, security_check),
        }
    }

    /// Says whether an argument of an operation is the text of a query and no constant. A write to a member of the
    /// class itself does not count.
    fn has_query_argument(&self, operation_fact: &OperationFact) -> bool {
        let file_facts = self.file_typing.file_facts();
        let is_own_write = operation_fact.kind == OperationKind::Write && self.is_own_instance(operation_fact.receiver);
        let argument_values = file_facts.list_arguments(operation_fact).iter();
        let mut changing_values = argument_values.filter(|argument_value| !file_facts.is_constant(**argument_value));
        !is_own_write && changing_values.any(|argument_value| self.is_query_text(*argument_value))
    }

    /// Finds the text of a query that can change among the arguments of a call that no list names. The name of the call
    /// has to say that it runs a query.
    fn find_query_argument(
        &mut self,
        used_operation: &UsedOperation,
        security_check: &'link SecurityCheckLists,
    ) -> Option<FactId> {
        let operation_fact = &used_operation.operation_fact;
        if security_check.query_text_words.is_empty() || !self.has_query_argument(operation_fact) {
            return None;
        }

        // a call such as `ExecuteSqlInterpolated` makes a parameter of each value inside an interpolated text. a joined
        // text gets no parameters, and a method of the repository makes none. a member of the repository only keeps the
        // text
        let is_declared = used_operation.operation_resolution.found_member.is_some();
        let is_safe_operation = if is_declared {
            operation_fact.kind == OperationKind::Write
        } else {
            operation_fact.first_argument_kind == FirstArgumentKind::InterpolatedText
                && security_check.parameter_operations.contains(&operation_fact.name)
        };

        // the name of the call has to say that it takes a query
        let called_text = self.file_typing.link_index().name_table.text(operation_fact.name);
        if is_safe_operation || !has_whole_word(called_text, &security_check.query_text_words) {
            return None;
        }

        // take the first text of a query that can change
        let mut argument_values = self
            .file_typing
            .file_facts()
            .list_arguments(operation_fact)
            .iter()
            .copied();

        // leave out what is no text, and a text that can only be what the code says
        argument_values.find(|argument_value| {
            self.is_query_text(*argument_value)
                && self.is_text(*argument_value)
                && self.can_change(*argument_value, security_check)
        })
    }
}
