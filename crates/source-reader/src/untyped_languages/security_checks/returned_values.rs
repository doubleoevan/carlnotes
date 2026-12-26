//! Says for which checks the results of a file's functions are safe, so that a check can follow a call into the function.

use std::cell::{Cell, RefCell};
use std::ops::Range;

use super::SecurityReader;
use super::kept_properties::{find_later_property_id, read_request_data_properties};
use crate::name_table::FactId;
use crate::untyped_languages::facts::{MAXIMUM_RETURNED_VALUES, ParameterKey, to_fact_id};
use crate::untyped_languages::link_index::FileValues;
use crate::untyped_languages::linked_rules::{SecurityCheck, SecurityLists};
use crate::untyped_languages::result_safety::{FunctionResultSafety, RequestDataKind, SafeFunctionResults};
use crate::untyped_languages::value_typing::FileTyping;

/// Limits the passes over the functions of a file. Each one follows the calls between them one function further.
const MAXIMUM_FUNCTION_PASSES: usize = 8;

/// Limits how often the functions of a file are read again because another property holds a value of the request.
const MAXIMUM_PROPERTY_PASSES: usize = 3;

/// Holds a function whose result a later pass over the file can still change.
pub(super) struct WaitingFunction<'facts> {
    /// Marks the function.
    function_id: u32,
    /// Marks it among the functions of its file.
    function_index: FactId,
    /// Lists the values that it returns.
    returned_values: &'facts [FactId],
    /// Lists the waiting functions of the file that the search through these values came to.
    asked_functions: Vec<u32>,
    /// Says whether the next pass has to read the values, because the result of an asked function has changed.
    has_new_result: bool,
}

/// Holds what the searches through the functions of a file still need while the link reads their results. Any other
/// search needs nothing, because every result is known then.
#[derive(Debug, Default)]
pub(super) struct UnfinishedResults {
    /// Marks the functions of the file.
    own_functions: Range<u32>,
    /// Says for each function of the file whether a later pass can still change its result.
    waiting_marks: Vec<bool>,
    /// Lists the waiting functions that the search came to.
    asked_functions: RefCell<Vec<u32>>,
    /// Marks the first property after those of the file.
    pub later_property_id: u32,
    /// Says whether a search came to a function of another file with no known result, or to a property of a later one.
    pub needs_other_file: Cell<bool>,
}

/// Reads the results of the functions of a file for every check, and what its properties keep of what a visitor sent.
/// Also says whether one of them needs another file that is not known yet.
pub fn read_safe_results(file_typing: &FileTyping<'_, '_>) -> (FileValues, bool) {
    let mut file_values = FileValues::default();
    let mut needs_other_file = false;
    let Some(security_lists) = &file_typing.link_index.linked_rules.security_lists else {
        return (file_values, needs_other_file);
    };

    // read both again if another property holds a value of the request, because a function can return it
    let mut known_count = 0;
    for _ in 0..MAXIMUM_PROPERTY_PASSES {
        needs_other_file |= read_function_results(file_typing, security_lists, &mut file_values);
        needs_other_file |= read_request_data_properties(file_typing, security_lists, &mut file_values);

        // count the properties that a function can return a value of the request from
        let mut request_data_kinds = file_values.request_data_properties.values();
        let request_count = request_data_kinds
            .by_ref()
            .filter(|request_data_kind| **request_data_kind == RequestDataKind::Request)
            .count();

        // stop once no property is new
        if request_count == known_count {
            break;
        }
        known_count = request_count;
    }
    (file_values, needs_other_file)
}

/// Sets the results of the functions of a file for every check. Says whether one of them needs a function or a property
/// of another file that is not known yet.
fn read_function_results(
    file_typing: &FileTyping<'_, '_>,
    security_lists: &SecurityLists,
    file_values: &mut FileValues,
) -> bool {
    let link_index = file_typing.link_index;
    let mut safe_results = SafeFunctionResults::default();
    let mut waiting_functions = Vec::new();

    // read the functions in the order of their ids. a declared number is safe for every check. leave out a function
    // with more values than the facts keep, because it can return any other one too
    for (function_id, function_index) in link_index.list_function_ids(file_typing.linked_file, file_typing.file_facts) {
        let function_fact = &file_typing.file_facts.functions[function_index as usize];
        if function_fact.return_type.is_number {
            safe_results.insert(function_id, FunctionResultSafety::FIXED);
        } else if (1..MAXIMUM_RETURNED_VALUES).contains(&function_fact.returned_values.len()) {
            waiting_functions.push(WaitingFunction {
                function_id,
                function_index,
                returned_values: &function_fact.returned_values,
                asked_functions: Vec::new(),
                has_new_result: true,
            });
        }
    }

    let mut needs_other_file = false;
    for _ in 0..MAXIMUM_FUNCTION_PASSES {
        let start_reader = || SecurityReader {
            file_results: safe_results.clone(),
            file_properties: file_values.request_data_properties.clone(),
            unfinished_results: UnfinishedResults::new(file_typing, &waiting_functions),
            ..SecurityReader::new(file_typing, security_lists)
        };
        let mut result_reader = ResultReader::new(start_reader);
        let mut pass_results = SafeFunctionResults::default();

        // read each function that has a new result to look at
        let changed_functions = waiting_functions.iter_mut();
        for waiting_function in changed_functions.filter(|waiting_function| waiting_function.has_new_result) {
            let result_safety = result_reader.read_result(waiting_function);
            waiting_function.asked_functions = result_reader.take_asked_functions();

            // keep a result that differs from the one of an earlier pass
            let function_id = waiting_function.function_id;
            let known_result = result_reader.fixed_argument_reader.find_known_result(function_id);
            if result_safety != known_result.unwrap_or_default() {
                pass_results.insert(function_id, result_safety);
            }
        }
        let unfinished_results = &result_reader.fixed_argument_reader.unfinished_results;
        needs_other_file |= unfinished_results.needs_other_file.get();

        // stop waiting with a function that asked for no other waiting one
        waiting_functions.retain_mut(|waiting_function| {
            let mut asked_functions = waiting_function.asked_functions.iter();
            waiting_function.has_new_result = asked_functions.any(|asked_id| pass_results.contains_key(asked_id));
            !waiting_function.asked_functions.is_empty()
        });

        // give the results to the next pass, which reads the functions that asked for one of them
        safe_results.extend(pass_results);
        let mut changed_functions = waiting_functions.iter();
        if !changed_functions.any(|waiting_function| waiting_function.has_new_result) {
            break;
        }
    }

    // set the results
    file_values.safe_results = safe_results;
    needs_other_file
}

impl UnfinishedResults {
    /// Starts a pass over the functions of a file or over its properties.
    pub fn new(file_typing: &FileTyping<'_, '_>, waiting_functions: &[WaitingFunction<'_>]) -> Self {
        let function_count = file_typing.file_facts.functions.len();
        let first_function_id = file_typing.linked_file.first_function_id;
        let mut waiting_marks = vec![false; function_count];
        for waiting_function in waiting_functions {
            waiting_marks[(waiting_function.function_id - first_function_id) as usize] = true;
        }
        Self {
            own_functions: first_function_id..first_function_id + to_fact_id(function_count),
            waiting_marks,
            later_property_id: find_later_property_id(file_typing),
            ..Self::default()
        }
    }

    /// Says whether the link still reads the results of the file's functions.
    pub fn is_reading_results(&self) -> bool {
        !self.waiting_marks.is_empty()
    }

    /// Counts the waiting functions that the searches since the last function came to.
    pub fn count_asked_functions(&self) -> usize {
        self.asked_functions.borrow().len()
    }

    /// Keeps a function that a search came to if its result can still change.
    fn add_asked_function(&self, function_id: u32, has_known_result: bool) {
        if !self.own_functions.contains(&function_id) {
            let needs_other_file = self.needs_other_file.get() || !has_known_result;
            self.needs_other_file.set(needs_other_file);
            return;
        }

        // look the function of the file up by its index
        let function_index = (function_id - self.own_functions.start) as usize;
        if self.waiting_marks[function_index] {
            self.asked_functions.borrow_mut().push(function_id);
        }
    }
}

/// Reads the values that the functions of a file return, once with fixed arguments and once with any.
struct ResultReader<'typing, 'link, 'read> {
    /// Counts the parameters of the functions as fixed.
    fixed_argument_reader: SecurityReader<'typing, 'link, 'read>,
    /// Counts the parameters as values that can change.
    changing_argument_reader: SecurityReader<'typing, 'link, 'read>,
}

impl<'typing, 'link, 'read> ResultReader<'typing, 'link, 'read> {
    /// Starts with two readers that know the results of the earlier passes.
    fn new(start_reader: impl Fn() -> SecurityReader<'typing, 'link, 'read>) -> Self {
        Self {
            fixed_argument_reader: SecurityReader {
                has_fixed_parameters: true,
                ..start_reader()
            },
            changing_argument_reader: start_reader(),
        }
    }

    /// Reads the values that one function returns.
    fn read_result(&mut self, waiting_function: &WaitingFunction<'_>) -> FunctionResultSafety {
        let returned_values = waiting_function.returned_values;
        let fixed_argument_reader = &mut self.fixed_argument_reader;
        let mut result_safety = FunctionResultSafety {
            is_query_text: returned_values
                .iter()
                .any(|returned_value| fixed_argument_reader.is_query_text(*returned_value)),
            has_request_data: returned_values
                .iter()
                .any(|returned_value| fixed_argument_reader.holds_request_value(*returned_value)),
            adds_to_argument: returned_values
                .iter()
                .any(|returned_value| fixed_argument_reader.is_changed_argument(*returned_value)),
            ..FunctionResultSafety::default()
        };

        // rule out most functions with one search that knows the escapes of every check
        let security_lists = fixed_argument_reader.security_lists;
        if fixed_argument_reader.can_change_any(returned_values, &security_lists.widest_check) {
            result_safety.is_visitor_text = returned_values
                .iter()
                .any(|returned_value| fixed_argument_reader.is_visitor_text(*returned_value));
            return result_safety;
        }

        // ask for each check on its own
        for security_check in &security_lists.checks {
            if !fixed_argument_reader.can_change_any(returned_values, security_check) {
                let is_fixed = !self
                    .changing_argument_reader
                    .can_change_any(returned_values, security_check);
                let unused_arguments = match is_fixed {
                    true => u8::MAX,
                    false => {
                        fixed_argument_reader.find_unused_arguments(waiting_function.function_index, security_check)
                    }
                };

                // give the check that joins them the result of each one
                for check_index in [security_check.check_index, security_lists.widest_check.check_index] {
                    result_safety.add_safe_check(check_index, is_fixed);
                    result_safety.add_unused_arguments(check_index, unused_arguments);
                }
            }
        }

        // a function with no safe check has the plain result
        result_safety
    }

    /// Returns the waiting functions that the last search came to. The reader with fixed arguments has read every value
    /// that the other one asks about.
    fn take_asked_functions(&mut self) -> Vec<u32> {
        self.changing_argument_reader.unfinished_results.asked_functions.take();
        self.fixed_argument_reader.unfinished_results.asked_functions.take()
    }
}

impl SecurityReader<'_, '_, '_> {
    /// Says whether one of several values can change.
    fn can_change_any(&mut self, checked_values: &[FactId], security_check: &SecurityCheck) -> bool {
        checked_values
            .iter()
            .any(|checked_value| self.can_change_value(*checked_value, security_check))
    }

    /// Returns the arguments that a search through the result of a function did not come to, each as the bit of its
    /// index. Returns none for a function that takes any number of them, and in a language whose results the link does
    /// not follow.
    fn find_unused_arguments(&self, function_index: FactId, security_check: &SecurityCheck) -> u8 {
        let file_typing = self.file_typing;
        let follows_results = file_typing.link_index.language_data.follows_built_texts;
        if !follows_results || file_typing.file_facts.variadic_functions.contains(&function_index) {
            return 0;
        }

        // mark each argument that the search did not come to
        let reached_parameters = &self.check_results[security_check.check_index].reached_parameters;
        let unused_indexes = (0..u8::BITS).filter(|argument_index| {
            let parameter_key = ParameterKey::Index(*argument_index);
            !reached_parameters.contains(&(function_index, parameter_key))
        });

        // set its bit
        unused_indexes.fold(0, |unused_arguments, argument_index| {
            unused_arguments | 1 << argument_index
        })
    }

    /// Returns what is known about the result of a function of the read. Keeps the function as one that the search has
    /// asked for if its result can still change.
    pub(super) fn find_result_safety(&self, function_id: u32) -> FunctionResultSafety {
        let known_result = self.find_known_result(function_id);
        self.unfinished_results
            .add_asked_function(function_id, known_result.is_some());
        known_result.unwrap_or_default()
    }

    /// Returns what an earlier step has found out about the result of a function of the read.
    fn find_known_result(&self, function_id: u32) -> Option<FunctionResultSafety> {
        let file_result = self.file_results.get(&function_id);
        let known_result = file_result.or_else(|| self.file_typing.link_index.safe_results.get(&function_id));
        known_result.copied()
    }
}
