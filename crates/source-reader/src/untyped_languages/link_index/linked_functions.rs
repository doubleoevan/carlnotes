//! Lists the functions and the methods of the link index with their results. The link knows nothing about the result of
//! most functions, so a function takes eight bytes and only a known result takes more.

use std::ops::Range;

use super::LinkedFunction;
use crate::name_table::FactId;
use crate::untyped_languages::facts::to_fact_id;
use crate::untyped_languages::value_types::ValueType;

/// Lists the results that many functions share. No round has read the first one yet, and each new function starts with
/// it. The other two have no known type, and the last one cannot change.
const SHARED_RESULTS: [FunctionResult; 3] = [
    FunctionResult {
        result_type: ValueType::PENDING,
        is_fixed: false,
    },
    FunctionResult {
        result_type: ValueType::UNKNOWN,
        is_fixed: false,
    },
    FunctionResult {
        result_type: ValueType::UNKNOWN,
        is_fixed: true,
    },
];

/// Holds what the link knows about the result of a function.
#[derive(Clone, Copy, Debug, PartialEq)]
struct FunctionResult {
    /// Holds the type of the result.
    result_type: ValueType,
    /// Says whether the function returns a number or fixed values alone.
    is_fixed: bool,
}

/// Holds the functions of a read, file by file.
#[derive(Clone, Debug)]
pub(super) struct LinkedFunctions {
    /// Lists the names of the functions.
    names: Vec<FactId>,
    /// Marks the result of each function in the list of the results.
    result_indexes: Vec<u32>,
    /// Lists the shared results and then each other one.
    results: Vec<FunctionResult>,
}

impl Default for LinkedFunctions {
    /// Starts with no function.
    fn default() -> Self {
        Self {
            names: Vec::new(),
            result_indexes: Vec::new(),
            results: SHARED_RESULTS.to_vec(),
        }
    }
}

impl LinkedFunctions {
    /// Counts the functions.
    pub(super) fn function_count(&self) -> usize {
        self.names.len()
    }

    /// Adds a function whose result no round has read yet.
    pub(super) fn add_function(&mut self, function_name: FactId) {
        self.names.push(function_name);
        self.result_indexes.push(0);
    }

    /// Returns the full name of a function, or a method's own name.
    pub(super) fn function_name(&self, function_id: usize) -> FactId {
        self.names[function_id]
    }

    /// Lists the names of a run of functions, or nothing for one that the list does not hold.
    pub(super) fn list_names(&self, function_indexes: Range<usize>) -> &[FactId] {
        self.names.get(function_indexes).unwrap_or_default()
    }

    /// Returns a function with its result.
    pub(super) fn find_function(&self, function_id: u32) -> Option<LinkedFunction> {
        let function_name = *self.names.get(function_id as usize)?;
        let result_index = *self.result_indexes.get(function_id as usize)?;
        let FunctionResult { result_type, is_fixed } = *self.results.get(result_index as usize)?;
        Some(LinkedFunction {
            name: function_name,
            result_type,
            has_fixed_result: is_fixed,
        })
    }

    /// Sets the result that a round read. A result that is not shared takes an entry of its own, which the next round
    /// writes again.
    pub(super) fn set_function_result(&mut self, function_id: u32, result_type: ValueType, is_fixed: bool) {
        let function_result = FunctionResult { result_type, is_fixed };
        let result_index = &mut self.result_indexes[function_id as usize];
        let shared_index = SHARED_RESULTS
            .iter()
            .position(|shared_result| *shared_result == function_result);

        // take a shared result, or write the function's own one
        if let Some(shared_index) = shared_index {
            *result_index = to_fact_id(shared_index);
        } else if (*result_index as usize) < SHARED_RESULTS.len() {
            // give the function an entry of its own
            *result_index = to_fact_id(self.results.len());
            self.results.push(function_result);
        } else {
            self.results[*result_index as usize] = function_result;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::type_ref::TypeRef;
    use crate::untyped_languages::value_types::ValueKind;

    #[test]
    fn keeps_a_result_of_its_own_for_each_function_with_a_known_one() {
        let mut linked_functions = LinkedFunctions::default();
        for function_name in [7, 8, 9] {
            linked_functions.add_function(function_name);
        }

        // read the first two functions twice, and leave the last one unread
        let row_type = ValueType::new(ValueKind::Row, TypeRef::project(1));
        let list_type = ValueType::new(ValueKind::Rows, TypeRef::project(2));
        for first_type in [row_type, list_type] {
            linked_functions.set_function_result(0, first_type, false);
            linked_functions.set_function_result(1, ValueType::UNKNOWN, true);
        }

        // the second round replaces the first result, and the functions share every other one
        let function_results = (0..4).map(|function_id| {
            let linked_function = linked_functions.find_function(function_id)?;
            Some((
                linked_function.name,
                linked_function.result_type,
                linked_function.has_fixed_result,
            ))
        });
        assert_eq!(
            function_results.collect::<Vec<_>>(),
            [
                Some((7, list_type, false)),
                Some((8, ValueType::UNKNOWN, true)),
                Some((9, ValueType::PENDING, false)),
                None,
            ]
        );
        assert_eq!(linked_functions.results.len(), SHARED_RESULTS.len() + 1);
        assert_eq!(linked_functions.list_names(1..3), [8, 9]);
    }
}
