//! Holds the import aliases of the bundlers and the ones that a framework brings along.
//!
//! An alias that leads to no selected file has no effect.

pub mod settings_reader;

use std::collections::{BTreeSet, HashMap};

use crate::import_resolver::bundler_aliases::settings_reader::list_aliases;
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::import_resolver::workspaces::Workspaces;
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};

/// Lists how the names of the settings files start.
const SETTINGS_FILE_STARTS: [&str; 10] = [
    "vite.config.",
    "electron.vite.config.",
    "svelte.config.",
    "nuxt.config.",
    "vue.config.",
    "quasar.config.",
    "quasar.conf.",
    "wxt.config.",
    "rsbuild.config.",
    "webpack.",
];

/// Lists the endings of a settings file.
const SETTINGS_FILE_ENDINGS: [&str; 6] = [".js", ".ts", ".mjs", ".mts", ".cjs", ".cts"];

/// Lists the aliases that a framework brings along, by the package and by the settings file that show the framework.
const FRAMEWORK_ALIASES: [FrameworkAliases; 5] = [
    FrameworkAliases {
        package_names: &["@sveltejs/kit"],
        settings_file_start: "svelte.config.",
        aliases: &[("$lib", "src/lib")],
    },
    FrameworkAliases {
        package_names: &["@vue/cli-service"],
        settings_file_start: "vue.config.",
        aliases: &[("@", "src")],
    },
    FrameworkAliases {
        package_names: &["nuxt", "nuxt3", "nuxt-edge", "nuxt-nightly"],
        settings_file_start: "nuxt.config.",
        aliases: NUXT_ALIASES,
    },
    FrameworkAliases {
        package_names: &["@quasar/app-vite", "@quasar/app-webpack", "@quasar/app"],
        settings_file_start: "quasar.conf",
        aliases: QUASAR_ALIASES,
    },
    // the webpack template of Vue 2 keeps its settings in `build/`, a folder that no selection holds
    FrameworkAliases {
        package_names: &["vue-loader"],
        settings_file_start: "webpack.base.conf",
        aliases: &[("@", "src"), ("src", "src")],
    },
];

/// Holds the aliases of one framework.
struct FrameworkAliases {
    /// Lists the packages that an app of the framework declares.
    package_names: &'static [&'static str],
    /// Holds how the name of the framework's settings file starts.
    settings_file_start: &'static str,
    /// Lists each alias with the folder below the app's root.
    aliases: &'static [(&'static str, &'static str)],
}

/// Lists Nuxt's own aliases. The root comes after `app/`, because Nuxt 4 looks there first.
const NUXT_ALIASES: &[(&str, &str)] = &[
    ("~~", ""),
    ("@@", ""),
    ("#shared", "shared"),
    ("#server", "server"),
    ("~", "app"),
    ("@", "app"),
    ("~", ""),
    ("@", ""),
];

/// Lists Quasar's own aliases.
const QUASAR_ALIASES: &[(&str, &str)] = &[
    ("src", "src"),
    ("app", ""),
    ("components", "src/components"),
    ("layouts", "src/layouts"),
    ("pages", "src/pages"),
    ("assets", "src/assets"),
    ("boot", "src/boot"),
    ("stores", "src/stores"),
];

/// Holds the aliases of every folder with a settings file.
#[derive(Default)]
pub struct BundlerAliases {
    /// Lists the aliases that count below each package's folder, the longest name first.
    aliases_by_folder: HashMap<String, Vec<BundlerAlias>>,
    /// Lists the folders in which Nuxt looks for components.
    pub nuxt_source_folders: BTreeSet<String>,
}

/// Holds one alias.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BundlerAlias {
    /// Holds the name in front of the path, such as `@` or `$lib`.
    pub name: String,
    /// Holds the repository path that the name stands for.
    pub target_path: String,
    /// Says whether only the name itself counts, as in `vue$`.
    pub is_exact: bool,
}

/// Says whether a file holds a bundler's settings.
pub fn is_bundler_settings(file_name: &str) -> bool {
    SETTINGS_FILE_STARTS.iter().any(|start| file_name.starts_with(start))
        && SETTINGS_FILE_ENDINGS.iter().any(|ending| file_name.ends_with(ending))
}

impl BundlerAliases {
    /// Reads the settings files of a selection.
    pub fn read(manifest_texts: &[(String, String)], workspaces: &Workspaces) -> Self {
        // the aliases count below the nearest folder with a manifest. a settings file can stand in `build/`
        let package_folders: std::collections::HashSet<_> = manifest_texts
            .iter()
            .filter(|(path, _)| to_file_name(path) == "package.json")
            .map(|(path, _)| to_folder(path))
            .collect();

        let mut bundler_aliases = Self::default();
        for (settings_path, settings_text) in manifest_texts {
            if !is_bundler_settings(to_file_name(settings_path)) {
                continue;
            }

            let settings_folder = to_folder(settings_path);
            let package_folder = to_folder_chain(settings_folder)
                .find(|folder| package_folders.contains(folder))
                .unwrap_or(settings_folder);
            let aliases = list_aliases(settings_path, settings_text, package_folder);

            bundler_aliases
                .aliases_by_folder
                .entry(package_folder.to_owned())
                .or_default()
                .extend(aliases);
        }

        // the aliases of a framework come after the ones that a file declares
        for framework_aliases in FRAMEWORK_ALIASES {
            let settings_folders = manifest_texts
                .iter()
                .filter(|(path, _)| to_file_name(path).starts_with(framework_aliases.settings_file_start))
                .map(|(path, _)| to_folder(path));

            // an app of the framework can have no settings file
            let package_folders = framework_aliases
                .package_names
                .iter()
                .flat_map(|package_name| workspaces.list_dependent_folders(package_name));
            let app_folders: BTreeSet<&str> = settings_folders.chain(package_folders).collect();

            for app_folder in app_folders {
                let aliases = framework_aliases.aliases.iter().filter_map(|(name, folder)| {
                    Some(BundlerAlias {
                        name: (*name).to_owned(),
                        target_path: join_path(app_folder, folder)?,
                        is_exact: false,
                    })
                });

                bundler_aliases
                    .aliases_by_folder
                    .entry(app_folder.to_owned())
                    .or_default()
                    .extend(aliases);
            }
        }

        // the longest name wins. the sort keeps the order of the files
        for aliases in bundler_aliases.aliases_by_folder.values_mut() {
            aliases.sort_by_key(|alias| std::cmp::Reverse(alias.name.len()));

            // Nuxt alone brings `#shared` along. its `~` names every folder with the app's code
            if aliases.iter().any(|alias| alias.name == "#shared") {
                let source_aliases = aliases.iter().filter(|alias| alias.name == "~");
                bundler_aliases
                    .nuxt_source_folders
                    .extend(source_aliases.map(|alias| alias.target_path.clone()));
            }
        }

        bundler_aliases
    }

    /// Finds the selected file that an import stands for. The nearest package with such an alias decides.
    pub fn resolve(&self, importer_folder: &str, specifier: &str, selected_paths: &SelectedPaths) -> Option<String> {
        to_folder_chain(importer_folder)
            .filter_map(|folder| self.aliases_by_folder.get(folder))
            .flatten()
            .filter_map(|alias| alias.to_path(specifier))
            .find_map(|base_path| selected_paths.find_module(&base_path))
    }
}

impl BundlerAlias {
    /// Returns the path that an import stands for under this alias.
    fn to_path(&self, specifier: &str) -> Option<String> {
        let rest = specifier.strip_prefix(self.name.as_str())?;
        if rest.is_empty() {
            return Some(self.target_path.clone());
        }

        let is_below = rest.starts_with('/') || self.name.ends_with('/');
        (is_below && !self.is_exact)
            .then(|| join_path(&self.target_path, rest))
            .flatten()
    }
}

#[cfg(test)]
mod tests;
