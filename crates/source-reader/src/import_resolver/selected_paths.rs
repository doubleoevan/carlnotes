//! Finds the selected file that an import path stands for.

use std::collections::HashSet;

/// Lists the suffixes that an import can leave out. The search tries each suffix in this order.
const MODULE_SUFFIXES: [&str; 25] = [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".py",
    ".go",
    ".rs",
    ".d.ts",
    ".mts",
    ".cts",
    ".mjs",
    ".cjs",
    ".json",
    "/index.ts",
    "/index.tsx",
    "/index.js",
    "/__init__.py",
    "/index.jsx",
    "/index.d.ts",
    "/index.mjs",
    "/index.mts",
    // Vue's older build tools find a component without its extension
    ".vue",
    "/index.vue",
    ".svelte",
];

/// Lists the source extensions that a built extension can stand for, as TypeScript resolves them.
const SOURCE_EXTENSIONS: [(&str, &[&str]); 4] = [
    (".js", &[".ts", ".tsx", ".d.ts", ".jsx"]),
    (".jsx", &[".tsx"]),
    (".mjs", &[".mts"]),
    (".cjs", &[".cts"]),
];

/// Holds every selected path.
#[derive(Default)]
pub struct SelectedPaths {
    /// Holds the paths.
    paths: HashSet<String>,
}

impl SelectedPaths {
    /// Check whether the read selected this path.
    pub fn contains(&self, path: &str) -> bool {
        self.paths.contains(path)
    }

    /// Collect the selected paths once.
    pub fn new(paths: &[String]) -> Self {
        Self {
            paths: paths.iter().cloned().collect(),
        }
    }

    /// Finds the selected file that a path stands for. The path can leave out its extension or its index file.
    pub fn find_module(&self, base_path: &str) -> Option<String> {
        let mut module_path = String::with_capacity(base_path.len() + "/__init__.py".len());
        for suffix in MODULE_SUFFIXES {
            module_path.clear();
            // an import of the repository's root has no folder to join
            module_path.push_str(base_path);
            module_path.push_str(if base_path.is_empty() {
                suffix.trim_start_matches('/')
            } else {
                suffix
            });

            // the first selected path is the module
            if self.paths.contains(&module_path) {
                return Some(module_path);
            }
        }

        // a built file stands for its source
        let (_, source_extensions) = SOURCE_EXTENSIONS
            .iter()
            .find(|(built_extension, _)| base_path.ends_with(built_extension))?;

        // try each source extension in place of the built extension
        let (path_stem, _) = base_path.rsplit_once('.')?;
        source_extensions
            .iter()
            .map(|source_extension| format!("{path_stem}{source_extension}"))
            .find(|source_path| self.paths.contains(source_path))
    }
}
