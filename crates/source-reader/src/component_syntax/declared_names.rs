//! Read the import types emitted by component and auto-import plugins.
use super::imported_tags::to_component_name;
use crate::import_resolver::{ImportResolution, ImportResolver};
use crate::repository_path::to_file_name;
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

/// Read the name and both parts of its import type.
static IMPORT_TYPE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(
    r#"(?m)^\s*(?:export\s+)?(?:const\s+)?['"]?([\w$-]+)['"]?\s*:\s*typeof\s+import\(\s*['"]([^'"]+)['"]\s*\)\s*(?:\[\s*['"]([\w$]+)['"]\s*\])?"#
).ok()
});

/// Resolve the declaration relative to its own path.
#[derive(PartialEq)]
struct ImportType {
    /// Declaration file.
    path: String,
    /// Literal import path.
    specifier: String,
    /// Exported name.
    export: String,
}

/// Keep conflicting declarations unresolved.
#[derive(Default)]
pub struct DeclaredNames {
    /// Registered template components.
    tags: HashMap<String, Option<ImportType>>,
    /// Implicit script functions.
    functions: HashMap<String, Option<ImportType>>,
}

impl DeclaredNames {
    /// Scan only selected declarations. Leave ordinary application code to the parser.
    pub fn add(&mut self, path: &str, code: &str) {
        let is_tag = to_file_name(path) == "components.d.ts";
        let declarations = if is_tag {
            &mut self.tags
        } else {
            &mut self.functions
        };
        // Skip the file if the import pattern is unavailable.
        let Some(import_type) = IMPORT_TYPE.as_ref() else {
            return;
        };
        for captures in import_type.captures_iter(code) {
            // Normalize component names without changing function spelling.
            let name = if is_tag {
                to_component_name(&captures[1])
            } else {
                captures[1].to_owned()
            };
            let export = captures.get(3).map_or("default", |value| value.as_str());
            let import = ImportType {
                path: path.to_owned(),
                specifier: captures[2].to_owned(),
                export: export.to_owned(),
            };
            declarations
                .entry(name)
                .and_modify(|entry| {
                    // Leave conflicting imports unresolved.
                    if entry.as_ref() != Some(&import) {
                        *entry = None
                    }
                })
                .or_insert(Some(import));
        }
    }

    /// Distinguish a declaration outside the selection from an unknown name.
    pub fn resolve<'a>(
        &'a self,
        resolver: &ImportResolver,
        name: &str,
        is_tag: bool,
    ) -> Option<(ImportResolution, &'a str, &'a str)> {
        let declarations = if is_tag {
            &self.tags
        } else {
            &self.functions
        };
        // Preserve ambiguity when the name has more than one source.
        let Some(import) = declarations.get(name)? else {
            return Some((ImportResolution::Unresolved, "", ""));
        };
        Some((
            resolver.resolve(&import.path, &import.specifier),
            &import.specifier,
            &import.export,
        ))
    }

    /// Skip implicit name lookup in projects without generated functions.
    pub fn has_functions(&self) -> bool {
        !self.functions.is_empty()
    }
}
