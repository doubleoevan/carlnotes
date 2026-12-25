//! Scope implicit names to their owning package, including explicit Nuxt layers.
use super::nested_walk::NestedWalk;
use crate::import_resolver::workspaces::Workspaces;
use crate::language::SyntaxLanguage;
use crate::repository_path::{join_path, strip_folder, to_file_name, to_folder, to_folder_chain};
use crate::syntax_tree::{parse_file, to_string_value, to_text, to_tree};
use std::collections::{BTreeSet, HashMap, HashSet};

/// Selected component projects by folder.
#[derive(Default)]
pub struct FrameworkProjects {
    /// Keep packages with no framework as boundaries too.
    by_root: HashMap<String, FrameworkProject>,
}

/// Settings that change a project's conventions.
#[derive(Default)]
pub struct FrameworkProject {
    /// Whether Nuxt owns implicit bindings.
    pub is_nuxt: bool,
    /// Limits server conventions to packages that declare Nuxt.
    pub has_nuxt_dependency: bool,
    /// Match generated type declarations to selected imports.
    pub declared_names: super::declared_names::DeclaredNames,
    /// Whether Kit owns route files.
    pub is_sveltekit: bool,
    /// Whether the package registers a store folder.
    has_stores: bool,
    /// Extra folders from literal settings.
    import_dirs: HashSet<String>,
    /// Layers in declared priority order.
    pub layers: std::sync::Arc<Vec<String>>,
    /// Whether Nuxt's default discovery is off.
    is_auto_import_disabled: bool,
}

impl FrameworkProjects {
    /// Read only selected metadata. Never evaluate configuration or plugins.
    pub fn read(
        paths: &[String],
        manifests: &[(String, String)],
        workspaces: &Workspaces,
        sources: &mut BTreeSet<String>,
    ) -> Self {
        let mut projects = Self::default();
        if !paths
            .iter()
            .any(|path| path.ends_with(".vue") || path.ends_with(".svelte"))
        {
            // Avoid allocating project indexes for other languages.
            return projects;
        }
        projects.by_root.insert(String::new(), FrameworkProject::default());
        for (path, _) in manifests {
            if to_file_name(path) != "package.json" {
                continue;
            }
            // Keep every package boundary in the selection.
            let folder = to_folder(path);
            projects.by_root.insert(
                folder.to_owned(),
                FrameworkProject {
                    is_nuxt: workspaces.declares_here(folder, "nuxt"),
                    has_nuxt_dependency: workspaces.declares_here(folder, "nuxt"),
                    is_sveltekit: workspaces.declares_here(folder, "@sveltejs/kit"),
                    has_stores: workspaces.declares_here(folder, "@pinia/nuxt"),
                    ..FrameworkProject::default()
                },
            );
        }

        // Settings may live in a separate layer.
        for (path, code) in manifests {
            if !to_file_name(path).starts_with("nuxt.config.") {
                continue;
            }
            let root = to_folder(path);
            let project = projects.by_root.entry(root.to_owned()).or_default();
            // Honor a selected config without assuming a server dependency.
            project.is_nuxt = true;
            project.read_settings(root, code);
        }

        // Each immediate folder under layers is a project of its own.
        let mut implicit_layers = BTreeSet::new();
        for path in paths {
            if let Some((root, project)) = projects.find(path)
                && project.is_nuxt
                && let Some(rest) = strip_folder(path, root).and_then(|name| name.strip_prefix("layers/"))
                && let Some((name, _)) = rest.split_once('/')
                && let Some(layer) = join_path(root, &format!("layers/{name}"))
            {
                // Keep layers in a stable order.
                implicit_layers.insert((root.to_owned(), layer));
            }
        }
        for (root, layer) in implicit_layers {
            std::sync::Arc::make_mut(&mut projects.by_root.entry(root).or_default().layers).push(layer);
        }

        // Index both layouts without borrowing another workspace's declarations.
        let layers: Vec<_> = projects
            .by_root
            .values()
            .flat_map(|project| project.layers.iter().cloned())
            .collect();
        for layer in layers {
            // Enable component conventions in each layer.
            projects.by_root.entry(layer.clone()).or_default().is_nuxt = true;
            sources.insert(layer.clone());
            if let Some(app_folder) = join_path(&layer, "app") {
                sources.insert(app_folder);
            }
        }
        // Attach declarations to the nearest project after all layers are known.
        for (path, code) in manifests {
            if matches!(to_file_name(path), "components.d.ts" | "auto-imports.d.ts")
                && let Some(root) = to_folder_chain(to_folder(path)).find(|root| projects.by_root.contains_key(*root))
                && let Some(project) = projects.by_root.get_mut(root)
            {
                // Resolve generated names from their declaring project.
                project.declared_names.add(path, code);
            }
        }
        projects
    }

    /// Find the nearest project.
    pub fn find(&self, path: &str) -> Option<(&str, &FrameworkProject)> {
        to_folder_chain(to_folder(path)).find_map(|folder| {
            self.by_root
                .get_key_value(folder)
                .map(|(root, project)| (root.as_str(), project))
        })
    }
}

impl FrameworkProject {
    /// Collect literal strings only from direct array entries.
    fn read_settings(&mut self, root: &str, code: &str) {
        let Ok(syntax) = parse_file(code, SyntaxLanguage::TypeScript) else {
            return;
        };
        let mut tree_walk = NestedWalk::new(to_tree(&syntax).root_node());
        while let Some(pair) = tree_walk.next_node() {
            // Read only literal object properties.
            if pair.kind() != "pair" {
                continue;
            }
            // Skip spreads and other computed values.
            let (Some(key), Some(value)) = (pair.child_by_field_name("key"), pair.child_by_field_name("value")) else {
                continue;
            };
            let setting = to_text(key, code);
            // Identify the section that owns the setting.
            let parent_key = tree_walk
                .find_ancestor(2)
                .and_then(|parent| parent.child_by_field_name("key"))
                .map(|node| to_text(node, code));

            // Treat is_auto_import_disabled discovery as authoritative.
            if setting == "imports" && value.kind() == "false"
                || parent_key == Some("imports") && setting == "autoImport" && value.kind() == "false"
            {
                self.is_auto_import_disabled = true;
            }
            // Ignore unrelated configuration arrays.
            if !(setting == "extends" || setting == "dirs" && parent_key == Some("imports")) || value.kind() != "array"
            {
                continue;
            }
            for member in value.named_children(&mut value.walk()).take(64) {
                // Take only static string entries.
                let Some(text) = to_string_value(member, code) else {
                    continue;
                };
                if setting == "extends"
                    && text.starts_with('.')
                    && let Some(layer) = join_path(root, text)
                {
                    // Keep each local layer in resolution order.
                    std::sync::Arc::make_mut(&mut self.layers).push(layer);
                } else if setting == "dirs" {
                    self.import_dirs
                        .insert(text.trim_start_matches("./").trim_end_matches('/').to_owned());
                }
            }
        }
    }

    /// Separate server, shared and application exports.
    pub fn export_scope(&self, relative_path: &str) -> Option<&'static str> {
        if self.is_auto_import_disabled {
            return None;
        }
        let folder = to_folder(relative_path);
        let app_folder = folder.strip_prefix("app/").unwrap_or(folder);
        match folder {
            "shared/types" | "shared/utils" => Some("shared"),
            "server/utils" => Some("server"),
            _ if folder.starts_with("server/utils/") => Some("server"),
            _ if matches!(app_folder, "composables" | "utils")
                || folder == "app/types"
                || (app_folder == "stores" && self.has_stores)
                || self.import_dirs.contains(app_folder) =>
            {
                Some("app")
            }
            _ => None,
        }
    }
}
