//! Follows the values of a file's variables. The last assignment before the walk's position decides, and an assignment
//! in code that may not run leaves the value before it possible.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use super::FactBuilder;
use crate::untyped_languages::facts::{DeclaredType, Expression, FactId};

/// Limits the open blocks of a function. The code of a deeper block belongs to the last open one.
const MAXIMUM_OPEN_BLOCKS: usize = 64;

/// Limits the closures around a variable that the search for its value goes through.
const MAXIMUM_OUTER_SCOPES: usize = 64;

/// Holds the value of one variable.
#[derive(Clone, Copy, Debug)]
struct VariableBinding {
    /// Marks the value.
    value: FactId,
    /// Numbers the block that assigned it. The code outside every block has the number zero.
    block_number: usize,
}

/// Holds code that may not run, such as a branch or the body of a loop.
#[derive(Debug)]
struct OpenBlock<'source> {
    /// Numbers the block.
    block_number: usize,
    /// Lists the variables that the block assigned, each with what it held before.
    assigned_variables: Vec<(&'source str, Option<VariableBinding>)>,
}

/// Holds the variables of one function, one closure or the file itself.
#[derive(Debug, Default)]
struct VariableScope<'source> {
    /// Finds a variable's value by its name with no `$`.
    bindings: HashMap<&'source str, VariableBinding>,
    /// Finds the type that a comment gives a variable.
    doc_comment_types: HashMap<&'source str, DeclaredType>,
    /// Holds the blocks around the walk's position, from the outermost one to the innermost one.
    open_blocks: Vec<OpenBlock<'source>>,
    /// Says whether the scope also reads the variables of the scope around it, as `fn` does.
    can_read_outer_scope: bool,
    /// Lists the variables that a closure shares with the code around it, as `use (&$total)` says.
    shared_names: BTreeSet<&'source str>,
}

/// Holds the variables around the walk's position.
#[derive(Debug)]
pub struct ScopedVariables<'source> {
    /// Holds the scopes from the file's own one to the innermost one.
    scopes: Vec<VariableScope<'source>>,
    /// Counts the blocks so far.
    block_count: usize,
}

impl Default for ScopedVariables<'_> {
    fn default() -> Self {
        Self {
            scopes: vec![VariableScope::default()],
            block_count: 0,
        }
    }
}

impl<'source> ScopedVariables<'source> {
    /// Opens the scope of a function or a closure.
    pub fn open_scope(&mut self, can_read_outer_scope: bool) {
        self.scopes.push(VariableScope {
            can_read_outer_scope,
            ..VariableScope::default()
        });
    }

    /// Closes the innermost scope. Returns the variables that it shares with the one around it and their last values.
    pub fn close_scope(&mut self) -> Vec<(&'source str, FactId)> {
        if self.scopes.len() < 2 {
            return Vec::new();
        }
        let Some(closed_scope) = self.scopes.pop() else {
            return Vec::new();
        };

        // find what each shared variable holds at the end
        let closed_bindings = &closed_scope.bindings;
        let shared_names = closed_scope.shared_names.iter();
        let last_values = shared_names.filter_map(|variable_name| {
            let closed_binding = closed_bindings.get(variable_name)?;
            Some((*variable_name, closed_binding.value))
        });
        last_values.collect()
    }

    /// Shares a variable of the innermost scope with the code around it.
    pub fn share_variable(&mut self, variable_name: &'source str) {
        if let Some(variable_scope) = self.scopes.last_mut() {
            variable_scope.shared_names.insert(variable_name);
        }
    }

    /// Says whether the innermost scope shares a variable with the code around it.
    pub fn is_shared_variable(&self, variable_name: &str) -> bool {
        self.scopes
            .last()
            .is_some_and(|variable_scope| variable_scope.shared_names.contains(variable_name))
    }

    /// Opens a block that may not run.
    pub fn open_block(&mut self) {
        self.block_count += 1;
        let block_number = self.block_count;

        // keep the block in the innermost scope, up to the limit
        let variable_scope = self.scopes.last_mut();
        let open_blocks = variable_scope.map(|variable_scope| &mut variable_scope.open_blocks);
        if let Some(open_blocks) = open_blocks.filter(|open_blocks| open_blocks.len() < MAXIMUM_OPEN_BLOCKS) {
            open_blocks.push(OpenBlock {
                block_number,
                assigned_variables: Vec::new(),
            });
        }
    }

    /// Counts the open blocks of the innermost scope.
    pub fn open_block_count(&self) -> usize {
        self.scopes
            .last()
            .map_or(0, |variable_scope| variable_scope.open_blocks.len())
    }

    /// Closes the innermost block. The block may not have run, so each variable that it assigned holds its value from
    /// before the block or its last value in it.
    pub fn close_block(&mut self, fact_builder: &mut FactBuilder<'source>) {
        let last_values = self.take_block_values();
        self.join_last_values(fact_builder, last_values);
    }

    /// Gives variables the values from before some code or the last ones in it, because the code may not have run.
    pub fn join_last_values(
        &mut self,
        fact_builder: &mut FactBuilder<'source>,
        last_values: Vec<(&'source str, FactId)>,
    ) {
        for (variable_name, last_value) in last_values {
            let earlier_value = self.find_variable(variable_name).unwrap_or(last_value);
            let is_appended_list = matches!(
                fact_builder.file_facts.expression(last_value),
                Expression::AppendedList { earlier_list, .. } if earlier_list == earlier_value
            );

            // keep both values. a list that the code adds to already holds the list from before the code
            let variable_value = if is_appended_list {
                last_value
            } else {
                fact_builder.add_choice(&[earlier_value, last_value])
            };
            self.set_variable(variable_name, variable_value);
        }
    }

    /// Closes the innermost block. Returns the variables that it assigned with their last values, and restores the
    /// value that each one had before the block.
    fn take_block_values(&mut self) -> Vec<(&'source str, FactId)> {
        let Some(variable_scope) = self.scopes.last_mut() else {
            return Vec::new();
        };
        let closed_block = variable_scope.open_blocks.pop();
        let assigned_variables = closed_block
            .map(|closed_block| closed_block.assigned_variables)
            .unwrap_or_default();

        // restore each variable's earlier value and keep its last one
        let mut last_values = Vec::with_capacity(assigned_variables.len());
        for (variable_name, earlier_binding) in assigned_variables {
            let last_binding = match earlier_binding {
                Some(earlier_binding) => variable_scope.bindings.insert(variable_name, earlier_binding),
                None => variable_scope.bindings.remove(variable_name),
            };
            last_values.extend(last_binding.map(|last_binding| (variable_name, last_binding.value)));
        }
        last_values
    }

    /// Returns a variable's value.
    pub fn find_variable(&self, variable_name: &str) -> Option<FactId> {
        find_value(self.scopes.iter().rev(), variable_name)
    }

    /// Lists the variables that the innermost scope reads and whose names start with a sign, in the order of their names.
    pub fn list_variables(&self, name_start: char) -> Vec<(&'source str, FactId)> {
        let mut variable_values = BTreeMap::new();
        for variable_scope in self.scopes.iter().rev().take(MAXIMUM_OUTER_SCOPES) {
            // keep the value of the innermost scope that sets a variable
            for (variable_name, variable_binding) in &variable_scope.bindings {
                if variable_name.starts_with(name_start) {
                    variable_values.entry(*variable_name).or_insert(variable_binding.value);
                }
            }

            // stop at a function, which keeps its variables to itself
            if !variable_scope.can_read_outer_scope {
                break;
            }
        }
        variable_values.into_iter().collect()
    }

    /// Returns the value of a variable in the scope around the innermost one.
    pub fn find_captured_variable(&self, variable_name: &str) -> Option<FactId> {
        find_value(self.scopes.iter().rev().skip(1), variable_name)
    }

    /// Sets a variable's value for the code that follows.
    pub fn set_variable(&mut self, variable_name: &'source str, variable_value: FactId) {
        let Some(variable_scope) = self.scopes.last_mut() else {
            return;
        };
        let inner_block = variable_scope.open_blocks.last();
        let block_number = inner_block.map_or(0, |open_block| open_block.block_number);

        // replace the value that the variable had before
        let earlier_binding = variable_scope.bindings.insert(
            variable_name,
            VariableBinding {
                value: variable_value,
                block_number,
            },
        );

        // keep what the variable held before the block
        let is_new_to_block =
            earlier_binding.is_none_or(|earlier_binding| earlier_binding.block_number != block_number);
        if let Some(open_block) = variable_scope.open_blocks.last_mut().filter(|_| is_new_to_block) {
            open_block.assigned_variables.push((variable_name, earlier_binding));
        }
    }

    /// Keeps the type that a comment gives a variable.
    pub fn set_doc_comment_type(&mut self, variable_name: &'source str, declared_type: DeclaredType) {
        if let Some(variable_scope) = self.scopes.last_mut() {
            variable_scope.doc_comment_types.insert(variable_name, declared_type);
        }
    }

    /// Returns the type that a comment gives a variable.
    pub fn doc_comment_type(&self, variable_name: &str) -> DeclaredType {
        let variable_scope = self.scopes.last();
        let doc_comment_type =
            variable_scope.and_then(|variable_scope| variable_scope.doc_comment_types.get(variable_name));
        doc_comment_type.copied().unwrap_or(DeclaredType::NONE)
    }
}

/// Finds a variable in scopes that go from the innermost one outward. A scope that keeps its variables to itself ends
/// the search.
fn find_value<'scope, 'source: 'scope>(
    variable_scopes: impl Iterator<Item = &'scope VariableScope<'source>>,
    variable_name: &str,
) -> Option<FactId> {
    for variable_scope in variable_scopes.take(MAXIMUM_OUTER_SCOPES) {
        if let Some(variable_binding) = variable_scope.bindings.get(variable_name) {
            return Some(variable_binding.value);
        }

        // stop at a function, which keeps its variables to itself
        if !variable_scope.can_read_outer_scope {
            break;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restores_the_value_before_a_block() {
        // walk through `$a = 2; if (…) { $a = 3; $a = 4; if (…) { $b = 5; } }`
        let mut scoped_variables = ScopedVariables::default();
        scoped_variables.set_variable("a", 2);
        scoped_variables.open_block();
        scoped_variables.set_variable("a", 3);
        scoped_variables.set_variable("a", 4);
        scoped_variables.open_block();
        scoped_variables.set_variable("b", 5);
        assert_eq!(
            (scoped_variables.find_variable("a"), scoped_variables.find_variable("b")),
            (Some(4), Some(5))
        );

        // set the value after each block, as the caller does
        assert_eq!(scoped_variables.take_block_values(), [("b", 5)]);
        assert_eq!(scoped_variables.find_variable("b"), None);
        scoped_variables.set_variable("b", 6);
        assert_eq!(scoped_variables.take_block_values(), [("a", 4), ("b", 6)]);
        assert_eq!(
            (scoped_variables.find_variable("a"), scoped_variables.open_block_count()),
            (Some(2), 0)
        );
    }

    #[test]
    fn keeps_the_variables_of_each_function_apart() {
        let mut scoped_variables = ScopedVariables::default();
        scoped_variables.set_variable("order", 2);
        scoped_variables.open_scope(false);
        assert_eq!(
            (
                scoped_variables.find_variable("order"),
                scoped_variables.find_captured_variable("order")
            ),
            (None, Some(2))
        );

        // read the variables around a closure of one expression
        scoped_variables.open_scope(true);
        assert_eq!(scoped_variables.find_variable("order"), None);
        scoped_variables.close_scope();
        scoped_variables.set_variable("order", 3);
        scoped_variables.open_scope(true);
        assert_eq!(scoped_variables.find_variable("order"), Some(3));
    }

    #[test]
    fn stops_at_the_limit_of_open_blocks() {
        let mut scoped_variables = ScopedVariables::default();
        (0..MAXIMUM_OPEN_BLOCKS + 10).for_each(|_| scoped_variables.open_block());
        assert_eq!(scoped_variables.open_block_count(), MAXIMUM_OPEN_BLOCKS);
        scoped_variables.set_variable("order", 2);
        assert_eq!(scoped_variables.take_block_values(), [("order", 2)]);
    }
}
