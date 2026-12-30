//! Bound the transitive imports visible to one Swift file.

use super::SwiftNames;
use crate::typed_languages::facts::FactId;
use std::collections::{HashMap, HashSet, VecDeque};

/// Limits the modules that a file, or all files of a module, can import or see.
const MAXIMUM_SEEN_MODULES: usize = 256;

/// Limits the imports that the search for the reached modules follows in one read.
const MAXIMUM_IMPORT_STEPS: usize = 4_000_000;

impl SwiftNames<'_> {
    /// Adds the modules that an imported module hands on to what each file and each module imports.
    pub(in crate::swift_syntax) fn add_exported_modules(&mut self) {
        if self.exported_modules.is_empty() {
            return;
        }

        // add them to the imports of each file
        for file_modules in &mut self.file_modules {
            let imported_modules = std::mem::take(&mut file_modules.imported_modules).into_vec();
            file_modules.imported_modules =
                add_exported_modules(&self.exported_modules, imported_modules).into_boxed_slice();
        }

        // add them to the imports of each module
        for imported_modules in self.module_imports.values_mut() {
            *imported_modules = add_exported_modules(&self.exported_modules, std::mem::take(imported_modules));
        }
    }

    /// Lists some modules with the ones that they hand on.
    pub(in crate::swift_syntax) fn list_with_exports(&self, module_names: Vec<FactId>) -> Vec<FactId> {
        add_exported_modules(&self.exported_modules, module_names)
    }

    /// Finds the modules that each module reaches through the imports of other modules. A file can use what an extension
    /// in any of them adds to a type, although it imports only the first one.
    pub(in crate::swift_syntax) fn add_reached_modules(&mut self) {
        let mut import_steps = 0;
        // Visit each module with a selected Swift file.
        for own_module in self
            .file_modules
            .iter()
            .flat_map(|file_modules| &file_modules.own_modules)
        {
            if self.reached_modules.contains_key(own_module) {
                continue;
            }

            // Visit each module once in file order so repeated reads reach the same limit.
            let mut reached_modules = HashSet::from([*own_module]);
            let mut waiting_modules = VecDeque::from([*own_module]);
            while let Some(waiting_module) = waiting_modules.pop_front() {
                for imported_module in self.module_imports.get(&waiting_module).into_iter().flatten() {
                    import_steps += 1;
                    let is_limited =
                        reached_modules.len() >= MAXIMUM_SEEN_MODULES || import_steps > MAXIMUM_IMPORT_STEPS;
                    // Queue a visible module only on its first visit.
                    if !is_limited && reached_modules.insert(*imported_module) {
                        waiting_modules.push_back(*imported_module);
                    }
                }
            }
            // Share this import set with the remaining files in the same target.
            self.reached_modules.insert(*own_module, reached_modules);
        }
    }
}

/// Adds the modules that each module of a list hands on, directly or through another one.
fn add_exported_modules(exported_modules: &HashMap<FactId, Vec<FactId>>, mut seen_modules: Vec<FactId>) -> Vec<FactId> {
    let mut next_index = 0;
    while let Some(seen_module) = seen_modules.get(next_index).copied() {
        next_index += 1;

        // add each module once
        for exported_module in exported_modules.get(&seen_module).into_iter().flatten() {
            if seen_modules.len() >= MAXIMUM_SEEN_MODULES {
                return seen_modules;
            }
            // Visit a module only once along each re-export chain.
            add_seen_module(&mut seen_modules, *exported_module);
        }
    }
    seen_modules
}

/// Adds a module to the ones that a file or a module sees, once and up to the limit.
pub(super) fn add_seen_module(seen_modules: &mut Vec<FactId>, seen_module: FactId) {
    if seen_modules.len() < MAXIMUM_SEEN_MODULES && !seen_modules.contains(&seen_module) {
        seen_modules.push(seen_module);
    }
}
