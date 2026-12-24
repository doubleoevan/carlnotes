//! Resolves the path aliases that a `tsconfig` declares and follows `extends` inside the selection.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::import_resolver::is_typescript_settings;
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::import_resolver::workspaces::{Workspaces, match_wildcard};
use crate::package_call_sites::script_call_sites::{SpecifierPackage, to_specifier_package};
use crate::package_manifests::json_document::{JsonDocument, JsonValue};
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Limits the `extends` entries read from one settings file.
const MAXIMUM_EXTENDED_FILES: usize = 16;

/// Limits the settings files that one chain of `extends` reaches.
const MAXIMUM_CHAIN_FILES: usize = 32;

/// Limits the aliases of one settings file. An import compares its name with each of them.
const MAXIMUM_ALIASES: usize = 4096;

/// Limits the paths that one alias stands for. An import tries each of them.
const MAXIMUM_ALIAS_PATHS: usize = 64;

/// Holds the aliases of every settings file.
#[derive(Default)]
pub struct PathAliases {
    /// Lists the aliases of each folder's settings files, with `tsconfig.json` first.
    alias_settings_by_folder: HashMap<String, Vec<AliasSettings>>,
}

/// Holds one settings file's aliases after its `extends`.
#[derive(Clone, Debug, Default)]
struct AliasSettings {
    /// Holds the folder that bare imports start at.
    base_folder: Option<String>,
    /// Lists the aliases.
    aliases: Vec<PathAlias>,
}

/// Holds one alias.
#[derive(Clone, Debug)]
struct PathAlias {
    /// Holds the pattern, such as `@/*`.
    pattern: String,
    /// Lists the paths that the alias stands for. Each path is relative to the repository.
    module_patterns: Vec<String>,
}

/// Holds one settings file as it is written.
struct TypescriptSettings {
    /// Lists the files that the settings file extends.
    extended_files: Vec<String>,
    /// Holds the settings file's own base folder.
    base_folder: Option<String>,
    /// Holds the settings file's own aliases. Each path is relative to the chain's base folder or to the file's folder.
    paths: Option<Vec<(String, Vec<String>)>>,
}

impl PathAliases {
    /// Reads the settings files of a selection.
    pub fn read(manifest_texts: &[(String, String)], workspaces: &Workspaces, selected_paths: &SelectedPaths) -> Self {
        // path order puts `tsconfig.json` after `tsconfig.base.json`. a sort key moves `tsconfig.json` first
        let settings_by_path: BTreeMap<&str, TypescriptSettings> = manifest_texts
            .iter()
            .filter(|(path, _)| is_typescript_settings(to_file_name(path)) || to_file_name(path) == "jsconfig.json")
            .filter_map(|(path, text)| Some((path.as_str(), TypescriptSettings::parse(path, text)?)))
            .collect();
        let mut settings_paths: Vec<&str> = settings_by_path.keys().copied().collect();
        settings_paths.sort_by_key(|settings_path| (to_file_name(settings_path) != "tsconfig.json", *settings_path));

        // resolve what each file extends once
        let mut path_aliases = Self::default();
        for settings_path in settings_paths {
            let settings_chain = SettingsChain {
                settings_by_path: &settings_by_path,
                workspaces,
                selected_paths,
            };

            // keep a file with a base folder or aliases. one folder can hold several settings files
            if let Some(alias_settings) = settings_chain.resolve(settings_path) {
                path_aliases
                    .alias_settings_by_folder
                    .entry(to_folder(settings_path).to_owned())
                    .or_default()
                    .push(alias_settings);
            }
        }

        // return each folder's settings files with `tsconfig.json` first
        path_aliases
    }

    /// Finds the selected file that an alias stands for. The nearest folder with settings decides, as in TypeScript.
    pub fn resolve(&self, importer_folder: &str, specifier: &str, selected_paths: &SelectedPaths) -> Option<String> {
        to_folder_chain(importer_folder)
            .find_map(|folder| self.alias_settings_by_folder.get(folder))?
            .iter()
            .find_map(|alias_settings| alias_settings.resolve(specifier, selected_paths))
    }
}

impl AliasSettings {
    /// Finds the selected file that an import stands for under one settings file.
    fn resolve(&self, specifier: &str, selected_paths: &SelectedPaths) -> Option<String> {
        // the alias with the longest fixed start wins, as it does in TypeScript
        let aliased_path =
            self.aliases
                .iter()
                .filter_map(|alias| Some((alias, match_wildcard(&alias.pattern, specifier)?)))
                .max_by_key(|(alias, _)| alias.pattern.find('*').unwrap_or(usize::MAX))
                // try each place that the alias names
                .and_then(|(alias, wildcard_text)| {
                    alias.module_patterns.iter().find_map(|module_pattern| {
                        selected_paths.find_module(&module_pattern.replace('*', wildcard_text))
                    })
                });

        // any other import can start at the base folder
        aliased_path.or_else(|| selected_paths.find_module(&join_path(self.base_folder.as_ref()?, specifier)?))
    }
}

impl TypescriptSettings {
    /// Reads one settings file.
    fn parse(settings_path: &str, settings_text: &str) -> Option<Self> {
        let json_document = JsonDocument::parse(settings_text)?;
        let settings = json_document.to_value()?;
        let compiler_options = settings.get("compilerOptions");
        let base_folder = compiler_options
            .and_then(|options| options.get("baseUrl")?.to_string_value())
            .and_then(|base_url| join_path(to_folder(settings_path), &base_url));

        // read the aliases in file order
        let paths = compiler_options.and_then(|options| options.get("paths")).map(|paths| {
            paths
                .list_entries()
                .into_iter()
                .map(|entry| (entry.key, entry.value.list_strings()))
                .collect()
        });

        // list the files that the settings file extends, up to the limit
        Some(Self {
            extended_files: settings
                .get("extends")
                .map(JsonValue::list_strings)
                .unwrap_or_default()
                .into_iter()
                .take(MAXIMUM_EXTENDED_FILES)
                .collect(),
            base_folder,
            paths,
        })
    }
}

/// Follows `extends` from one settings file to the next.
struct SettingsChain<'settings> {
    /// Holds each settings file by its path.
    settings_by_path: &'settings BTreeMap<&'settings str, TypescriptSettings>,
    /// Finds a settings file that a workspace package shares.
    workspaces: &'settings Workspaces,
    /// Holds the selected paths.
    selected_paths: &'settings SelectedPaths,
}

impl SettingsChain<'_> {
    /// Joins a settings file with every file that it extends. A file's own value wins and so does a later `extends`.
    fn resolve(&self, path: &str) -> Option<AliasSettings> {
        let mut alias_settings = AliasSettings::default();
        let mut chain_paths = None;
        let mut paths_folder = String::new();
        let mut passed_paths = HashSet::new();
        let mut unread_paths = vec![path.to_owned()];

        // a cycle of `extends` ends at the first file that the chain meets again
        while let Some(settings_path) = unread_paths.pop() {
            let Some(settings) = self.settings_by_path.get(settings_path.as_str()) else {
                continue;
            };
            if !passed_paths.insert(settings_path.clone()) {
                continue;
            }

            // a chain stops once it reaches the limit of files
            if passed_paths.len() > MAXIMUM_CHAIN_FILES {
                break;
            }

            // keep the first base folder that the chain reaches
            if alias_settings.base_folder.is_none() {
                alias_settings.base_folder.clone_from(&settings.base_folder);
            }

            // the first file with `paths`, even an empty `paths`, sets all of the chain's aliases
            if let Some(paths) = settings.paths.as_ref().filter(|_| chain_paths.is_none()) {
                chain_paths = Some(paths);
                paths_folder = to_folder(&settings_path).to_owned();
            }

            // the files that this settings file extends come after this settings file
            unread_paths.extend(
                settings
                    .extended_files
                    .iter()
                    .filter_map(|extended_file| self.find_extended_path(&settings_path, extended_file)),
            );
        }

        // a chain with no base folder and no `paths` leaves its folder to the settings of a folder above
        if alias_settings.base_folder.is_none() && chain_paths.is_none() {
            return None;
        }

        // the aliases start at the chain's base folder, or else at the folder of the file that declares the aliases
        if let Some(paths) = chain_paths {
            let alias_folder = alias_settings.base_folder.as_deref().unwrap_or(&paths_folder);
            alias_settings.aliases = to_path_aliases(paths, alias_folder);
        }
        Some(alias_settings)
    }

    /// Finds the settings file that an `extends` names.
    fn find_extended_path(&self, settings_path: &str, extended_file: &str) -> Option<String> {
        let settings_folder = to_folder(settings_path);
        let base_path = if extended_file.starts_with('.') {
            join_path(settings_folder, extended_file)?
        } else {
            // a package shares its settings by a path or as its `tsconfig.json`
            let SpecifierPackage { package_name, subpath } = to_specifier_package(extended_file)?;
            let package_folder = self.workspaces.find_package_folder(settings_folder, package_name)?;
            join_path(package_folder, subpath.unwrap_or("tsconfig.json"))?
        };
        self.selected_paths.find_module(&base_path)
    }
}

/// Moves each alias's paths from their folder to the repository's root, up to the limits.
fn to_path_aliases(paths: &[(String, Vec<String>)], alias_folder: &str) -> Vec<PathAlias> {
    paths
        .iter()
        .take(MAXIMUM_ALIASES)
        .map(|(pattern, module_patterns)| PathAlias {
            pattern: pattern.clone(),
            module_patterns: module_patterns
                .iter()
                .take(MAXIMUM_ALIAS_PATHS)
                .filter_map(|module_pattern| join_path(alias_folder, module_pattern))
                .collect(),
        })
        .collect()
}
