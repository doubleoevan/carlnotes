//! Finds the selected files that Ruby code loads by their paths: `require`, `require_relative`, `load` and `autoload`.

use std::collections::{BTreeSet, HashSet};

use super::RubyLanguage;
use super::autoload_folders::{LIBRARY_FOLDER, RUBY_ENDING, list_folder_globs};
use super::project_paths::ProjectPaths;
use crate::import_resolver::glob_pattern::compile_glob;
use crate::name_table::FactId;
use crate::package_manifests::read_budget::ReadBudget;
use crate::repository_path::{join_path, to_folder};
use crate::ruby_syntax::ruby_reader::autoload_calls::RELATIVE_FUNCTION;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::known_values::{KnownValue, KnownValueReader};
use crate::untyped_languages::link_index::LinkIndex;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_typing::FileTyping;

/// Lists the characters that let one glob match several paths.
const WILDCARDS: [char; 4] = ['*', '?', '{', '['];

/// Starts a path from the folder that the program runs in.
const OWN_FOLDER_START: &str = "./";

/// Lists the functions that load a file with the index of the argument that names it.
const LOADING_ARGUMENTS: [(&str, usize); 4] = [(RELATIVE_FUNCTION, 0), ("require", 0), ("load", 0), ("autoload", 1)];

/// Limits the files that the loops of one file load.
const MAXIMUM_LOADED_FILES: usize = 4_096;

/// Limits the steps that the globs of one file take. `**/*.rb` takes half of it in a repository with 100,000 files.
const MAXIMUM_GLOB_STEPS: usize = 1_000_000;

/// Finds the files that the loops of one file load.
struct LoopFiles<'read> {
    /// Holds the loops that are read.
    read_loops: HashSet<FactId>,
    /// Holds the globs that are read.
    read_globs: HashSet<String>,
    /// Counts the steps that are left for more globs.
    read_budget: ReadBudget,
    /// Holds the paths of the files.
    loaded_file_paths: BTreeSet<&'read str>,
}

impl RubyLanguage<'_> {
    /// Adds the selected files that a file loads by a path that can't change.
    pub(super) fn add_required_files<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
        let project_paths = &self.ruby_declarations.borrow().project_paths;
        let mut known_value_reader = KnownValueReader::new(link_index, file_typing.linked_file, file_facts);
        let mut loop_files = LoopFiles::default();
        for used_operation in used_operations {
            // find a function that loads a file
            let function_name = link_index.name_table.text(used_operation.operation_name);
            let Some((_, path_index)) = LOADING_ARGUMENTS
                .iter()
                .find(|(loading_function, _)| *loading_function == function_name)
            else {
                continue;
            };

            // read the path that the function gets
            let path_value = file_facts.list_values(used_operation.argument_list).get(*path_index);
            let Some(path_value) = path_value.filter(|_| used_operation.operation_kind == OperationKind::Function)
            else {
                continue;
            };

            // read the files of a folder for the variable of a loop
            if let Expression::ClosureParameter { context_id, .. } = file_facts.expression(*path_value) {
                loop_files.add_loop(&mut known_value_reader, context_id);
                continue;
            }

            // find the file of a path or of a text
            let required_file = match known_value_reader.read_known_value(*path_value) {
                KnownValue::Path(file_path) => {
                    join_path("", &file_path).and_then(|file_path| find_ruby_file(link_index, &file_path))
                }
                KnownValue::Text(path_text) => {
                    let is_relative_path = function_name == RELATIVE_FUNCTION;
                    project_paths.find_required_file(
                        link_index,
                        file_typing.linked_file.path,
                        &path_text,
                        is_relative_path,
                    )
                }
                _ => continue,
            };
            file_links.referenced_paths.extend(required_file);
        }
        file_links.referenced_paths.extend(loop_files.loaded_file_paths);
    }
}

impl Default for LoopFiles<'_> {
    fn default() -> Self {
        Self {
            read_loops: HashSet::new(),
            read_globs: HashSet::new(),
            read_budget: ReadBudget::new(MAXIMUM_GLOB_STEPS),
            loaded_file_paths: BTreeSet::new(),
        }
    }
}

impl<'read> LoopFiles<'read> {
    /// Adds the selected files that `Dir[File.join(__dir__, "tasks", "*.rb")].each { |path| require path }` loads.
    fn add_loop(&mut self, known_value_reader: &mut KnownValueReader<'_, 'read>, context_id: FactId) {
        let (link_index, file_facts) = (known_value_reader.link_index, known_value_reader.file_facts);
        let loop_context = file_facts.contexts.get(context_id as usize);
        let Some(loop_context) = loop_context.filter(|_| self.read_loops.insert(context_id)) else {
            return;
        };

        // read the list that `each` goes through
        let Expression::Call { object_value, .. } = file_facts.expression(loop_context.list_or_call) else {
            return;
        };

        // read each glob once
        for folder_glob in list_folder_globs(known_value_reader, &[object_value]) {
            if !self.read_globs.contains(&folder_glob) {
                self.add_matching_files(link_index.list_selected_paths(), &folder_glob);
                self.read_globs.insert(folder_glob);
            }
        }
    }

    /// Adds the Ruby files that a glob matches.
    fn add_matching_files(&mut self, selected_paths: &[&'read str], folder_glob: &str) {
        let Some(glob_pattern) = compile_glob(folder_glob) else {
            return;
        };

        // look at the paths that start as the glob does. the paths are in order
        let fixed_start = folder_glob.split(WILDCARDS).next().unwrap_or_default();
        let first_index = selected_paths.partition_point(|selected_path| *selected_path < fixed_start);
        for selected_path in &selected_paths[first_index..] {
            let has_room = self.loaded_file_paths.len() < MAXIMUM_LOADED_FILES && !self.read_budget.is_used_up();
            if !has_room || !selected_path.starts_with(fixed_start) {
                break;
            }

            // match the whole path. each path takes a step, because thousands of globs can look at all of them
            self.read_budget.spend_steps(1);
            if selected_path.ends_with(RUBY_ENDING) && glob_pattern.is_match(selected_path, &mut self.read_budget) {
                self.loaded_file_paths.insert(selected_path);
            }
        }
    }
}

impl ProjectPaths {
    /// Finds the selected file that a text names in a file. The text can leave out the ending.
    pub(super) fn find_required_file<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        requiring_path: &str,
        path_text: &str,
        is_relative_path: bool,
    ) -> Option<&'read str> {
        if is_relative_path {
            return find_ruby_file(link_index, &join_path(to_folder(requiring_path), path_text)?);
        }

        // look in the folder that the program runs in
        let (project_folder, project_id) = link_index.linked_projects.find_project_folder(requiring_path);
        if path_text.starts_with(OWN_FOLDER_START) {
            return find_ruby_file(link_index, &join_path(project_folder, path_text)?);
        }

        // look below the `lib` of the project and of the gems that the repository holds
        let library_path = join_path(LIBRARY_FOLDER, path_text)?;
        let library_file = self.find_file(link_index, project_id, &library_path);
        library_file.or_else(|| self.find_file(link_index, project_id, &format!("{library_path}{RUBY_ENDING}")))
    }
}

/// Finds the selected file of a path, which can leave out its ending.
fn find_ruby_file<'read>(link_index: &LinkIndex<'read>, required_path: &str) -> Option<&'read str> {
    let file_path = link_index.find_path(required_path);
    file_path.or_else(|| link_index.find_path(&format!("{required_path}{RUBY_ENDING}")))
}
