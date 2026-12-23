//! Reads a `settings.gradle` or a `settings.gradle.kts`. A literal gives the root project's name, the projects that the
//! build includes and the folder of each project that the file moves. A statement inside a block, such as an `include`
//! inside an `if`, is read like a statement at the top of the file.

use std::collections::HashMap;

use crate::package_manifests::gradle_statements::statement_parts::{
    split_arguments, split_call, split_leading_path, to_literal,
};
use crate::package_manifests::gradle_statements::{GradleStatements, ScriptEvent};
use crate::package_manifests::gradle_tokens::GradleToken;
use crate::read_result::PackageManifest;
use crate::read_result::build_files::gradle_settings_rows::{GradleProject, GradleSettings};

/// Holds what the reader knows while it reads one settings file.
#[derive(Default)]
struct SettingsReader {
    /// Holds the rows that the reader has read.
    gradle_settings: GradleSettings,
    /// Maps the path of each project that the file moves to the project's folder.
    project_folders: HashMap<String, String>,
}

/// Reads a `settings.gradle` or a `settings.gradle.kts`.
pub fn read_gradle_settings(settings_path: &str, settings_text: &str) -> Option<PackageManifest> {
    let mut gradle_statements = GradleStatements::new(settings_path, settings_text);
    let mut settings_reader = SettingsReader::default();
    settings_reader.gradle_settings.path = settings_path.to_owned();

    // read each statement. the tokens before a block's brace are a statement too
    while let Some(script_event) = gradle_statements.next_event() {
        if let ScriptEvent::Statement(statement_tokens) | ScriptEvent::BlockStart(statement_tokens) = script_event {
            settings_reader.read_statement(statement_tokens);
        }
    }

    // set the folder of each project that the file moves. the file can move a project before or after its include.
    // a project that the file includes twice holds the folder on its first row alone, so no folder is copied
    let SettingsReader {
        mut gradle_settings,
        mut project_folders,
    } = settings_reader;
    for gradle_project in &mut gradle_settings.projects {
        gradle_project.folder = project_folders.remove(&gradle_project.path);
    }
    Some(PackageManifest::GradleSettings(Box::new(gradle_settings)))
}

impl SettingsReader {
    /// Reads the root project's name, the projects of an `include` or the folder of a project from one statement.
    fn read_statement(&mut self, statement_tokens: &[GradleToken<'_>]) {
        let (statement_path, after_path) = split_leading_path(statement_tokens);
        match (statement_path.as_str(), after_path) {
            ("rootProject.name", [equals_token, name_tokens @ ..]) if equals_token.is_symbol("=") => {
                let root_project_name = to_literal(name_tokens).map(str::to_owned);
                self.gradle_settings.root_project_name =
                    root_project_name.or(self.gradle_settings.root_project_name.take());
            }
            ("include", _) => self.gradle_settings.projects.extend(list_included_projects(after_path)),
            ("project", _) => self.project_folders.extend(to_project_folder(after_path)),
            _ => {}
        }
    }
}

/// Lists the projects that `include(":api", ":core")` or `include ':api', ':core'` names with a quoted text.
fn list_included_projects(include_tokens: &[GradleToken<'_>]) -> Vec<GradleProject> {
    let (path_tokens, _) = split_call(include_tokens);
    let call_arguments = split_arguments(path_tokens);
    call_arguments.into_iter().filter_map(to_included_project).collect()
}

/// Reads one argument of an `include` as a project. Returns nothing for an argument that is no quoted text or that
/// names no project.
fn to_included_project(argument_tokens: &[GradleToken<'_>]) -> Option<GradleProject> {
    let [path_text] = argument_tokens else {
        return None;
    };
    Some(GradleProject {
        path: to_project_path(to_literal(argument_tokens)?)?,
        folder: None,
        line: path_text.line,
    })
}

/// Returns a project's path with its leading colon. Returns nothing for a text that names no project, such as the
/// file pattern of another `include`.
fn to_project_path(written_path: &str) -> Option<String> {
    let is_path_character = |character: char| character.is_alphanumeric() || matches!(character, '_' | '-' | '.' | ':');
    let project_names = written_path.strip_prefix(':').unwrap_or(written_path);
    let is_project_path = !project_names.is_empty() && project_names.chars().all(is_path_character);
    is_project_path.then(|| format!(":{project_names}"))
}

/// Reads the tokens after the `project` of `project(":worker").projectDir = file("services/worker")` as the
/// project's path and its folder.
fn to_project_folder(project_tokens: &[GradleToken<'_>]) -> Option<(String, String)> {
    // split the project's path from the assignment after it
    let (path_tokens, after_project) = split_call(project_tokens);
    let [point_token, project_dir, equals_token, folder_tokens @ ..] = after_project else {
        return None;
    };

    // skip a statement that sets anything but the project's folder
    let is_folder_assignment =
        point_token.is_symbol(".") && project_dir.is_name("projectDir") && equals_token.is_symbol("=");
    if !is_folder_assignment {
        return None;
    }

    // read the path and the folder that the file names with a literal
    let project_path = to_project_path(to_literal(path_tokens)?)?;
    Some((project_path, to_folder(folder_tokens)?.to_owned()))
}

/// Reads the folder of `file("services/worker")`, `File(settingsDir, "services/worker")` or
/// `settingsDir.resolve("services/worker")` as written. The folder is relative to the settings file.
fn to_folder<'text>(folder_tokens: &[GradleToken<'text>]) -> Option<&'text str> {
    // drop the `new` of Groovy's `new File(...)`
    let folder_tokens = match folder_tokens {
        [new_token, folder_tokens @ ..] if new_token.is_name("new") => folder_tokens,
        _ => folder_tokens,
    };
    let (callee_path, call_tokens) = split_leading_path(folder_tokens);
    let (argument_tokens, after_call) = split_call(call_tokens);
    if !after_call.is_empty() {
        return None;
    }

    // read the folder. `settingsDir` and `rootDir` both name the folder of the settings file
    let call_arguments = split_arguments(argument_tokens);
    let folder_tokens = match (callee_path.as_str(), call_arguments.as_slice()) {
        ("file" | "settingsDir.resolve" | "rootDir.resolve", [folder_tokens]) => folder_tokens,
        ("File", [[base_token], folder_tokens])
            if base_token.is_name("settingsDir") || base_token.is_name("rootDir") =>
        {
            folder_tokens
        }
        _ => return None,
    };
    to_literal(folder_tokens)
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    /// Reads a settings file and returns its rows as the JSON that the reader writes.
    fn read_settings(settings_path: &str, settings_text: &str) -> Value {
        serde_json::to_value(read_gradle_settings(settings_path, settings_text)).unwrap()
    }

    #[test]
    fn gives_the_same_rows_for_a_groovy_file_and_a_kotlin_file() {
        // read the same declarations from both DSLs. the path alone differs
        let mut groovy_settings = read_settings(
            "settings.gradle",
            r"rootProject.name = 'acme'

include ':api', 'core'
include ':services:worker',
        ':tools'
project(':services:worker').projectDir = new File(settingsDir, 'services/worker')
project(':tools').projectDir = file('build-tools')
",
        );
        let kotlin_settings = read_settings(
            "settings.gradle.kts",
            r#"rootProject.name = "acme"

include(":api", "core")
include(":services:worker",
        ":tools")
project(":services:worker").projectDir = File(settingsDir, "services/worker")
project(":tools").projectDir = file("build-tools")
"#,
        );
        groovy_settings["path"] = json!("settings.gradle.kts");
        assert_eq!(groovy_settings, kotlin_settings);
        assert_eq!(
            kotlin_settings,
            json!({
                "manifestKind": "gradleSettings",
                "path": "settings.gradle.kts",
                "rootProjectName": "acme",
                "projects": [
                    { "path": ":api", "line": 3 },
                    { "path": ":core", "line": 3 },
                    { "path": ":services:worker", "folder": "services/worker", "line": 4 },
                    { "path": ":tools", "folder": "build-tools", "line": 5 },
                ],
            })
        );
    }

    #[test]
    fn reads_an_include_inside_a_block_and_a_folder_before_its_include() {
        let gradle_settings = read_settings(
            "settings.gradle.kts",
            "project(\":late\").projectDir = rootDir.resolve(\"modules/late\")\n\
             if (System.getenv(\"CI\") != null) {\n    include(\":ci\")\n}\ninclude(\"late\")\n\
             project(\":ci\").projectDir = File(rootDir, \"../ci\")\ninclude(\":ci\")",
        );
        assert_eq!(
            gradle_settings["projects"],
            json!([
                { "path": ":ci", "folder": "../ci", "line": 3 },
                { "path": ":late", "folder": "modules/late", "line": 5 },
                { "path": ":ci", "line": 7 },
            ])
        );
    }

    #[test]
    fn skips_what_no_literal_names() {
        let gradle_settings = read_settings(
            "settings.gradle.kts",
            "rootProject.name = providers.gradleProperty(\"name\").get()\ninclude(\":$name\")\ninclude(projectName)\n\
             include(\":a\" + suffix)\nfileTree(\"modules\") { include(\"**/build.gradle.kts\") }\n\
             includeBuild(\"build-logic\")\npluginManagement { includeBuild(\"plugins\") }\n\
             include(\":kept\", \":moved\")\n\
             project(\":kept\").projectDir = file(\"$rootDir/kept\")\n\
             project(\":moved\").projectDir = computeFolder()\n\
             project(\":kept\").buildFileName = \"kept.gradle.kts\"\nproject(name).projectDir = file(\"x\")",
        );
        assert_eq!(
            gradle_settings,
            json!({
                "manifestKind": "gradleSettings",
                "path": "settings.gradle.kts",
                "projects": [{ "path": ":kept", "line": 8 }, { "path": ":moved", "line": 8 }],
            })
        );
    }

    #[test]
    fn keeps_the_rows_before_hostile_nesting() {
        let deep_settings = format!(
            "rootProject.name = 'acme'\ninclude ':api'\n{}",
            "x {\n".repeat(1_000_000)
        );
        let gradle_settings = read_settings("settings.gradle", &deep_settings);
        assert_eq!(gradle_settings["rootProjectName"], json!("acme"));
        assert_eq!(gradle_settings["projects"], json!([{ "path": ":api", "line": 2 }]));
    }
}
