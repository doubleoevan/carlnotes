//! Finds the constant that the path of a Ruby file names. Rails and Zeitwerk load a constant from the file whose path
//! below an autoload folder holds the constant's words.

use std::cmp::Reverse;
use std::collections::HashSet;

use super::RubyLanguage;
use super::constant_keys::{MODULE_SEPARATOR, PathKey};
use crate::import_resolver::glob_pattern::{GlobPattern, compile_glob};
use crate::import_resolver::ruby_projects::APP_FOLDER;
use crate::name_table::FactId;
use crate::package_manifests::read_budget::ReadBudget;
use crate::repository_path::{join_path, strip_folder};
use crate::ruby_syntax::ruby_reader::autoload_calls::{COLLAPSE_METHOD, FOLDER_METHOD};
use crate::untyped_languages::facts::{Expression, FileFacts};
use crate::untyped_languages::known_values::{KnownValue, KnownValueReader};
use crate::untyped_languages::link_index::{LinkIndex, LinkedFile};

/// Names the folder of a project that holds the code of its library.
pub(super) const LIBRARY_FOLDER: &str = "lib";

/// Names the folder below each folder of `app` whose files name their constants without it.
const CONCERNS_FOLDER: &str = "concerns";

/// Ends the path of a file that Ruby can load a constant from.
pub(super) const RUBY_ENDING: &str = ".rb";

/// Names the option that gives a folder a module.
const NAMESPACE_OPTION: &str = "namespace";

/// Limits the folders that the settings of a repository add.
const MAXIMUM_ADDED_FOLDERS: usize = 256;

/// Limits the values that the search for the folders of one setting reads.
const MAXIMUM_READ_VALUES: usize = 256;

/// Holds a folder that a setting adds.
#[derive(Clone, Debug)]
struct AddedFolder {
    /// Matches the path of the folder.
    folder_pattern: GlobPattern,
    /// Names the module that the folder stands for. Most folders stand for none.
    module_name: String,
}

/// Holds the folders that the settings of the projects name.
#[derive(Clone, Debug, Default)]
pub(super) struct AutoloadFolders {
    /// Lists the folders to load constants from.
    added_folders: Vec<AddedFolder>,
    /// Matches the folders whose names stand for no module.
    collapsed_folders: Vec<GlobPattern>,
}

/// Holds the modules that the constants of one folder stand in.
#[derive(Debug)]
pub(super) struct FolderModules {
    /// Lists the key of each module, from the outside in.
    pub module_keys: Vec<u64>,
    /// Holds the parts of the innermost module.
    folder_key: PathKey,
}

impl FolderModules {
    /// Returns the key of the constant that a file of the folder names.
    pub(super) fn to_constant_key(&self, file_name: &str) -> u64 {
        let mut path_key = self.folder_key.clone();
        path_key.add_name_part(file_name.strip_suffix(RUBY_ENDING).unwrap_or(file_name));
        path_key.to_key()
    }
}

impl AutoloadFolders {
    /// Finds the modules of a folder, or nothing for one that no constant loads from.
    pub(super) fn find_folder_modules(
        &self,
        project_folder: &str,
        file_folder: &str,
        read_budget: &mut ReadBudget,
    ) -> Option<FolderModules> {
        let (root_length, module_name) = self.find_root_folder(project_folder, file_folder, read_budget)?;

        // start with the modules that the loader names
        let mut path_key = PathKey::default();
        let mut module_keys = Vec::new();
        let module_parts = module_name.split(MODULE_SEPARATOR);
        for module_part in module_parts.filter(|module_part| !module_part.is_empty()) {
            path_key.add_name_part(module_part);
            module_keys.push(path_key.to_key());
        }

        // find the folders whose names stand for no module
        let mut collapsed_lengths = HashSet::new();
        for folder_pattern in &self.collapsed_folders {
            collapsed_lengths.extend(folder_pattern.list_folder_lengths(file_folder, read_budget));
        }

        // add each other folder below the root as a module
        let mut folder_length = root_length;
        let folder_names = file_folder[root_length..].split('/');
        for folder_name in folder_names.filter(|folder_name| !folder_name.is_empty()) {
            // count the sign between two folders too
            folder_length += usize::from(folder_length > 0) + folder_name.len();
            if !collapsed_lengths.contains(&folder_length) {
                path_key.add_name_part(folder_name);
                module_keys.push(path_key.to_key());
            }
        }

        // keep the key of the folder itself for its files
        Some(FolderModules {
            module_keys,
            folder_key: path_key,
        })
    }

    /// Finds the nearest folder that constants load from, which is the folder itself or one above it. Returns the
    /// length of its path and the module that it stands for.
    fn find_root_folder(
        &self,
        project_folder: &str,
        file_folder: &str,
        read_budget: &mut ReadBudget,
    ) -> Option<(usize, &str)> {
        let added_folders = self.added_folders.iter().filter_map(|added_folder| {
            let folder_lengths = added_folder
                .folder_pattern
                .list_folder_lengths(file_folder, read_budget);
            Some((*folder_lengths.last()?, added_folder.module_name.as_str()))
        });

        // take the longest folder. if two are equally long, a setting wins over the folders of Rails and gems and over
        // a later setting
        let common_folder_length = find_common_folder(project_folder, file_folder);
        added_folders
            .chain(common_folder_length.map(|common_folder_length| (common_folder_length, "")))
            .min_by_key(|(root_length, _)| Reverse(*root_length))
    }

    /// Adds the folders that a glob names.
    fn add_folder(&mut self, folder_glob: &str, module_name: &str) {
        let folder_pattern = compile_glob(folder_glob).filter(|_| self.added_folders.len() < MAXIMUM_ADDED_FOLDERS);
        self.added_folders
            .extend(folder_pattern.map(|folder_pattern| AddedFolder {
                folder_pattern,
                module_name: module_name.to_owned(),
            }));
    }

    /// Leaves the names of the folders that a glob names out of the constants below them.
    fn collapse_folder(&mut self, folder_glob: &str) {
        let folder_pattern = compile_glob(folder_glob).filter(|_| self.collapsed_folders.len() < MAXIMUM_ADDED_FOLDERS);
        self.collapsed_folders.extend(folder_pattern);
    }
}

/// Finds the folder that Rails or a gem loads the constants of a folder from: a folder of `app`, its `concerns` or `lib`.
/// Returns the length of its path.
fn find_common_folder(project_folder: &str, file_folder: &str) -> Option<usize> {
    let project_path = strip_folder(file_folder, project_folder)?;
    let project_length = file_folder.len() - project_path.len();
    let mut path_parts = project_path.split('/');

    // take `lib` itself, and a folder of `app` with the `concerns` in it
    let common_folder_length = match path_parts.next()? {
        LIBRARY_FOLDER => LIBRARY_FOLDER.len(),
        APP_FOLDER => {
            let loaded_folder_length = APP_FOLDER.len() + 1 + path_parts.next()?.len();
            match path_parts.next() {
                Some(CONCERNS_FOLDER) => loaded_folder_length + 1 + CONCERNS_FOLDER.len(),
                _ => loaded_folder_length,
            }
        }
        _ => return None,
    };
    Some(project_length + common_folder_length)
}

impl RubyLanguage<'_> {
    /// Keeps the folders that the settings of a file add.
    pub(super) fn add_autoload_folders<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        linked_file: LinkedFile<'read>,
        file_facts: &FileFacts,
    ) {
        let mut known_value_reader = KnownValueReader::new(link_index, linked_file, file_facts);
        for declaring_call in &file_facts.declaring_calls {
            let Expression::Call {
                method_name,
                argument_list,
                ..
            } = file_facts.expression(*declaring_call)
            else {
                continue;
            };

            // read the module of `push_dir("app/api", namespace: Api)`
            let argument_values = file_facts.list_values(argument_list);
            let module_name = argument_values
                .iter()
                .find_map(|argument_value| find_module_name(link_index, file_facts, *argument_value));

            // list the folders that the arguments name. `push_dir` takes one
            let method_name = link_index.name_table.text(method_name);
            let folder_count = if method_name == FOLDER_METHOD {
                argument_values.len().min(1)
            } else {
                argument_values.len()
            };
            let folder_globs = list_folder_globs(&mut known_value_reader, &argument_values[..folder_count]);

            // add each folder, or leave its name out of the constants
            let mut ruby_declarations = self.ruby_declarations.borrow_mut();
            let autoload_folders = &mut ruby_declarations.autoload_folders;
            for folder_glob in folder_globs {
                match method_name {
                    COLLAPSE_METHOD => autoload_folders.collapse_folder(&folder_glob),
                    _ => autoload_folders.add_folder(&folder_glob, module_name.unwrap_or_default()),
                }
            }
        }
    }
}

/// Returns the name of the module that an option gives a folder.
fn find_module_name<'index>(
    link_index: &'index LinkIndex<'_>,
    file_facts: &FileFacts,
    argument_value: FactId,
) -> Option<&'index str> {
    let Expression::NamedArgument {
        argument_name,
        argument_value,
    } = file_facts.expression(argument_value)
    else {
        return None;
    };

    // return the name only for the option that sets a module
    match file_facts.expression(argument_value) {
        Expression::ConstantName { constant_name, .. }
            if link_index.name_table.text(argument_name) == NAMESPACE_OPTION =>
        {
            Some(link_index.name_table.text(constant_name))
        }
        _ => None,
    }
}

/// Lists the paths that the values of a setting name. A path can hold a wildcard, as in `Dir["app/domains/*"]`.
pub(super) fn list_folder_globs(
    known_value_reader: &mut KnownValueReader<'_, '_>,
    given_values: &[FactId],
) -> Vec<String> {
    let link_index = known_value_reader.link_index;
    let file_facts = known_value_reader.file_facts;
    let root_folder = link_index
        .linked_projects
        .root_folder(known_value_reader.linked_file.project_id);

    // read the inner values of a list and of the calls that change one
    let mut folder_globs = Vec::new();
    let mut unread_values: Vec<FactId> = given_values.iter().rev().copied().collect();
    for _ in 0..MAXIMUM_READ_VALUES {
        let Some(unread_value) = unread_values.pop() else {
            break;
        };

        // go on with the values inside a list and a choice
        match file_facts.expression(unread_value) {
            Expression::Array(value_list) => {
                let (item_pairs, _) = file_facts.list_values(value_list).as_chunks::<2>();
                unread_values.extend(item_pairs.iter().rev().map(|[_, item_value]| *item_value));
            }
            Expression::Choice(value_list) => unread_values.extend(file_facts.list_values(value_list)),
            Expression::Spread(list_value) => unread_values.push(list_value),
            Expression::Call {
                object_value,
                argument_list,
                ..
            } => match file_facts.expression(object_value) {
                Expression::ConstantName { constant_name, .. }
                    if link_index.name_table.text(constant_name) == "Dir" =>
                {
                    unread_values.extend(file_facts.list_values(argument_list));
                }
                _ => unread_values.push(object_value),
            },

            // take a text as a path from the project's root
            _ => match known_value_reader.read_known_value(unread_value) {
                KnownValue::Path(folder_path) => folder_globs.extend(join_path("", &folder_path)),
                KnownValue::Text(folder_text) => folder_globs.extend(join_path(root_folder, &folder_text)),
                _ => {}
            },
        }
    }
    folder_globs
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository_path::{to_file_name, to_folder};

    /// Says whether a path names a constant.
    fn names_constant(autoload_folders: &AutoloadFolders, file_path: &str, constant_name: &str) -> bool {
        let read_budget = &mut ReadBudget::new(1_000);
        let folder_modules = autoload_folders.find_folder_modules("", to_folder(file_path), read_budget);
        let constant_key = folder_modules.map(|folder_modules| folder_modules.to_constant_key(to_file_name(file_path)));
        constant_key == Some(PathKey::new(constant_name).to_key())
    }

    #[test]
    fn reads_the_folders_of_rails_and_of_a_gem() {
        let autoload_folders = AutoloadFolders::default();
        for (file_path, constant_name) in [
            ("app/models/rental.rb", "Rental"),
            ("app/models/concerns/payable.rb", "Payable"),
            ("app/controllers/concerns/admin/filters.rb", "Admin::Filters"),
            (
                "app/services/billing/concerns/rounding.rb",
                "Billing::Concerns::Rounding",
            ),
            ("lib/fleet/price.rb", "Fleet::Price"),
            ("lib/fleet.rb", "Fleet"),
        ] {
            assert!(
                names_constant(&autoload_folders, file_path, constant_name),
                "{file_path}"
            );
        }

        // expect no constant for a file beside the folders or outside them
        for file_folder in ["app", "config", ""] {
            let folder_modules = autoload_folders.find_folder_modules("", file_folder, &mut ReadBudget::new(1_000));
            assert!(folder_modules.is_none(), "{file_folder}");
        }
    }

    #[test]
    fn reads_the_folders_that_the_settings_name() {
        let mut autoload_folders = AutoloadFolders::default();
        autoload_folders.add_folder("app/api", "Api");
        autoload_folders.add_folder("app/domains/*", "");
        autoload_folders.collapse_folder("app/domains/*/models");
        for (file_path, constant_name) in [
            ("app/api/rentals.rb", "Api::Rentals"),
            ("app/domains/billing/totals.rb", "Totals"),
            ("app/domains/billing/models/invoice.rb", "Invoice"),
            ("app/domains/billing/models/old/invoice.rb", "Old::Invoice"),
            ("app/domains/setup.rb", "Setup"),
            ("app/models/rental.rb", "Rental"),
        ] {
            assert!(
                names_constant(&autoload_folders, file_path, constant_name),
                "{file_path}"
            );
        }
    }
}
