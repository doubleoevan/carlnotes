//! Reads the autoload rules and the requirements of one `composer.json` as data.

use serde_json::Value;

use crate::package_manifests::composer_json::REQUIREMENT_GROUPS;

/// Limits the folders in the autoload rules of one kind in a file, and the packages that the file requires.
const MAXIMUM_FILE_ENTRIES: usize = 1024;

/// Limits the autoload folders of every file together. Each of them holds the path of its project.
const MAXIMUM_FOLDERS: usize = 65_536;

/// Limits the required packages of every file together.
const MAXIMUM_REQUIREMENTS: usize = 65_536;

/// Names the sections with autoload rules. A test's classes load by the second one.
const AUTOLOAD_SECTIONS: [&str; 2] = ["autoload", "autoload-dev"];

/// Starts the folder of each package that Composer installs. A rule for one says nothing about the project's classes.
const PACKAGES_FOLDER: &str = "vendor/";

/// Holds the prefix of an autoload rule with its folders in the file's order.
pub type AutoloadRule = (String, Vec<String>);

/// Holds what one `composer.json` says about its project.
#[derive(Debug, Default)]
pub struct ComposerFile {
    /// Holds the package's name in lower case.
    pub package_name: Option<String>,
    /// Lists the names of the required packages in lower case.
    pub required_names: Vec<String>,
    /// Lists the PSR-4 rules. A prefix has no separator at its end.
    pub psr4_rules: Vec<AutoloadRule>,
    /// Lists the PSR-0 rules.
    pub psr0_rules: Vec<AutoloadRule>,
}

/// Counts what the files of a repository can still add. A file past a limit keeps its name, and no batch of a split read
/// needs less memory for the files, because each one reads them all.
#[derive(Debug)]
pub struct RemainingEntries {
    /// Counts the autoload folders.
    folders: usize,
    /// Counts the required packages.
    requirements: usize,
}

impl Default for RemainingEntries {
    /// Starts with the limits of all files together.
    fn default() -> Self {
        Self {
            folders: MAXIMUM_FOLDERS,
            requirements: MAXIMUM_REQUIREMENTS,
        }
    }
}

impl ComposerFile {
    /// Reads a file, up to its own limits and the ones of all files together. A file that is no JSON object says
    /// nothing.
    pub fn parse(composer_text: &str, remaining_entries: &mut RemainingEntries) -> Self {
        let composer_json: Value =
            serde_json::from_str(composer_text.trim_start_matches('\u{feff}')).unwrap_or_default();

        // read the rules of both sections. a separator at the end of a PSR-4 prefix has no meaning of its own
        let mut psr4_rules = Vec::new();
        let mut psr0_rules = Vec::new();
        for autoload_section in AUTOLOAD_SECTIONS.map(|section_name| &composer_json[section_name]) {
            let to_psr4_prefix = |class_prefix: &str| class_prefix.trim_matches('\\').to_owned();
            let to_psr0_prefix = |class_prefix: &str| class_prefix.trim_start_matches('\\').to_owned();
            let remaining_folders = &mut remaining_entries.folders;
            add_autoload_rules(
                &autoload_section["psr-4"],
                &mut psr4_rules,
                remaining_folders,
                to_psr4_prefix,
            );
            add_autoload_rules(
                &autoload_section["psr-0"],
                &mut psr0_rules,
                remaining_folders,
                to_psr0_prefix,
            );
        }

        // read the names. Composer compares names in lower case
        let requirement_names = REQUIREMENT_GROUPS
            .iter()
            .filter_map(|section_name| composer_json[section_name].as_object())
            .flat_map(|requirement_rows| requirement_rows.keys());
        let required_names: Vec<String> = requirement_names
            .take(MAXIMUM_FILE_ENTRIES.min(remaining_entries.requirements))
            .map(|package_name| package_name.to_ascii_lowercase())
            .collect();

        // leave the rest of the limit to the next files
        remaining_entries.requirements -= required_names.len();
        Self {
            package_name: composer_json["name"].as_str().map(str::to_ascii_lowercase),
            required_names,
            psr4_rules,
            psr0_rules,
        }
    }
}

/// Adds each prefix of a rule table with its folders, up to the limits. A prefix names one folder or a list of them.
fn add_autoload_rules(
    rule_table: &Value,
    autoload_rules: &mut Vec<AutoloadRule>,
    remaining_folders: &mut usize,
    to_prefix: fn(&str) -> String,
) {
    let known_folders = autoload_rules.iter().map(|(_, rule_folders)| rule_folders.len());
    let mut remaining_file_folders = MAXIMUM_FILE_ENTRIES - known_folders.sum::<usize>();
    for (written_prefix, folder_value) in rule_table.as_object().into_iter().flatten() {
        let folder_values = folder_value
            .as_array()
            .map_or(std::slice::from_ref(folder_value), Vec::as_slice);

        // keep the folders outside Composer's own `vendor/`, up to the limit
        let rule_folders = folder_values.iter().filter_map(Value::as_str);
        let folder_texts = rule_folders
            .filter(|rule_folder| !rule_folder.starts_with(PACKAGES_FOLDER))
            .take(remaining_file_folders.min(*remaining_folders));
        let rule_folders: Vec<String> = folder_texts.map(str::to_owned).collect();
        remaining_file_folders -= rule_folders.len();
        *remaining_folders -= rule_folders.len();

        // leave out a prefix with no folder of its own, which says nothing
        if !rule_folders.is_empty() {
            autoload_rules.push((to_prefix(written_prefix), rule_folders));
        }
    }
}
