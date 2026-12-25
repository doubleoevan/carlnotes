//! Holds the value of each name that the code around the walk's position declares.

use crate::typed_languages::facts::FactId;

/// Limits the names in reach of one position. Reading a name looks through all of them, so a file with thousands of
/// names in one function would cost too much.
const MAXIMUM_LOCAL_NAMES: usize = 512;

/// Holds the names in the order that the code declares them.
#[derive(Default)]
pub(super) struct LocalNames<'source> {
    /// Holds each name with its value.
    named_values: Vec<LocalName<'source>>,
    /// Holds the names that get an earlier value back, from the outermost branch to the innermost one.
    branch_names: Vec<BranchName>,
}

/// Holds a name that a branch gave a new value. The branch may not run, so the value from before the branch stays
/// possible.
#[derive(Clone, Copy)]
struct BranchName {
    /// Counts the nodes around the branch.
    branch_depth: usize,
    /// Counts the names before the name.
    name_index: usize,
    /// Marks the value from before the branch.
    earlier_value: FactId,
}

/// Holds one name.
#[derive(Clone, Copy)]
pub(super) struct LocalName<'source> {
    /// Holds the name.
    pub(super) name: &'source str,
    /// Marks the expression of its value.
    pub(super) value: FactId,
    /// Says whether the code gave the name a value already. A declaration such as `string sql;` gives none.
    pub(super) has_value: bool,
}

impl<'source> LocalNames<'source> {
    /// Counts the names in reach.
    pub(super) fn count_names(&self) -> usize {
        self.named_values.len()
    }

    /// Declares a name with its value. A name past the limit stays unknown.
    pub(super) fn bind_name(&mut self, name_text: &'source str, new_value: FactId) {
        self.declare_name(name_text, new_value, true);
    }

    /// Declares a name that can have no value yet. A name past the limit stays unknown.
    pub(super) fn declare_name(&mut self, name_text: &'source str, first_value: FactId, has_value: bool) {
        if self.named_values.len() < MAXIMUM_LOCAL_NAMES {
            self.named_values.push(LocalName {
                name: name_text,
                value: first_value,
                has_value,
            });
        }
    }

    /// Returns the value of the innermost name.
    pub(super) fn find_value(&self, name_text: &str) -> Option<FactId> {
        self.find_index(name_text)
            .map(|name_index| self.named_values[name_index].value)
    }

    /// Returns the index of the innermost name, which counts the names before it.
    pub(super) fn find_index(&self, name_text: &str) -> Option<usize> {
        self.named_values
            .iter()
            .rposition(|local_name| local_name.name == name_text)
    }

    /// Returns the name at an index.
    pub(super) fn read_name(&self, name_index: usize) -> LocalName<'source> {
        self.named_values[name_index]
    }

    /// Gives the name at an index a new value.
    pub(super) fn set_value(&mut self, name_index: usize, new_value: FactId) {
        let local_name = &mut self.named_values[name_index];
        local_name.value = new_value;
        local_name.has_value = true;
    }

    /// Keeps the value of the name at an index for the code after a branch. A name that the branch changes again keeps
    /// the value from before the branch.
    pub(super) fn save_earlier_value(&mut self, name_index: usize, branch_depth: usize) {
        let own_branch_names = self.branch_names.iter().rev();
        let mut own_branch_names = own_branch_names.take_while(|branch_name| branch_name.branch_depth == branch_depth);
        if own_branch_names.any(|branch_name| branch_name.name_index == name_index) {
            return;
        }
        self.branch_names.push(BranchName {
            branch_depth,
            name_index,
            earlier_value: self.named_values[name_index].value,
        });
    }

    /// Takes the next name that a branch gave a new value, with the value from before the branch.
    pub(super) fn take_earlier_value(&mut self, branch_depth: usize) -> Option<(usize, FactId)> {
        let branch_name = self
            .branch_names
            .pop_if(|branch_name| branch_name.branch_depth == branch_depth)?;
        Some((branch_name.name_index, branch_name.earlier_value))
    }

    /// Replaces a value in every name that has it.
    pub(super) fn replace_value(&mut self, old_value: FactId, new_value: FactId) {
        for local_name in &mut self.named_values {
            if local_name.value == old_value {
                local_name.value = new_value;
            }
        }
    }

    /// Drops the names that a scope declared.
    pub(super) fn close_scope(&mut self, outer_name_count: usize) {
        self.named_values.truncate(outer_name_count);
    }
}
