//! Holds what links one Rust file to the other files of its batch: the names of its modules that lead to another file
//! or another name, the glob imports, the modules that its paths go through and the module files that it declares.

use std::collections::BTreeMap;

use crate::shared_text::{SharedText, TextPool};

/// Holds a path that leads to a selected file and goes on inside it, as `orders::run` goes on from `services.rs`.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct ItemPath {
    /// Holds the file.
    pub file_path: SharedText,
    /// Holds the path inside the file: the modules that the file declares inline or exports again, then the item.
    /// The path to the file's own module holds nothing.
    pub path_in_file: SharedText,
}

/// Holds a name of one of a file's modules that leads to another file or to another name of the file: a `mod name;` or
/// the name of a `use`.
#[derive(Debug)]
pub struct LinkedName {
    /// Holds the name.
    pub name: SharedText,
    /// Says where the name leads.
    pub item_path: ItemPath,
}

/// Holds the modules of another file that some of a file's paths go through.
#[derive(Debug)]
pub struct ModuleUse {
    /// Holds the file and its modules.
    pub module_path: ItemPath,
    /// Lists the index of each call that one of the paths gives.
    pub call_indexes: Vec<usize>,
}

/// Holds what links a Rust file to the other files of its batch.
#[derive(Debug, Default)]
pub struct RustLinks {
    /// Lists the names of the file's modules that lead to another file or another name, in the order of the names.
    pub linked_names: Vec<LinkedName>,
    /// Lists the modules of other files whose names the file's modules take with a glob import.
    pub glob_modules: Vec<ItemPath>,
    /// Lists the modules of other files that the file's paths go through.
    pub module_uses: Vec<ModuleUse>,
    /// Lists the module files that the file declares outside test code.
    pub module_files: Vec<String>,
    /// Lists the module files that the file declares for tests only.
    pub test_module_files: Vec<String>,
}

impl ItemPath {
    /// Returns the path to a file and on inside it.
    pub(super) fn new(file_path: &str, path_in_file: &str) -> Self {
        Self {
            file_path: file_path.into(),
            path_in_file: path_in_file.into(),
        }
    }

    /// Returns the path that goes on from this one with more names.
    pub(super) fn to_inner_path(&self, inner_names: &str) -> Self {
        let path_in_file = if self.path_in_file.is_empty() {
            inner_names.into()
        } else {
            format!("{}::{inner_names}", self.path_in_file).as_str().into()
        };
        Self {
            file_path: self.file_path.clone(),
            path_in_file,
        }
    }

    /// Shares the texts that other entries repeat.
    fn share_texts(&mut self, text_pool: &mut TextPool) {
        text_pool.share(&mut self.file_path);
        text_pool.share(&mut self.path_in_file);
    }
}

impl RustLinks {
    /// Ends the walk of a file: puts the linked names in order and keeps the modules that the file's paths go through.
    pub(super) fn finish_walk(&mut self, module_uses: BTreeMap<ItemPath, Vec<usize>>) {
        self.linked_names
            .sort_by(|first_link, second_link| first_link.name.cmp(&second_link.name));
        self.module_uses = module_uses
            .into_iter()
            .map(|(module_path, call_indexes)| ModuleUse {
                module_path,
                call_indexes,
            })
            .collect();
    }

    /// Says whether the file leaves nothing for its batch to complete and completes no other file.
    pub(super) fn is_empty(&self) -> bool {
        self.linked_names.is_empty()
            && self.glob_modules.is_empty()
            && self.module_uses.is_empty()
            && self.module_files.is_empty()
            && self.test_module_files.is_empty()
    }

    /// Shares the texts that the readings of other files repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        self.linked_names.shrink_to_fit();
        for linked_name in &mut self.linked_names {
            text_pool.share(&mut linked_name.name);
            linked_name.item_path.share_texts(text_pool);
        }

        // share the paths of the glob imports and of the module uses
        let module_paths = self
            .module_uses
            .iter_mut()
            .map(|module_use| &mut module_use.module_path);
        for item_path in self.glob_modules.iter_mut().chain(module_paths) {
            item_path.share_texts(text_pool);
        }
    }

    /// Lists where a name of the file leads. Two inline modules can give one name to two files.
    pub(super) fn find_linked_names(&self, name_in_file: &str) -> &[LinkedName] {
        let first_index = self
            .linked_names
            .partition_point(|linked_name| *linked_name.name < *name_in_file);
        let later_names = &self.linked_names[first_index..];
        &later_names[..later_names.partition_point(|linked_name| *linked_name.name == *name_in_file)]
    }
}
