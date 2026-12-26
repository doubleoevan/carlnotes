//! Finds the Ruby projects of a repository and the gems that each one declares.
//!
//! A project is a folder with a `Gemfile`, a gemspec or a Rails application. A folder with an `app` folder of its own is
//! a part of the app around it, such as a pack.

// the versions that a requirement allows
mod gem_versions;

#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use crate::import_resolver::linked_projects::{LinkedProjects, ProjectsByName};
use crate::import_resolver::ruby_projects::gem_versions::{GemVersion, to_latest_version};
use crate::language::{LanguageSupport, SyntaxLanguage, to_file_language};
use crate::read_result::gem_manifest::{GemManifest, GemSource};
use crate::repository_path::{find_outer_folder, strip_folder, to_file_name, to_folder, to_folder_chain};
use crate::ruby_syntax::gem_manifests::{is_gem_manifest, read_gem_manifest};

/// Ends the path of the file that sets up a Rails application.
const APPLICATION_FILE: &str = "config/application.rb";

/// Holds the setup files of a Rails application, which can add autoload folders.
const INITIALIZER_FOLDER: &str = "config/initializers";

/// Lists the words in the name of a setup file that adds autoload folders.
const AUTOLOAD_WORDS: [&str; 2] = ["zeitwerk", "autoload"];

/// Names the folder whose folders Rails loads classes from.
pub const APP_FOLDER: &str = "app";

/// Names Ruby itself among the gems of a project.
const RUBY_NAME: &str = "ruby";

/// Names the gem that brings every part of Rails.
const RAILS_NAME: &str = "rails";

/// Lists the parts of Rails whose version decides a check.
const RAILS_PARTS: [&str; 2] = ["actionpack", "activerecord"];

/// Limits the bytes of the manifests that are read. A manifest past the limit only marks its folder as a project.
const MAXIMUM_MANIFEST_BYTES: usize = 32 * 1024 * 1024;

/// Limits the bytes that the gems of all manifests take. A manifest past the limit only marks its folder as a project.
const MAXIMUM_GEM_BYTES: usize = 32 * 1024 * 1024;

/// Holds what the manifests of one folder declare.
#[derive(Debug, Default)]
struct ProjectFiles {
    /// Lists the `Gemfile`, the `gems.rb` and the gemspecs.
    gem_manifests: Vec<GemManifest>,
    /// Says whether the folder holds a Rails application.
    is_application: bool,
    /// Says whether the folder has no manifest and no application, and so is a part of the app around it.
    is_app_part: bool,
}

/// Holds the selected Ruby projects.
#[derive(Debug, Default)]
pub struct RubyProjects {
    /// Holds the root folder of each project and the projects that it requires.
    pub linked_projects: LinkedProjects,
    /// Finds the latest version of a gem that each project allows. A gem with no limit has none.
    gem_versions: Vec<HashMap<String, Option<GemVersion>>>,
    /// Holds the names of the modules that the gems of each project can have, as `to_letters` writes them.
    gem_modules: Vec<HashSet<String>>,
    /// Holds the paths of the files that a `Gemfile` reads with `eval_gemfile`.
    evaluated_paths: HashSet<String>,
    /// Holds the paths of the manifests past a limit.
    unread_paths: HashSet<String>,
}

impl RubyProjects {
    /// Finds the projects by the manifests and the selected paths.
    pub fn read(selected_paths: &[String], manifest_texts: &[(String, String)]) -> Self {
        let mut project_files: BTreeMap<&str, ProjectFiles> = BTreeMap::new();
        let (mut evaluated_paths, mut unread_paths) = (HashSet::new(), HashSet::new());
        let (mut remaining_bytes, mut remaining_gem_bytes) = (MAXIMUM_MANIFEST_BYTES, MAXIMUM_GEM_BYTES);
        for (manifest_path, manifest_text) in manifest_texts {
            if let Some(project_folder) = strip_application_file(manifest_path) {
                project_files.entry(project_folder).or_default().is_application = true;
            }

            // read what a file declares until the files or their gems reach a limit together
            if is_gem_manifest(manifest_path) {
                let folder_files = project_files.entry(to_folder(manifest_path)).or_default();
                if manifest_text.len() <= remaining_bytes && remaining_gem_bytes > 0 {
                    let gem_manifest = read_gem_manifest(manifest_path, manifest_text);
                    remaining_gem_bytes = remaining_gem_bytes.saturating_sub(count_gem_bytes(&gem_manifest));

                    // keep its gems and the files that it evaluates
                    evaluated_paths.extend(gem_manifest.evaluated_paths.iter().cloned());
                    folder_files.gem_manifests.push(gem_manifest);
                } else {
                    unread_paths.insert(manifest_path.clone());
                }

                // count the file toward the limit, read or not
                remaining_bytes = remaining_bytes.saturating_sub(manifest_text.len());
            }
        }

        // add the parts of an app that have no manifest
        for app_part in list_app_parts(selected_paths, &project_files) {
            project_files.entry(app_part).or_default().is_app_part = true;
        }
        Self {
            evaluated_paths,
            unread_paths,
            ..Self::link_projects(&project_files)
        }
    }

    /// Says whether a file declares gems: a manifest or a file that a `Gemfile` reads with `eval_gemfile`.
    pub fn is_gem_list(&self, file_path: &str) -> bool {
        is_gem_manifest(file_path) || self.evaluated_paths.contains(file_path)
    }

    /// Says whether a manifest is past a limit, so that no gem of it is known.
    pub fn is_unread_manifest(&self, manifest_path: &str) -> bool {
        self.unread_paths.contains(manifest_path)
    }

    /// Joins the projects by the gems that they declare.
    fn link_projects(project_files: &BTreeMap<&str, ProjectFiles>) -> Self {
        let project_ids: HashMap<&str, u32> = project_files.keys().copied().zip(0..).collect();

        // list the gem that each project is itself
        let numbered_projects = project_files.iter().zip(0..);
        let named_gems = numbered_projects.flat_map(|((project_folder, folder_files), project_id)| {
            let gem_manifests = folder_files.gem_manifests.iter();
            gem_manifests
                .filter_map(move |gem_manifest| Some((gem_manifest.gem_name.as_deref()?, project_id, *project_folder)))
        });

        // find the projects of each gem name
        let projects_by_gem = ProjectsByName::new(named_gems);

        // find what each project requires and which gems it declares
        let mut ruby_projects = Self::default();
        let mut app_part_ids: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
        let mut required_project_ids = Vec::with_capacity(project_files.len());
        for ((project_folder, folder_files), project_id) in project_files.iter().zip(0..) {
            let mut required_projects =
                list_required_projects(folder_files, project_folder, &projects_by_gem, &project_ids);

            // let an app and its parts see each other
            let outer_project_id = to_folder_chain(project_folder)
                .skip(1)
                .find_map(|above_folder| project_ids.get(above_folder).copied());
            if let Some(outer_project_id) = outer_project_id.filter(|_| folder_files.is_app_part) {
                required_projects.push(outer_project_id);
                app_part_ids.entry(outer_project_id).or_default().push(project_id);
            }

            // keep what the project requires with the versions of its gems
            required_project_ids.push(required_projects);
            let gem_versions = list_gem_versions(folder_files);
            ruby_projects.gem_modules.push(list_gem_modules(gem_versions.keys()));
            ruby_projects.gem_versions.push(gem_versions);
        }

        // let an app load the classes of its parts
        for (outer_project_id, app_parts) in app_part_ids {
            required_project_ids[outer_project_id as usize].extend(app_parts);
        }

        // name the folder of the Rails application as the root of a project inside it
        for ((project_folder, _), required_projects) in project_files.iter().zip(required_project_ids) {
            let holds_application = |outer_folder: &&str| {
                project_files
                    .get(outer_folder)
                    .is_some_and(|folder_files| folder_files.is_application)
            };
            let root_folder = to_folder_chain(project_folder).find(holds_application);
            ruby_projects.linked_projects.add_project(
                project_folder,
                root_folder.unwrap_or(project_folder),
                required_projects,
            );
        }
        ruby_projects
    }

    /// Says whether a project declares a gem, itself or through the projects that it requires.
    pub fn declares_gem(&self, project_id: u32, gem_name: &str) -> bool {
        self.find_gem_version(project_id, gem_name).is_some()
    }

    /// Lists the projects that declare a gem or that require a project with it.
    pub fn list_projects_with(&self, gem_name: &str) -> Vec<u32> {
        let project_ids = (0..).take(self.gem_versions.len());
        project_ids
            .filter(|project_id| self.declares_gem(*project_id, gem_name))
            .collect()
    }

    /// Says whether every version of a gem that a project allows is below a version. Ruby itself counts as a gem. A
    /// version that no file names counts as the latest one.
    pub fn is_gem_below(&self, project_id: u32, gem_name: &str, version_numbers: &[u32]) -> bool {
        // ask Rails for a part of it that no file names, because both have the same version
        let gem_version = self.find_gem_version(project_id, gem_name).or_else(|| {
            let is_rails_part = RAILS_PARTS.contains(&gem_name);
            self.find_gem_version(project_id, RAILS_NAME).filter(|_| is_rails_part)
        });
        gem_version
            .and_then(Option::as_ref)
            .is_some_and(|gem_version| gem_version.is_below(version_numbers))
    }

    /// Says whether the name of a gem that a project declares starts with the words of a constant, as
    /// `aws-sdk-s3` does with those of `Aws`.
    pub fn has_gem_named_like(&self, project_id: u32, constant_part: &str) -> bool {
        let constant_letters = to_letters(constant_part);
        let seen_projects = self.linked_projects.list_seen_projects(project_id).iter();

        // compare the gems of the project and of the projects that it requires
        let mut checked_gems = std::iter::once(&project_id)
            .chain(seen_projects)
            .filter_map(|checked_project| self.gem_versions.get(*checked_project as usize))
            .flat_map(HashMap::keys);
        checked_gems.any(|gem_name| to_letters(gem_name).starts_with(&constant_letters))
    }

    /// Says whether a module belongs to a gem of a project by its name, as `Devise` belongs to `devise` and `RSpec` to
    /// `rspec-core`.
    pub fn has_gem_module(&self, project_id: u32, module_name: &str) -> bool {
        let gem_modules = self.gem_modules.get(project_id as usize);
        gem_modules.is_some_and(|gem_modules| gem_modules.contains(&to_letters(module_name)))
    }

    /// Finds the latest version of a gem that a project allows. The project's own files decide first.
    fn find_gem_version(&self, project_id: u32, gem_name: &str) -> Option<&Option<GemVersion>> {
        let seen_projects = self.linked_projects.list_seen_projects(project_id).iter();
        let mut checked_projects = std::iter::once(&project_id).chain(seen_projects);
        checked_projects.find_map(|checked_project| self.gem_versions.get(*checked_project as usize)?.get(gem_name))
    }
}

/// Counts the bytes that the gems of a manifest take with their texts.
fn count_gem_bytes(gem_manifest: &GemManifest) -> usize {
    // list the texts of each gem
    let gem_requirements = &gem_manifest.requires;
    let gem_texts = gem_requirements.iter().flat_map(|gem_requirement| {
        let version_texts = gem_requirement.version_requirements.iter();
        let manifest_row_texts = version_texts.chain(&gem_requirement.groups);
        manifest_row_texts
            .chain(&gem_requirement.folder)
            .chain([&gem_requirement.gem_name])
    });

    // add the texts to the rows themselves
    let text_bytes: usize = gem_texts.map(|gem_text| size_of::<String>() + gem_text.len()).sum();
    size_of_val(&gem_requirements[..]) + text_bytes
}

/// Lists the names of the modules that gems can have. `rspec-core` can have `RSpecCore` or `RSpec`.
fn list_gem_modules<'names>(gem_names: impl Iterator<Item = &'names String>) -> HashSet<String> {
    let to_module_names = |gem_name: &'names String| [Some(gem_name.as_str()), gem_name.split('-').next()];
    gem_names.flat_map(to_module_names).flatten().map(to_letters).collect()
}

/// Writes the name of a gem or of a module in lower case with no `-` and no `_`, so that `aws-sdk` matches `AwsSdk`.
fn to_letters(gem_name: &str) -> String {
    gem_name.replace(['-', '_'], "").to_ascii_lowercase()
}

/// Says whether a file tells which Ruby projects a repository has or where they load their classes from.
pub fn is_ruby_project_file(file_path: &str) -> bool {
    let file_name = to_file_name(file_path);
    let is_initializer = to_folder(file_path)
        .strip_suffix(INITIALIZER_FOLDER)
        .is_some_and(|project_path| project_path.is_empty() || project_path.ends_with('/'));

    // accept a manifest, an application file and an initializer that sets up autoloading
    is_gem_manifest(file_path)
        || strip_application_file(file_path).is_some()
        || is_initializer
            && AUTOLOAD_WORDS
                .iter()
                .any(|autoload_word| file_name.contains(autoload_word))
}

/// Returns the folder of a Rails application by the path of the file that sets it up.
fn strip_application_file(file_path: &str) -> Option<&str> {
    let project_path = file_path.strip_suffix(APPLICATION_FILE)?;
    match project_path.strip_suffix('/') {
        None if !project_path.is_empty() => None,
        project_folder => Some(project_folder.unwrap_or_default()),
    }
}

/// Lists the folders with an `app` folder of Ruby files that are no project yet.
fn list_app_parts<'selected_paths>(
    selected_paths: &'selected_paths [String],
    project_files: &BTreeMap<&str, ProjectFiles>,
) -> BTreeSet<&'selected_paths str> {
    let mut app_parts = BTreeSet::new();
    let ruby_paths = selected_paths.iter().filter(|file_path| {
        matches!(
            to_file_language(file_path).support,
            LanguageSupport::Syntax(SyntaxLanguage::Ruby)
        )
    });
    let app_start = format!("{APP_FOLDER}/");
    for ruby_path in ruby_paths {
        // take the first `app` folder below the file's project. a project can be in a folder with this name
        let project_folder =
            to_folder_chain(to_folder(ruby_path)).find(|outer_folder| project_files.contains_key(outer_folder));
        let project_path = strip_folder(ruby_path, project_folder.unwrap_or_default()).unwrap_or(ruby_path);
        let app_part = find_outer_folder(project_path, &app_start).map(|outer_folder| {
            let app_part_length = ruby_path.len() - project_path.len() + outer_folder.len();
            ruby_path[..app_part_length].trim_end_matches('/')
        });

        // leave out the folder of the project itself
        app_parts.extend(app_part.filter(|app_part| Some(*app_part) != project_folder));
    }
    app_parts
}

/// Lists the selected projects that the gems of a project's files name.
fn list_required_projects(
    folder_files: &ProjectFiles,
    project_folder: &str,
    projects_by_gem: &ProjectsByName<'_>,
    project_ids: &HashMap<&str, u32>,
) -> Vec<u32> {
    let mut required_projects = Vec::new();
    for gem_manifest in &folder_files.gem_manifests {
        for gem_requirement in &gem_manifest.requires {
            // take the folder that the requirement names
            let gem_folder = gem_requirement
                .folder
                .as_deref()
                .filter(|_| gem_requirement.source == GemSource::Folder);

            // look for the gem by its name in its folder and below it, and then by the folder alone. without a folder,
            // take the nearest project of the name
            let required_project = match gem_folder {
                Some(gem_folder) => projects_by_gem
                    .find_project_inside(&gem_requirement.gem_name, gem_folder)
                    .or_else(|| project_ids.get(gem_folder).copied()),
                None => projects_by_gem.find_nearest_project(&gem_requirement.gem_name, project_folder),
            };
            required_projects.extend(required_project);
        }

        // add the gem whose gemspec the file loads
        let gemspec_folders = gem_manifest.gemspec_folders.iter();
        required_projects
            .extend(gemspec_folders.filter_map(|gemspec_folder| project_ids.get(gemspec_folder.as_str()).copied()));
    }
    required_projects
}

/// Lists the gems of a project with the latest version that every file of the project allows.
fn list_gem_versions(folder_files: &ProjectFiles) -> HashMap<String, Option<GemVersion>> {
    let mut gem_versions: HashMap<String, Option<GemVersion>> = HashMap::new();

    // keep the lower limit of a gem that several files name
    let mut add_version = |gem_name: &str, latest_version: Option<GemVersion>| {
        let known_version = gem_versions.entry(gem_name.to_owned()).or_default();
        let allowed_versions = known_version.take().into_iter().chain(latest_version);
        *known_version = allowed_versions.min_by(GemVersion::compare_limits);
    };

    // add the limit of each requirement
    for gem_manifest in &folder_files.gem_manifests {
        for gem_requirement in &gem_manifest.requires {
            add_version(
                &gem_requirement.gem_name,
                to_latest_version(&gem_requirement.version_requirements),
            );
        }

        // count Ruby itself as a gem
        if let Some(latest_version) = to_latest_version(&gem_manifest.ruby_requirements) {
            add_version(RUBY_NAME, Some(latest_version));
        }
    }
    gem_versions
}
