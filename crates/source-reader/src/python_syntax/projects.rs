//! Resolve selected modules without reading the host or executing project configuration.

use super::bindings::{Import, imports, literal_exports};
use crate::import_resolver::selected_paths::SelectedPaths;
use crate::language::SyntaxLanguage;
use crate::repository_path::{join_path, to_file_name, to_folder, to_folder_chain};
use crate::syntax_tree::{PARSE_TIME_LIMIT, list_syntax_children, parse_source, to_tree};
use std::collections::{HashMap, HashSet};
use toml::Value;

/// Static package prefixes and initializer aliases shared by the reader threads.
#[derive(Default)]
pub struct PythonProjects {
    /// Map each project to declared name prefixes and their directories.
    roots: HashMap<String, Vec<(String, String)>>,
    /// Keep only explicit bindings and exported names from package entries.
    exports: HashMap<String, Exports>,
}

/// An initializer's local names with their original module and member.
#[derive(Default)]
struct Exports {
    /// Keep wildcard imports bounded by a known public set.
    names: HashSet<String>,
    /// Follow renamed members without retaining the source.
    aliases: HashMap<String, (String, String)>,
}

impl PythonProjects {
    /// Read package directories and initializer facts even for a split batch.
    pub fn read(manifests: &[(String, String)]) -> Self {
        let mut projects = Self::default();
        for (path, source) in manifests {
            match to_file_name(path) {
                "pyproject.toml" => {
                    projects.roots.insert(to_folder(path).to_owned(), layout(source));
                }
                // Collect aliases even if the initializer is in a different batch.
                "__init__.py" if source.contains("import") || source.contains("__all__") => {
                    projects.exports.insert(path.clone(), initializer(source));
                }
                _ => {}
            }
        }
        projects
    }

    /// Resolves relative imports inside the package and absolute imports in the nearest project.
    pub fn resolve(&self, paths: &SelectedPaths, importer: &str, module: &str) -> Option<String> {
        // Count relative levels without crossing a project root.
        let folder = to_folder(importer);
        let absolute = module.trim_start_matches('.');
        let relative_import_level = module.len() - absolute.len();
        let suffix = absolute.replace('.', "/");
        if relative_import_level > 0 {
            // Treat a directory named src as a package when its initializer was selected.
            let at_boundary = |base: &str| {
                base.is_empty()
                    || self.roots.contains_key(base)
                    || (to_file_name(base) == "src" && !paths.contains(&format!("{base}/__init__.py")))
            };
            // Walk one enclosing package per additional dot.
            let mut base = folder;
            for _ in 1..relative_import_level {
                if at_boundary(base) {
                    return None;
                }
                base = to_folder(base);
            }
            // Reject a target outside the package tree.
            if at_boundary(base) {
                return None;
            }
            return lookup(paths, base, &suffix);
        }
        // Prefer explicit package layouts. Stop at a project boundary even when its metadata is invalid.
        for base in to_folder_chain(folder) {
            if let Some(layout) = self.roots.get(base) {
                let mut resolved = None;
                for (prefix, directory) in layout {
                    // Match a declared prefix at a component boundary.
                    let Some(relative) = suffix.strip_prefix(prefix) else {
                        continue;
                    };
                    if !prefix.is_empty() && !relative.is_empty() && !relative.starts_with('/') {
                        continue;
                    }
                    // Reject ambiguous ownership and paths outside the project.
                    let directory = join_path(base, directory)?;
                    if let Some(path) = lookup(paths, &directory, relative.trim_start_matches('/')) {
                        if resolved.as_ref().is_some_and(|other| other != &path) {
                            return None;
                        }
                        // Retain only one unambiguous file.
                        resolved = Some(path);
                    }
                }
                return resolved.or_else(|| find_module_in_default_paths(paths, base, &suffix));
            }
            // Skip package interiors as absolute roots.
            if !paths.contains(&join_path(base, "__init__.py")?)
                && let Some(path) = find_module_in_default_paths(paths, base, &suffix)
            {
                return Some(path);
            }
        }
        None
    }

    /// Keep a private member reachable when its package explicitly exposes it.
    pub fn exposes(&self, path: &str, name: &str) -> bool {
        if !name.starts_with('_') {
            return false;
        }
        let Some(initializer) = join_path(to_folder(path), "__init__.py") else {
            return false;
        };
        // Check explicit exports from the owning initializer.
        let Some(exports) = self.exports.get(&initializer) else {
            return false;
        };
        let stem = to_file_name(path).trim_end_matches(".py");
        exports.aliases.iter().any(|(alias, (module, member))| {
            member == name && module.rsplit('.').next() == Some(stem) && exports.names.contains(alias)
        })
    }

    /// Look up a wildcard member on demand regardless of the export list's order.
    pub fn exports_name(&self, path: &str, name: &str) -> bool {
        self.exports
            .get(path)
            .is_some_and(|exports| exports.names.contains(name))
    }

    /// Follows package aliases to the original member name.
    pub fn original_member_name(&self, paths: &SelectedPaths, path: &str, name: &str) -> String {
        let mut current = path.to_owned();
        let mut member = name.to_owned();
        for _ in 0..32 {
            // Resolve the exported member one initializer at a time.
            let Some((module, original)) = self
                .exports
                .get(&current)
                .and_then(|exports| exports.aliases.get(&member))
            else {
                break;
            };
            // Stop when the alias leaves the selected project.
            let Some(target) = self.resolve(paths, &current, module) else {
                break;
            };
            if target == current {
                break;
            }
            // Pass the original name to the next initializer.
            current = target;
            member.clone_from(original);
        }
        member
    }
}

/// Looks for the module under src and then at the project root.
fn find_module_in_default_paths(paths: &SelectedPaths, base: &str, suffix: &str) -> Option<String> {
    lookup(paths, &join_path(base, "src")?, suffix).or_else(|| lookup(paths, base, suffix))
}

/// Require an actual selected Python module or initializer.
fn lookup(paths: &SelectedPaths, folder: &str, suffix: &str) -> Option<String> {
    let stem = join_path(folder, suffix)?;
    [format!("{stem}/__init__.py"), format!("{stem}.py")]
        .into_iter()
        .find(|path| paths.contains(path))
}

/// Read static setuptools directories and Poetry packages only.
fn layout(source: &str) -> Vec<(String, String)> {
    let Ok(project) = toml::from_str::<Value>(source) else {
        return Vec::new();
    };
    // Read only static tool configuration.
    let Some(tool) = project.get("tool") else {
        return Vec::new();
    };
    let mut roots = Vec::new();
    if let Some(setuptools) = tool.get("setuptools") {
        // Read both named and default directories.
        if let Some(dirs) = setuptools
            .get("package-dir")
            .or_else(|| setuptools.get("package_dir"))
            .and_then(Value::as_table)
        {
            // Record each explicit package directory.
            for (prefix, path) in dirs {
                if let Some(path) = path.as_str() {
                    roots.push((prefix.replace('.', "/"), path.to_owned()));
                }
            }
        }
        // Include static package discovery directories.
        if let Some(dirs) = setuptools
            .get("packages")
            .and_then(|packages| packages.get("find"))
            .and_then(|find| find.get("where"))
            .and_then(Value::as_array)
        {
            // Reject non-string discovery expressions.
            for directory in dirs.iter().filter_map(Value::as_str) {
                roots.push((String::new(), directory.to_owned()));
            }
        }
    }
    // Translate Poetry's import name and optional source folder.
    if let Some(packages) = tool
        .get("poetry")
        .and_then(|poetry| poetry.get("packages"))
        .and_then(Value::as_array)
    {
        // Map each named package to its source directory.
        for package in packages {
            let Some(include) = package.get("include").and_then(Value::as_str) else {
                continue;
            };
            // Combine the path with its declared import prefix.
            let folder = package.get("from").and_then(Value::as_str).unwrap_or("");
            if let Some(path) = join_path(folder, include) {
                roots.push((include.to_owned(), path));
            }
        }
    }
    // Keep every root inside the selected project.
    roots.retain(|(_, path)| !path.starts_with('/') && !path.split('/').any(|part| part == ".."));
    roots
}

/// Copy export names only from module scope.
fn initializer(source: &str) -> Exports {
    let Ok(parsed) = parse_source(source, SyntaxLanguage::Python, PARSE_TIME_LIMIT) else {
        return Exports::default();
    };
    let root = to_tree(&parsed).root_node();
    let mut exports = Exports::default();
    let explicit = literal_exports(root, source);
    // Inspect module-level imports only.
    for statement in list_syntax_children(root) {
        for Import {
            local, module, member, ..
        } in imports(statement, source).unwrap_or_default()
        {
            // Hide private names from implicit star imports.
            if !local.starts_with('_') && local != "*" {
                exports.names.insert(local.clone());
            }
            if let Some(member) = member {
                exports.aliases.insert(local, (module, member));
            }
        }
    }
    // Honor an explicit export list as the public surface.
    if let Some(names) = explicit {
        exports.names = names;
    }
    exports
}
