//! Finds the methods that stand outside every type. Ruby lets any code call one, but only after something has loaded its
//! file. So a `find` in a test never calls the one of a script, and a method in the block of `describe` belongs to its
//! file alone.

use std::collections::{HashMap, HashSet};

use super::autoload_folders::RUBY_ENDING;
use super::project_paths::ProjectPaths;
use crate::name_table::{FactId, NO_FACT};
use crate::repository_path::to_file_name;
use crate::ruby_syntax::ruby_reader::autoload_calls::{LOADING_FUNCTIONS, RELATIVE_FUNCTION};
use crate::ruby_syntax::ruby_reader::calls::KERNEL_FUNCTIONS;
use crate::ruby_syntax::ruby_reader::declared_methods::{BLOCK_METHOD_START, CLASS_METHOD_START};
use crate::untyped_languages::declared_names::FileId;
use crate::untyped_languages::facts::{Expression, FileFacts, FunctionFact};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};

/// Lists the folders that hold the tests of a project.
const TEST_FOLDERS: [&str; 5] = ["spec", "specs", "test", "tests", "features"];

/// Lists the folders whose files every test of a project loads.
const SUPPORT_FOLDERS: [&str; 3] = ["support", "step_definitions", "helpers"];

/// Lists the ends of the names of the files that every test loads, such as `spec_helper.rb`.
const SUPPORT_FILE_ENDS: [&str; 2] = ["helper", "helpers"];

/// Names the folder whose files run when an application starts.
const INITIALIZER_FOLDER: &str = "config/initializers/";

/// Limits the functions of one name that a call looks at.
const MAXIMUM_READ_FUNCTIONS: usize = 64;

/// Limits the functions that a call can reach by one name.
const MAXIMUM_REACHED_FUNCTIONS: usize = 8;

/// Holds a function that other files can load.
#[derive(Clone, Copy, Debug)]
struct LoadedFunction {
    /// Marks the file of the function.
    file_id: FileId,
    /// Marks the function.
    function_id: u32,
}

/// Holds a path that a file loads.
#[derive(Clone, Copy, Debug)]
struct RequiredPath {
    /// Marks the file that loads the path.
    file_id: FileId,
    /// Holds the path as the code writes it.
    path_text: FactId,
    /// Says whether the path starts at the folder of the file.
    is_relative_path: bool,
}

/// Holds the methods that stand outside every type.
#[derive(Clone, Debug, Default)]
pub(super) struct FreeFunctions {
    /// Finds a function by its file and by the name that a call writes.
    file_functions: HashMap<(FileId, FactId), u32>,
    /// Lists the functions of each name that stand outside every block, in the order of the files.
    loaded_functions: HashMap<FactId, Vec<LoadedFunction>>,
    /// Holds each file with a file that it loads and that declares a function.
    loaded_file_pairs: HashSet<(FileId, FileId)>,
    /// Lists the paths that the files load, until every file is added.
    required_paths: Vec<RequiredPath>,
}

impl FreeFunctions {
    /// Adds the functions of a file and the paths that it loads.
    pub(super) fn add_file(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        self.add_functions(link_index, linked_file, file_facts);
        self.add_required_paths(link_index, linked_file, file_facts);
    }

    /// Adds the functions that a file declares outside its types, and the methods of its types that a call reaches in
    /// place of a function of Ruby itself.
    fn add_functions(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        let mut declared_functions = file_facts.functions.iter();
        if !declared_functions.any(|function_fact| is_called_by_name(link_index, function_fact)) {
            return;
        }

        // go through the functions in the order of their ids
        for (function_id, function_index) in link_index.list_function_ids(linked_file, file_facts) {
            let function_fact = &file_facts.functions[function_index as usize];
            if !is_called_by_name(link_index, function_fact) {
                continue;
            }

            // take the name that a call writes for a method in a block or of a class
            let function_text = link_index.name_table.text(function_fact.name);
            let method_text = to_method_text(function_text);
            let is_inside_type_or_block = function_fact.owner != NO_FACT || method_text != function_text;
            let written_name = link_index.find_name_key(method_text);

            // keep the first function of a name in the file
            let file_id = linked_file.file_id;
            self.file_functions
                .entry((file_id, written_name))
                .or_insert(function_id);

            // let other files find it unless a block or a type holds it
            if !is_inside_type_or_block {
                let named_functions = self.loaded_functions.entry(written_name).or_default();
                named_functions.push(LoadedFunction { file_id, function_id });
            }
        }
    }

    /// Adds the paths that a file loads by a literal.
    fn add_required_paths(&mut self, link_index: &LinkIndex<'_>, linked_file: LinkedFile<'_>, file_facts: &FileFacts) {
        for declaring_call in &file_facts.declaring_calls {
            let Expression::FunctionCall {
                function_name,
                argument_list,
                ..
            } = file_facts.expression(*declaring_call)
            else {
                continue;
            };

            // pass over the other calls that a file keeps
            let function_text = link_index.name_table.text(function_name);
            if !LOADING_FUNCTIONS.contains(&function_text) {
                continue;
            }

            // keep the text of the path until every file is known
            let first_argument = file_facts.list_values(argument_list).first();
            if let Some(Expression::Text(path_text)) =
                first_argument.map(|path_value| file_facts.expression(*path_value))
            {
                self.required_paths.push(RequiredPath {
                    file_id: linked_file.file_id,
                    path_text,
                    is_relative_path: function_text == RELATIVE_FUNCTION,
                });
            }
        }
    }

    /// Finds the files that the kept paths name once every file is added.
    pub(super) fn resolve_required_paths(&mut self, link_index: &LinkIndex<'_>, project_paths: &ProjectPaths) {
        let function_files: HashSet<FileId> = self
            .loaded_functions
            .values()
            .flatten()
            .map(|loaded_function| loaded_function.file_id)
            .collect();

        // list the names of these files
        let to_path = |file_id: &FileId| link_index.linked_file(*file_id).map(|linked_file| linked_file.path);
        let function_file_names: HashSet<&str> = function_files.iter().filter_map(to_path).map(to_file_stem).collect();

        // look for a file only if some file with a function has the name of the path
        for required_path in std::mem::take(&mut self.required_paths) {
            let path_text = link_index.name_table.text(required_path.path_text);
            let Some(requiring_path) = to_path(&required_path.file_id) else {
                continue;
            };
            if !function_file_names.contains(to_file_stem(path_text)) {
                continue;
            }

            // find the file that the path names
            let is_relative_path = required_path.is_relative_path;
            let loaded_file_path =
                project_paths.find_required_file(link_index, requiring_path, path_text, is_relative_path);

            // keep the pair of the two files if the loaded one has a function
            let loaded_file_id = loaded_file_path.and_then(|loaded_file_path| link_index.find_file(loaded_file_path));
            if let Some(loaded_file_id) = loaded_file_id.filter(|file_id| function_files.contains(file_id)) {
                self.loaded_file_pairs.insert((required_path.file_id, loaded_file_id));
            }
        }
    }

    /// Lists the functions that a call reaches by its name: the one of its own file, or else those of the files that the
    /// calling file loads.
    pub(super) fn list_reached_functions(
        &self,
        link_index: &LinkIndex<'_>,
        calling_file: LinkedFile<'_>,
        function_name: FactId,
    ) -> Vec<u32> {
        if let Some(own_function) = self.file_functions.get(&(calling_file.file_id, function_name)) {
            return vec![*own_function];
        }
        let Some(named_functions) = self.loaded_functions.get(&function_name) else {
            return Vec::new();
        };

        // leave out each function whose file the calling file does not load
        let is_function_loaded = |loaded_function: &&LoadedFunction| {
            let loading_pair = (calling_file.file_id, loaded_function.file_id);
            if self.loaded_file_pairs.contains(&loading_pair) {
                return true;
            }

            // keep a function of a support file, which no code names
            link_index
                .linked_file(loaded_function.file_id)
                .is_some_and(|declaring_file| is_support_file(link_index, calling_file, declaring_file))
        };

        // list the functions that are left
        let read_functions = named_functions.iter().take(MAXIMUM_READ_FUNCTIONS);
        read_functions
            .filter(is_function_loaded)
            .map(|loaded_function| loaded_function.function_id)
            .take(MAXIMUM_REACHED_FUNCTIONS)
            .collect()
    }
}

/// Says whether a call with no object can mean a function: one outside every type, or a method that hides a function of
/// Ruby itself, such as a class's own `open`.
fn is_called_by_name(link_index: &LinkIndex<'_>, function_fact: &FunctionFact) -> bool {
    let method_text = to_method_text(link_index.name_table.text(function_fact.name));
    function_fact.owner == NO_FACT || KERNEL_FUNCTIONS.contains(&method_text)
}

/// Returns the name that a call writes for a method.
fn to_method_text(function_text: &str) -> &str {
    let written_name = function_text.strip_prefix(BLOCK_METHOD_START);
    let written_name = written_name.or_else(|| function_text.strip_prefix(CLASS_METHOD_START));
    written_name.unwrap_or(function_text)
}

/// Says whether a file can call the functions of another file that it does not load. The other file sets up the
/// application or supports the same tests.
fn is_support_file(link_index: &LinkIndex<'_>, calling_file: LinkedFile<'_>, declaring_file: LinkedFile<'_>) -> bool {
    if declaring_file.path.contains(INITIALIZER_FOLDER) {
        let seen_projects = link_index.linked_projects.list_seen_projects(calling_file.project_id);
        return declaring_file.project_id == calling_file.project_id
            || seen_projects.binary_search(&declaring_file.project_id).is_ok();
    }

    // compare the folders of the tests
    let Some((test_folder, path_in_test_folder)) = split_test_path(declaring_file.path) else {
        return false;
    };
    let has_same_tests =
        split_test_path(calling_file.path).is_some_and(|(calling_folder, _)| calling_folder == test_folder);

    // look for a folder or a file that every test of the project loads
    let is_in_support_folder = path_in_test_folder
        .split('/')
        .any(|folder_name| SUPPORT_FOLDERS.contains(&folder_name));
    let has_support_name = SUPPORT_FILE_ENDS
        .iter()
        .any(|file_end| to_file_stem(path_in_test_folder).ends_with(file_end));
    has_same_tests && (is_in_support_folder || has_support_name)
}

/// Splits the path of a test into the folder that holds all tests of its project and the path below it.
fn split_test_path(file_path: &str) -> Option<(&str, &str)> {
    let mut folder_start = 0;
    for folder_name in file_path.split('/') {
        let folder_end = folder_start + folder_name.len();

        // leave out a file whose own name is the one of a test folder
        if TEST_FOLDERS.contains(&folder_name) && folder_end < file_path.len() {
            return Some((&file_path[..folder_end], &file_path[folder_end + 1..]));
        }
        folder_start = folder_end + 1;
    }
    None
}

/// Returns the name of a file without the ending of a Ruby file. A required path can leave it out.
fn to_file_stem(file_path: &str) -> &str {
    let file_name = to_file_name(file_path);
    file_name.strip_suffix(RUBY_ENDING).unwrap_or(file_name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_folder_of_the_tests() {
        for (file_path, split_path) in [
            (
                "spec/support/rental_helpers.rb",
                Some(("spec", "support/rental_helpers.rb")),
            ),
            (
                "kit/test/models/rental_test.rb",
                Some(("kit/test", "models/rental_test.rb")),
            ),
            ("app/models/spec.rb", None),
            ("lib/tasks/spec", None),
        ] {
            assert_eq!(split_test_path(file_path), split_path, "{file_path}");
        }
    }
}
