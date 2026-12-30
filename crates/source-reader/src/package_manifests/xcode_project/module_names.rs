//! Finds the names that an `import` can use for a target. Its build settings hold them, or the settings that the
//! project gives all targets. One setting can name another one.

use std::collections::HashMap;

use crate::package_manifests::property_list::PropertyDictionary;
use crate::package_manifests::read_budget::ReadBudget;
use crate::package_manifests::xcode_project::project_objects::ProjectObjects;

/// Limits how many settings name one another.
const SETTING_DEPTH: usize = 4;

/// Limits the bytes of a name. No real one is longer.
pub const NAME_LIMIT: usize = 256;

/// Limits the configurations of a target. An app has two, or a few for each of its stages.
pub const CONFIGURATION_LIMIT: usize = 32;

/// Finds the text of a build setting. Both forms of a project file hold settings.
pub trait BuildSettings {
    /// Returns the text of a setting.
    fn find_text(&self, setting_name: &str) -> Option<&str>;
}

impl BuildSettings for PropertyDictionary<'_> {
    fn find_text(&self, setting_name: &str) -> Option<&str> {
        self.text(setting_name)
    }
}

/// Holds the settings that a project gives all its targets, by the name of the configuration.
pub type ProjectSettings<'objects, 'text> = HashMap<&'objects str, &'objects PropertyDictionary<'text>>;

/// Finds the settings that the project gives all its targets.
pub fn find_project_settings<'objects, 'text>(
    project_objects: &'objects ProjectObjects<'text>,
) -> ProjectSettings<'objects, 'text> {
    let configurations = project_objects
        .project()
        .into_iter()
        .flat_map(|project| list_configurations(project_objects, project));

    // name them by the configuration that they count for
    configurations
        .filter_map(|configuration| Some((configuration.text("name")?, configuration.dictionary("buildSettings")?)))
        .collect()
}

/// Lists the names of a target's module, one for each different one that its configurations give. The target's own
/// name stands for a setting that another file holds.
pub fn list_module_names(
    project_objects: &ProjectObjects<'_>,
    project_settings: &ProjectSettings<'_, '_>,
    target: &PropertyDictionary<'_>,
    target_name: &str,
    row_budget: &mut ReadBudget,
) -> Vec<String> {
    let mut module_names: Vec<String> = Vec::new();
    for configuration in list_configurations(project_objects, target) {
        let configuration_name = configuration.text("name").unwrap_or_default();
        let module_name = find_module_name(
            configuration.dictionary("buildSettings"),
            project_settings.get(configuration_name).copied(),
            target_name,
            row_budget,
        );

        // name it once for each different name
        if !module_names.contains(&module_name) {
            module_names.push(module_name);
        }
    }

    // a target without settings of its own
    if module_names.is_empty() {
        module_names.push(to_module_name(target_name));
    }
    module_names
}

/// Lists the configurations of a target or of the project.
fn list_configurations<'objects, 'text>(
    project_objects: &'objects ProjectObjects<'text>,
    configured_object: &'objects PropertyDictionary<'text>,
) -> impl Iterator<Item = &'objects PropertyDictionary<'text>> {
    let configuration_list = configured_object
        .text("buildConfigurationList")
        .and_then(|list_id| project_objects.object(list_id));

    // Bound repeated visits to a list shared by several targets.
    configuration_list
        .into_iter()
        .flat_map(|configuration_list| configuration_list.texts("buildConfigurations"))
        .take(CONFIGURATION_LIMIT)
        .filter_map(|configuration_id| project_objects.object(configuration_id))
}

/// Returns the name that an `import` uses for a target with the settings of one configuration.
pub fn find_module_name<Settings: BuildSettings>(
    target_settings: Option<&Settings>,
    project_settings: Option<&Settings>,
    target_name: &str,
    row_budget: &mut ReadBudget,
) -> String {
    let mut setting_reader = SettingReader {
        target_settings,
        project_settings,
        target_name,
        row_budget,
    };

    // take the module's name, or the name of what the target makes
    let module_name = setting_reader.find_setting("PRODUCT_MODULE_NAME", 0);
    let module_name = module_name.or_else(|| setting_reader.find_setting("PRODUCT_NAME", 0));
    to_module_name(module_name.as_deref().unwrap_or(target_name))
}

/// Reads the settings of one configuration.
struct SettingReader<'setting, Settings> {
    /// Holds the target's settings.
    target_settings: Option<&'setting Settings>,
    /// Holds the settings that the project gives all its targets.
    project_settings: Option<&'setting Settings>,
    /// Holds the target's name.
    target_name: &'setting str,
    /// Counts what can still be read. Settings that name each other many times take a step for each.
    row_budget: &'setting mut ReadBudget,
}

impl<Settings: BuildSettings> SettingReader<'_, Settings> {
    /// Returns the value of a setting. Returns nothing if the project file doesn't hold all of it.
    fn find_setting(&mut self, setting_name: &str, depth: usize) -> Option<String> {
        if setting_name == "TARGET_NAME" {
            return Some(self.target_name.to_owned());
        }
        if depth > SETTING_DEPTH || !self.row_budget.spend_steps(1) {
            return None;
        }

        // the target's own setting hides the project's one, unless it takes that in as `$(inherited)`
        let project_text = self
            .project_settings
            .and_then(|settings| settings.find_text(setting_name));

        // a target's own text wins, unless it only repeats the project's
        let aliased_text = self
            .target_settings
            .and_then(|settings| settings.find_text(setting_name));
        let setting_text = aliased_text.filter(|aliased_text| *aliased_text != "$(inherited)");
        self.fill_setting(setting_text.or(project_text)?, depth)
    }

    /// Puts the values of other settings into a value such as `$(TARGET_NAME) Debug`.
    fn fill_setting(&mut self, setting_text: &str, depth: usize) -> Option<String> {
        if setting_text.len() > NAME_LIMIT {
            return None;
        }
        let mut filled_text = String::new();
        let mut open_text = setting_text;
        while let Some(sign_offset) = open_text.find('$') {
            filled_text.push_str(&open_text[..sign_offset]);

            // read `$(NAME)`, `${NAME}` and `$(NAME:operator)`
            let reference_text = &open_text[sign_offset + 1..];
            let closing_sign = match reference_text.chars().next()? {
                '(' => ')',
                '{' => '}',
                _ => return None,
            };

            // put the setting in its place
            let reference_end = reference_text.find(closing_sign)?;
            let setting_name = reference_text[1..reference_end].split(':').next()?;
            filled_text.push_str(&self.find_setting(setting_name, depth + 1)?);
            if filled_text.len() > NAME_LIMIT {
                return None;
            }
            open_text = &reference_text[reference_end + 1..];
        }

        // add what stands behind the last one
        filled_text.push_str(open_text);
        (!filled_text.is_empty() && filled_text.len() <= NAME_LIMIT).then_some(filled_text)
    }
}

/// Writes a name as Xcode names a module: each character that Swift allows in no name becomes `_`.
fn to_module_name(product_name: &str) -> String {
    let module_name: String = product_name
        .chars()
        .map(|character| match character {
            _ if character.is_alphanumeric() => character,
            _ => '_',
        })
        .collect();

    // a name can't start with a digit
    match module_name.strip_prefix(|character: char| character.is_ascii_digit()) {
        Some(other_characters) => format!("_{other_characters}"),
        None => module_name,
    }
}
