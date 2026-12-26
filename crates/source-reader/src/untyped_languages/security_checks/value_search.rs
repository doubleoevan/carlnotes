//! Holds what the searches of the Security checks share: the values that a search still has to read, and the results
//! that a check keeps, so that it reads each value once.

use std::collections::{HashMap, HashSet};

use crate::name_table::FactId;
use crate::untyped_languages::facts::ParameterKey;
use crate::untyped_languages::rule_files::UnsafeValue;

/// Limits the values that a search with a limit reads.
const MAXIMUM_SEARCHED_VALUES: usize = 256;

/// Holds a value that a search reads.
#[derive(Clone, Copy, Debug)]
pub(super) struct SearchedValue {
    /// Marks the value.
    pub value: FactId,
    /// Says whether a function decodes the value afterward, as `urldecode` does. No escape inside it counts then.
    pub is_decoded: bool,
}

/// Holds the values that a search with a limit still has to read. The limit counts each value that the search adds, so
/// a search stays short even if each of its values is made of many others.
#[derive(Debug)]
pub(super) struct ValueSearch<Value> {
    /// Lists the values. The search reads the last one first.
    waiting_values: Vec<Value>,
    /// Counts the values that the search can still add.
    remaining_count: usize,
    /// Says whether the limit left a value out.
    pub is_incomplete: bool,
}

/// Holds a result for each value of a file, first for the value as the code writes it and then for the decoded one.
#[derive(Debug, Default)]
pub(super) struct ValueResults(Vec<[Option<bool>; 2]>);

/// Holds what the searches of one check found out about the values of a file.
#[derive(Debug, Default)]
pub(super) struct CheckResults {
    /// Says which values can change.
    pub changing_values: ValueResults,
    /// Says which properties and which calls are safe as a whole.
    pub safe_values: ValueResults,
    /// Lists the parameters that a search with fixed parameters came to, each with its function.
    pub reached_parameters: HashSet<(FactId, ParameterKey)>,
    /// Says which values are of a kind that an argument of the check counts.
    pub unsafe_values: HashMap<(UnsafeValue, FactId), bool>,
}

impl<Value> ValueSearch<Value> {
    /// Starts a search with one value.
    pub fn new(first_value: Value) -> Self {
        Self {
            waiting_values: vec![first_value],
            remaining_count: MAXIMUM_SEARCHED_VALUES - 1,
            is_incomplete: false,
        }
    }

    /// Returns the value to read next.
    pub fn next(&mut self) -> Option<Value> {
        self.waiting_values.pop()
    }

    /// Adds the parts of a value. The search reads the last one first, so the first ones stay out past the limit.
    pub fn add_value_parts(&mut self, value_parts: impl ExactSizeIterator<Item = Value>) {
        let left_out_count = value_parts.len().saturating_sub(self.remaining_count);
        self.remaining_count -= value_parts.len() - left_out_count;

        // drop what waited before the missing parts, because the search never comes to it
        if left_out_count > 0 {
            self.waiting_values.clear();
            self.is_incomplete = true;
        }
        self.waiting_values.extend(value_parts.skip(left_out_count));
    }
}

impl ValueResults {
    /// Returns the result for a value if a search has found one.
    pub fn get(&self, searched_value: SearchedValue) -> Option<bool> {
        let value_results = self.0.get(searched_value.value as usize)?;
        value_results[usize::from(searched_value.is_decoded)]
    }

    /// Keeps the result for a value.
    pub fn set(&mut self, searched_value: SearchedValue, check_result: bool) {
        let value_index = searched_value.value as usize;
        if value_index >= self.0.len() {
            self.0.resize(value_index + 1, [None; 2]);
        }
        self.0[value_index][usize::from(searched_value.is_decoded)] = Some(check_result);
    }

    /// Forgets the result for a value.
    pub fn forget_result(&mut self, searched_value: SearchedValue) {
        if let Some(value_results) = self.0.get_mut(searched_value.value as usize) {
            value_results[usize::from(searched_value.is_decoded)] = None;
        }
    }
}
