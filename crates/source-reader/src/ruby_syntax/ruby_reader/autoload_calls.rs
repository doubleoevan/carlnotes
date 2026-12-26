//! Keeps the calls that say where a Ruby project loads its classes from, and which files a file loads by itself.

use super::RubyReader;
use crate::untyped_languages::facts::{Expression, FactId};

/// Names the method of a loader that adds a folder.
pub(crate) const FOLDER_METHOD: &str = "push_dir";

/// Names the method of a loader that leaves the name of a folder out of the constants below it.
pub(crate) const COLLAPSE_METHOD: &str = "collapse";

/// Lists the settings of Rails that hold the folders to load from.
const FOLDER_SETTINGS: [&str; 3] = ["autoload_paths", "autoload_once_paths", "eager_load_paths"];

/// Lists the methods that add a folder to one of these settings.
const ADDING_METHODS: [&str; 5] = ["<<", "append", "concat", "push", "unshift"];

/// Names the function that loads a file by a path from the folder of the calling file.
pub(crate) const RELATIVE_FUNCTION: &str = "require_relative";

/// Lists the functions that load a file by the path in their first argument.
pub(crate) const LOADING_FUNCTIONS: [&str; 3] = [RELATIVE_FUNCTION, "require", "load"];

impl RubyReader<'_, '_> {
    /// Keeps a call that adds a folder to load from. The link step reads the folder.
    pub(super) fn keep_autoload_call(&mut self, call_value: FactId) {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::Call {
            object_value,
            method_name,
            ..
        } = file_facts.expression(call_value)
        else {
            return;
        };

        // compare the name of the method, and of the setting that it changes
        let method_name = self.fact_builder.name_text(method_name);
        let is_loader_call = method_name == FOLDER_METHOD || method_name == COLLAPSE_METHOD;
        let assigned_name = method_name.strip_suffix('=').unwrap_or_default();
        let has_added_folder = ADDING_METHODS.contains(&method_name) && self.is_folder_setting(object_value);
        if is_loader_call || FOLDER_SETTINGS.contains(&assigned_name) || has_added_folder {
            self.fact_builder.file_facts.declaring_calls.push(call_value);
        }
    }

    /// Keeps a call that loads a file by a known path. The link step looks there for the methods outside every type.
    pub(super) fn keep_loading_call(&mut self, method_name: &str, argument_list: FactId, call_value: FactId) {
        if !LOADING_FUNCTIONS.contains(&method_name) {
            return;
        }

        // read the path from the first argument
        let file_facts = &mut self.fact_builder.file_facts;
        let path_value = file_facts.list_values(argument_list).first().copied();
        let path_expression = path_value.map(|path_value| file_facts.expression(path_value));
        if matches!(path_expression, Some(Expression::Text(_))) {
            file_facts.declaring_calls.push(call_value);
        }
    }

    /// Says whether a value is a setting of Rails that holds the folders to load from.
    fn is_folder_setting(&self, setting_value: FactId) -> bool {
        match self.fact_builder.file_facts.expression(setting_value) {
            Expression::Call { method_name, .. } => FOLDER_SETTINGS.contains(&self.fact_builder.name_text(method_name)),
            _ => false,
        }
    }
}
