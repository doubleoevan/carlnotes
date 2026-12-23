//! Keeps the names that the open scopes and blocks of a Rust file bind. Finds what a name is bound to where the code
//! uses it.

use std::collections::HashMap;
use std::ops::Range;

use tree_sitter::Node;

use super::Reader;
use super::file_links::ItemPath;
use super::names::{Binding, BindingKind};
use crate::syntax_tree::{MAXIMUM_LINKS, to_text};

/// Says how the code uses a name. Rust keeps the values, the modules and the macros of one name apart.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum NameUse {
    /// Marks a name that stands alone: a value, a call or a type.
    Value,
    /// Marks a name that a path goes on from, as `config::load` goes on from `config`.
    PathStart,
    /// Marks the name of a macro call.
    Macro,
}

impl NameUse {
    /// Says whether the name can mean what it is bound to. An import can be a value, a module or a macro.
    fn can_mean(self, binding_kind: &BindingKind) -> bool {
        match binding_kind {
            BindingKind::Variable | BindingKind::LocalValue => self == Self::Value,
            BindingKind::LocalMacro => self == Self::Macro,
            BindingKind::Module(_) => self == Self::PathStart,
            // the name of a type starts a path and stands alone
            BindingKind::LocalItem => self != Self::Macro,
            BindingKind::Item(_) | BindingKind::Crate => true,
        }
    }

    /// Says whether a binding is what the use needs, no matter what else its block binds to the name.
    fn surely_means(self, binding_kind: &BindingKind) -> bool {
        let is_import = matches!(binding_kind, BindingKind::Item(_) | BindingKind::Crate);
        !is_import && self.can_mean(binding_kind)
    }
}

/// Counts the names and the glob imports that are in scope at one point of the walk.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct NameCounts {
    /// Counts the bound names.
    name_count: usize,
    /// Counts the glob imports of modules.
    glob_module_count: usize,
    /// Counts the glob imports of crates.
    glob_crate_count: usize,
}

/// Holds one bound name, what the name stands for and the older binding that it hides.
struct BoundName<'file> {
    /// Holds the name.
    name: &'file str,
    /// Says what the name stands for.
    name_binding: Binding,
    /// Holds the index of the older binding of the name.
    hidden_index: Option<usize>,
}

/// Keeps the names and the glob imports of the open scopes and blocks of a file, the newest last.
#[derive(Default)]
pub(super) struct ScopedNames<'file> {
    /// Lists each bound name.
    bound_names: Vec<BoundName<'file>>,
    /// Holds the index of the newest binding of each name.
    newest_indexes: HashMap<&'file str, usize>,
    /// Lists the modules of other files whose names a glob import brings in.
    glob_modules: Vec<ItemPath>,
    /// Lists the paths of crates outside the selection whose names a glob import brings in.
    glob_crate_paths: Vec<String>,
    /// Holds the counts at the start of each open block. Each scope starts a block of its own.
    block_starts: Vec<NameCounts>,
}

impl<'file> ScopedNames<'file> {
    /// Counts the names and the glob imports so far.
    pub(super) fn count_names(&self) -> NameCounts {
        NameCounts {
            name_count: self.bound_names.len(),
            glob_module_count: self.glob_modules.len(),
            glob_crate_count: self.glob_crate_paths.len(),
        }
    }

    /// Starts a scope, a block, a loop, an `if` or a match arm. The names that the code binds from here end with it.
    pub(super) fn open_block(&mut self) {
        self.block_starts.push(self.count_names());
    }

    /// Ends the names of the innermost open block. A name that the block hid stands for its older binding again.
    pub(super) fn close_block(&mut self) {
        let Some(block_start) = self.block_starts.pop() else {
            return;
        };
        for bound_name in self.bound_names.drain(block_start.name_count..).rev() {
            match bound_name.hidden_index {
                Some(hidden_index) => self.newest_indexes.insert(bound_name.name, hidden_index),
                None => self.newest_indexes.remove(bound_name.name),
            };
        }
        self.glob_modules.truncate(block_start.glob_module_count);
        self.glob_crate_paths.truncate(block_start.glob_crate_count);
    }

    /// Counts the open blocks and the open scopes.
    pub(super) fn count_blocks(&self) -> usize {
        self.block_starts.len()
    }

    /// Binds a name until the innermost open block ends.
    pub(super) fn bind_name(&mut self, name: &'file str, name_binding: Binding) {
        let hidden_index = self.newest_indexes.insert(name, self.bound_names.len());
        self.bound_names.push(BoundName {
            name,
            name_binding,
            hidden_index,
        });
    }

    /// Brings in the names of a module of another file.
    pub(super) fn add_glob_module(&mut self, glob_module: ItemPath) {
        self.glob_modules.push(glob_module);
    }

    /// Brings in the names of a crate outside the selection.
    pub(super) fn add_glob_crate(&mut self, crate_path: String) {
        self.glob_crate_paths.push(crate_path);
    }

    /// Finds the index of the binding that a use of a name means. The code can use the names of a range and, among
    /// them, the variables from an index on.
    fn find_index(
        &self,
        name: &str,
        name_use: NameUse,
        visible_names: Range<usize>,
        variable_start: usize,
    ) -> Option<usize> {
        let newest_index = self.newest_indexes.get(name).copied();
        let name_indexes = std::iter::successors(newest_index, |name_index| self.bound_names[*name_index].hidden_index);
        let mut meant_indexes = name_indexes.take(MAXIMUM_LINKS).filter(|name_index| {
            let binding_kind = self.binding_kind(*name_index);
            let is_out_of_reach = *binding_kind == BindingKind::Variable && *name_index < variable_start;
            visible_names.contains(name_index) && !is_out_of_reach && name_use.can_mean(binding_kind)
        });

        // the newest binding wins if it is what the use needs
        let first_index = meant_indexes.next()?;
        if name_use.surely_means(self.binding_kind(first_index)) {
            return Some(first_index);
        }

        // one block gives a name to one value, one module and one macro. an import beside a `mod` or a function of the
        // name is therefore something else, as `use serde_json::json` beside `mod json` is a macro
        let sure_index = meant_indexes
            .find(|name_index| name_use.surely_means(self.binding_kind(*name_index)))
            .filter(|name_index| self.to_block_index(*name_index) == self.to_block_index(first_index));
        sure_index.or(Some(first_index))
    }

    /// Returns what kind of thing a bound name stands for.
    fn binding_kind(&self, name_index: usize) -> &BindingKind {
        &self.bound_names[name_index].name_binding.binding_kind
    }

    /// Returns which open block a bound name belongs to.
    fn to_block_index(&self, name_index: usize) -> usize {
        self.block_starts
            .partition_point(|block_start| block_start.name_count <= name_index)
    }
}

impl Reader<'_> {
    /// Finds what a name that stands alone is bound to.
    pub(super) fn lookup_name(&self, name: &str) -> Option<&Binding> {
        self.lookup_use(name, NameUse::Value)
    }

    /// Finds what a node is bound to if the node is one name.
    pub(super) fn lookup_node(&self, node: Node<'_>) -> Option<&Binding> {
        let is_name = node.kind() == "identifier";
        is_name
            .then(|| self.lookup_name(to_text(node, self.source_text)))
            .flatten()
    }

    /// Finds what a use of a name is bound to.
    pub(super) fn lookup_use(&self, name: &str, name_use: NameUse) -> Option<&Binding> {
        let name_index = self.find_visible_index(name, name_use)?;
        Some(&self.scoped_names.bound_names[name_index].name_binding)
    }

    /// Finds the binding of a value that a later statement can change.
    pub(super) fn lookup_name_mut(&mut self, name: &str) -> Option<&mut Binding> {
        let name_index = self.find_visible_index(name, NameUse::Value)?;
        Some(&mut self.scoped_names.bound_names[name_index].name_binding)
    }

    /// Finds what a path starts at in the file's own module, no matter which scopes are open.
    pub(super) fn lookup_file_name(&self, name: &str) -> Option<&Binding> {
        // the names of the file's own module come before the names of every block in it
        let scoped_names = &self.scoped_names;
        let first_inner_block = scoped_names.block_starts.get(1);
        let name_count = first_inner_block.map_or(scoped_names.bound_names.len(), |block_start| block_start.name_count);
        let name_index = scoped_names.find_index(name, NameUse::PathStart, 0..name_count, 0)?;
        Some(&scoped_names.bound_names[name_index].name_binding)
    }

    /// Finds the index of the binding that a use of a name means to the code of the innermost scope.
    fn find_visible_index(&self, name: &str, name_use: NameUse) -> Option<usize> {
        let current_scope = self.current_scope();
        let visible_names = current_scope.visible_start.name_count..self.scoped_names.bound_names.len();
        self.scoped_names
            .find_index(name, name_use, visible_names, current_scope.variable_start.name_count)
    }

    /// Lists the glob imports of modules whose names the code can use, the newest last.
    pub(super) fn visible_glob_modules(&self) -> &[ItemPath] {
        &self.scoped_names.glob_modules[self.current_scope().visible_start.glob_module_count..]
    }

    /// Lists the glob imports of crates whose names the code can use, the newest last.
    pub(super) fn visible_glob_crates(&self) -> &[String] {
        &self.scoped_names.glob_crate_paths[self.current_scope().visible_start.glob_crate_count..]
    }
}
