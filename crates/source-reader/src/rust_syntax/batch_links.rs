//! Completes the Rust files of one batch once every file is read. A path through a module that a facade exports
//! again reaches the module's own file. A call through a renamed re-export takes the item's own name. A module file
//! that only tests declare gives up what test code must not supply.

use std::cell::Cell;
use std::collections::{HashMap, HashSet};

use super::file_links::{ItemPath, LinkedName, ModuleUse, RustLinks};
use crate::file_reading::FileReading;
use crate::shared_text::SharedText;

/// Limits the names that one path follows from file to file.
const MAXIMUM_FOLLOWED_NAMES: usize = 64;

/// Limits the files that one name is looked for in: a file and the files of the glob imports that it takes names from.
const MAXIMUM_SEARCHED_FILES: usize = 32;

/// Limits the files of glob imports that the names of one batch are looked for in. A name past the limit leads nowhere.
const MAXIMUM_GLOB_SEARCHES: usize = 5_000_000;

/// Finds where the names of a batch's files lead.
struct BatchLinks<'links> {
    /// Holds the links of each file.
    links_by_path: &'links HashMap<String, RustLinks>,
    /// Lists the files that each file takes names from with a glob import, by the file's path.
    glob_files_by_path: HashMap<&'links str, Vec<&'links SharedText>>,
    /// Counts the files of glob imports that the batch may still look for a name in.
    remaining_searches: Cell<usize>,
}

impl<'links> BatchLinks<'links> {
    /// Finds the file of each glob import. A glob can take the names of a module that another file exports again.
    fn new(links_by_path: &'links HashMap<String, RustLinks>) -> Self {
        let mut batch_links = Self {
            links_by_path,
            glob_files_by_path: HashMap::new(),
            remaining_searches: Cell::new(MAXIMUM_GLOB_SEARCHES),
        };

        // find the files that import a module's names with a glob
        let links_with_globs = links_by_path
            .iter()
            .filter(|(_, rust_links)| !rust_links.glob_modules.is_empty());

        // follow the module of each glob to its file
        let glob_files_by_path = links_with_globs
            .map(|(file_path, rust_links)| {
                let glob_files = batch_links.list_glob_files(&rust_links.glob_modules);
                (file_path.as_str(), glob_files)
            })
            .collect();

        // look through the globs from here on. a glob's own module was found without the names of other globs
        batch_links.glob_files_by_path = glob_files_by_path;
        batch_links
    }

    /// Lists the files that a file's glob imports lead to, each file once and only as many as one search can hold.
    fn list_glob_files(&self, glob_modules: &'links [ItemPath]) -> Vec<&'links SharedText> {
        // keep the order of the glob imports. several of them can lead to one file
        let mut listed_files = HashSet::new();
        glob_modules
            .iter()
            .flat_map(|glob_module| self.follow_modules(glob_module))
            .filter(|glob_file| listed_files.insert(*glob_file))
            .take(MAXIMUM_SEARCHED_FILES)
            .collect()
    }

    /// Lists where a name of a file leads: the file's own name, or a name that the file takes with a glob import.
    fn find_linked_names(&self, file_path: &str, name_in_file: &str) -> &'links [LinkedName] {
        let mut searched_files = vec![file_path];
        let mut file_index = 0;
        while let Some(searched_file) = searched_files.get(file_index).copied() {
            // stop at the first file that gives the name
            let rust_links = self.links_by_path.get(searched_file);
            let linked_names = rust_links.map_or(&[][..], |rust_links| rust_links.find_linked_names(name_in_file));
            if !linked_names.is_empty() {
                return linked_names;
            }

            // look in the files of the file's glob imports next, in each file once
            for glob_file in self.glob_files_by_path.get(searched_file).into_iter().flatten() {
                let remaining_searches = self.remaining_searches.get();
                if searched_files.len() == MAXIMUM_SEARCHED_FILES || remaining_searches == 0 {
                    break;
                }

                // count each file against the searches of the whole batch
                if !searched_files.contains(&&***glob_file) {
                    self.remaining_searches.set(remaining_searches - 1);
                    searched_files.push(glob_file);
                }
            }

            // search the next file
            file_index += 1;
        }
        &[]
    }

    /// Follows the modules of a path from file to file and lists the files that the last module can be in.
    fn follow_modules(&self, module_path: &'links ItemPath) -> Vec<&'links SharedText> {
        let mut module_files = Vec::new();
        let first_names: Vec<&str> = list_names_backward(&module_path.path_in_file).collect();
        let mut open_paths = vec![(&module_path.file_path, first_names)];
        for _ in 0..MAXIMUM_FOLLOWED_NAMES {
            // take the next name of a path. the last name comes first in the list
            let Some((file_path, mut module_names)) = open_paths.pop() else {
                break;
            };
            let Some(module_name) = module_names.pop() else {
                module_files.push(file_path);
                continue;
            };

            // a name that leads nowhere is a module that the file declares inline
            let linked_names = self.find_linked_names(file_path, module_name);
            if linked_names.is_empty() {
                open_paths.push((file_path, module_names));
                continue;
            }

            // go on from each file that the name leads to, the first file first
            for LinkedName { item_path, .. } in linked_names.iter().rev() {
                let mut remaining_names = module_names.clone();
                remaining_names.extend(list_names_backward(&item_path.path_in_file));
                open_paths.push((&item_path.file_path, remaining_names));
            }
        }
        module_files
    }

    /// Follows a name through the facades that export its item again and returns the item's own name.
    fn find_original_name<'name>(&self, file_path: &'name str, name_in_file: &'name str) -> &'name str
    where
        'links: 'name,
    {
        let mut searched_file = file_path;
        let mut item_name = name_in_file;
        let mut open_names = vec![name_in_file];
        for _ in 0..MAXIMUM_FOLLOWED_NAMES {
            let Some(path_name) = open_names.pop() else {
                break;
            };

            // the last name of a path is the item. each name before it is a module, which can be in another file
            if open_names.is_empty() {
                item_name = path_name;
            }

            // go on from the file that the name leads to. a name that leads nowhere is an inline module or the item
            if let Some(LinkedName { item_path, .. }) = self.find_linked_names(searched_file, path_name).first() {
                searched_file = &item_path.file_path;
                open_names.extend(list_names_backward(&item_path.path_in_file));
            }
        }
        item_name
    }
}

/// Lists the names of a path from the last to the first.
fn list_names_backward(path_in_file: &str) -> impl Iterator<Item = &str> {
    path_in_file.rsplit("::").filter(|path_name| !path_name.is_empty())
}

/// Completes the Rust files of one batch. A path into a file of another batch stays as it was read.
pub fn link_rust_files(file_readings: &mut [Box<FileReading>]) {
    // take the links out of the files, so that the files can change while the links are read
    let links_by_path: HashMap<String, RustLinks> = file_readings
        .iter_mut()
        .filter_map(|file_reading| {
            let rust_links = file_reading.rust_links.take()?;
            Some((file_reading.source_file.path.clone(), *rust_links))
        })
        .collect();

    // a batch with no Rust file has nothing to complete
    if links_by_path.is_empty() {
        return;
    }

    // complete each file. a file with no links can still call an item by its new name
    let batch_links = BatchLinks::new(&links_by_path);
    let test_files = list_test_files(&links_by_path);
    for file_reading in file_readings {
        if let Some(rust_links) = links_by_path.get(&file_reading.source_file.path) {
            follow_module_uses(file_reading, &rust_links.module_uses, &batch_links);
        }
        name_renamed_calls(file_reading, &batch_links);

        // a file that only tests declare keeps its symbols alone
        if test_files.contains(file_reading.source_file.path.as_str()) {
            drop_test_facts(file_reading);
        }
    }
}

/// Lists the file of each module that a path goes through as an import and names it in the path's calls.
fn follow_module_uses(file_reading: &mut FileReading, module_uses: &[ModuleUse], batch_links: &BatchLinks<'_>) {
    let source_file = &mut file_reading.source_file;
    let import_count = source_file.references.len();
    for ModuleUse {
        module_path,
        call_indexes,
    } in module_uses
    {
        // leave out the file that the path names, which is an import already, and the file itself
        let module_files = batch_links.follow_modules(module_path).into_iter();
        let mut other_files = module_files
            .filter(|file_path| **file_path != module_path.file_path && ***file_path != *source_file.path.as_str());
        let Some(module_file) = other_files.next() else {
            continue;
        };

        // the calls name the first file. each other file that the module can be in is an import
        for call_index in call_indexes {
            source_file.calls[*call_index].path = module_file.clone();
        }
        source_file.references.push(module_file.clone());
        source_file.references.extend(other_files.cloned());
    }

    // keep each import once, in a stable order
    if source_file.references.len() > import_count {
        source_file.references.sort_unstable();
        source_file.references.dedup();
    }
}

/// Gives a call that names a renamed re-export the item's own name. The call stays on the facade.
fn name_renamed_calls(file_reading: &mut FileReading, batch_links: &BatchLinks<'_>) {
    for source_call in &mut file_reading.source_file.calls {
        let original_name = batch_links.find_original_name(&source_call.path, &source_call.name);
        if *original_name != *source_call.name {
            source_call.name = original_name.into();
        }
    }
}

/// Clears what a module file supplies if only test code declares it. Its symbols stay.
fn drop_test_facts(file_reading: &mut FileReading) {
    // drop the candidates and the package uses
    file_reading.candidates.clear();
    file_reading.call_sites.package_call_sites.unpacked_rows.clear();

    // drop the imports and the calls
    let source_file = &mut file_reading.source_file;
    source_file.references.clear();
    source_file.unresolved.clear();
    source_file.resolved_packages.clear();
    source_file.calls.clear();
    source_file.has_unknown_package_use = false;

    // drop the lines that the map lists as signals
    source_file.routes.clear();
    source_file.jobs.clear();
    source_file.queries.clear();
}

/// Lists the module files that test code declares and no production code of the batch reaches.
fn list_test_files(links_by_path: &HashMap<String, RustLinks>) -> HashSet<&str> {
    // find every file that a file of the batch declares. a declaration for tests declares its file too
    let declared_files: HashSet<&str> = links_by_path
        .values()
        .flat_map(|rust_links| rust_links.module_files.iter().chain(&rust_links.test_module_files))
        .map(String::as_str)
        .collect();

    // a file that no file of the batch declares is a crate root or has its parent in another batch
    let mut unread_files: Vec<&str> = links_by_path
        .keys()
        .map(String::as_str)
        .filter(|file_path| !declared_files.contains(file_path))
        .collect();
    let mut production_files: HashSet<&str> = unread_files.iter().copied().collect();

    // production code reaches every module that a production file declares outside its tests
    while let Some(file_path) = unread_files.pop() {
        let module_files = links_by_path.get(file_path).map(|rust_links| &rust_links.module_files);
        for module_file in module_files.into_iter().flatten() {
            if production_files.insert(module_file) {
                unread_files.push(module_file);
            }
        }
    }

    // follow the modules that test code declares, and the modules that those declare
    let mut unread_files: Vec<&str> = links_by_path
        .values()
        .flat_map(|rust_links| &rust_links.test_module_files)
        .map(String::as_str)
        .collect();

    // keep each file once, unless production code reaches it
    let mut test_files = HashSet::new();
    while let Some(file_path) = unread_files.pop() {
        if production_files.contains(file_path) || !test_files.insert(file_path) {
            continue;
        }

        // a module that a test file declares is test code too
        let rust_links = links_by_path.get(file_path);
        let module_files = rust_links.into_iter().flat_map(|rust_links| &rust_links.module_files);
        unread_files.extend(module_files.map(String::as_str));
    }
    test_files
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_each_glob_file_once_and_no_more_than_one_search_can_hold() {
        // this facade takes the names of each of many modules twice
        let glob_modules = (0..1000).map(|glob_index| ItemPath::new(&format!("src/m{}.rs", glob_index / 2), ""));
        let facade_links = RustLinks {
            glob_modules: glob_modules.collect(),
            ..RustLinks::default()
        };
        let links_by_path = HashMap::from([("src/facade.rs".to_owned(), facade_links)]);

        // the search looks in the first modules, so the list ends with them
        let batch_links = BatchLinks::new(&links_by_path);
        let glob_files = &batch_links.glob_files_by_path["src/facade.rs"];
        let expected_files: Vec<String> = (0..MAXIMUM_SEARCHED_FILES)
            .map(|module_index| format!("src/m{module_index}.rs"))
            .collect();
        assert!(glob_files.iter().map(|glob_file| &***glob_file).eq(&expected_files));
    }
}
