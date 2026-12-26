//! Holds what the Security checks know about the results and the properties of the project.

use std::array;
use std::collections::HashMap;

/// Limits the checks whose unused arguments a result keeps. A check past the limit counts every argument as used.
const COUNTED_CHECKS: usize = 8;

/// Says for which checks the result of a function is safe. A check is marked by its index.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct FunctionResultSafety {
    /// Marks the checks for which the result can change only if one of the arguments can.
    pub passing_checks: u32,
    /// Marks the checks for which the result cannot change at all.
    pub fixed_checks: u32,
    /// Marks for each check the arguments that cannot reach the result, each by the bit of its index. A function can use
    /// an argument in a condition alone, or make it safe.
    pub unused_arguments: [u8; COUNTED_CHECKS],
    /// Says whether the result is surely a text. The function can build it, get it from a method for texts or take it
    /// from the request.
    pub is_query_text: bool,
    /// Says whether the result holds a value of the request.
    pub has_request_data: bool,
    /// Says whether the result is a text that a visitor sent, now or earlier. An object that gets such a text does not
    /// count.
    pub is_visitor_text: bool,
    /// Says whether the function adds something to one of its arguments, as `text << name` does.
    pub adds_to_argument: bool,
}

/// Finds what is known about the result of a function by the function's index. A function that is not in the map can
/// return anything.
pub type SafeFunctionResults = HashMap<u32, FunctionResultSafety>;

/// Says what a property keeps of what a visitor sent.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RequestDataKind {
    /// Marks a value of the request.
    Request,
    /// Marks a column of a row, which holds what an earlier request sent.
    Stored,
}

/// Finds what a property keeps of what a visitor sent by the property's index. Most properties keep nothing of it and
/// are not in the map.
pub type RequestDataProperties = HashMap<u32, RequestDataKind>;

impl FunctionResultSafety {
    /// Marks a result that is fixed for every check.
    pub const FIXED: Self = Self {
        passing_checks: u32::MAX,
        fixed_checks: u32::MAX,
        unused_arguments: [u8::MAX; COUNTED_CHECKS],
        is_query_text: false,
        has_request_data: false,
        is_visitor_text: false,
        adds_to_argument: false,
    };

    /// Marks a check for which the result can change only if an argument can, or not at all.
    pub fn add_safe_check(&mut self, check_index: usize, is_fixed: bool) {
        self.passing_checks |= 1 << check_index;
        self.fixed_checks |= u32::from(is_fixed) << check_index;
    }

    /// Marks arguments that cannot reach the result for a check.
    pub fn add_unused_arguments(&mut self, check_index: usize, unused_arguments: u8) {
        if let Some(check_arguments) = self.unused_arguments.get_mut(check_index) {
            *check_arguments |= unused_arguments;
        }
    }

    /// Says whether an argument can reach the result for a check. Nothing is known of those after the eighth one.
    pub fn uses_argument(self, check_index: usize, argument_index: usize) -> bool {
        let unused_arguments = self.unused_arguments.get(check_index).copied().unwrap_or_default();
        argument_index >= u8::BITS as usize || unused_arguments >> argument_index & 1 == 0
    }

    /// Says whether the result can change for a check only if one of the arguments can.
    pub fn passes_arguments(self, check_index: usize) -> bool {
        self.passing_checks >> check_index & 1 == 1
    }

    /// Says whether the result cannot change for a check.
    pub fn is_fixed(self, check_index: usize) -> bool {
        self.fixed_checks >> check_index & 1 == 1
    }

    /// Joins the results of two functions of which a call runs one.
    pub fn join_result(self, other_result: Self) -> Self {
        Self {
            passing_checks: self.passing_checks & other_result.passing_checks,
            fixed_checks: self.fixed_checks & other_result.fixed_checks,
            unused_arguments: array::from_fn(|check_index| {
                self.unused_arguments[check_index] & other_result.unused_arguments[check_index]
            }),
            is_query_text: self.is_query_text || other_result.is_query_text,
            has_request_data: self.has_request_data || other_result.has_request_data,
            is_visitor_text: self.is_visitor_text || other_result.is_visitor_text,
            adds_to_argument: self.adds_to_argument || other_result.adds_to_argument,
        }
    }
}
