//! Join Nuxt names after all files are available, with explicit declarations ahead of export stars.
use crate::file_reading::FileReading;
use crate::syntax_tree::MAXIMUM_LINKS;
use std::collections::{HashMap, HashSet};

/// A repeated export of the same target is harmless. Competing targets stay unresolved.
pub(super) type ExportIndex = HashMap<(String, &'static str, String), Option<String>>;

/// Link every selected file after its peers have been parsed.
pub(super) fn index_exports(readings: &[Box<FileReading>]) -> ExportIndex {
    let mut targets = ExportIndex::new();
    for reading in readings.iter() {
        let Some(links) = &reading.framework_links else {
            continue;
        };
        // Index the exports of this project.
        let direct_exports = links
            .exports
            .iter()
            .map(|(scope, name)| (*scope, name, &reading.source_file.path));
        let registered_tags = links.registrations.iter().map(|(name, path)| ("tag", name, path));
        for (scope, name, path) in direct_exports.chain(registered_tags) {
            // Scope the name to its layer and environment.
            let key = (links.root.clone(), scope, name.clone());
            targets
                .entry(key)
                .and_modify(|target| {
                    // Discard an ambiguous binding.
                    if target.as_ref() != Some(path) {
                        *target = None
                    }
                })
                .or_insert_with(|| Some(path.clone()));
        }
    }

    // Paths and traversal state are needed only when a selected module re-exports another module.
    if !readings.iter().any(|reading| {
        reading
            .framework_links
            .as_ref()
            .is_some_and(|links| !links.export_stars.is_empty())
    }) {
        return targets;
    }
    // Index selected files once for indirect exports.
    let by_path: HashMap<_, _> = readings
        .iter()
        .map(|reading| (reading.source_file.path.as_str(), reading))
        .collect();
    // Collect re-exports separately to preserve directly declared names.
    let mut reexported_names = ExportIndex::new();
    for reading in readings {
        let Some(links) = &reading.framework_links else {
            continue;
        };
        // Skip files outside the configured search roots.
        let Some(scope) = links.export_scope else {
            continue;
        };
        if links.export_stars.is_empty() {
            continue;
        }
        // Follow selected modules once, stopping cycles and excessive chains.
        let mut visited_modules = HashSet::new();
        let mut pending_exports: Vec<_> = links.export_stars.iter().collect();
        let mut remaining_link_count = MAXIMUM_LINKS;
        while let Some(target) = pending_exports.pop() {
            if remaining_link_count == 0 {
                break;
            }
            // Bound the entire search across sibling modules.
            remaining_link_count -= 1;
            if !visited_modules.insert(target) {
                continue;
            }
            let Some(module) = by_path.get(target.as_str()) else {
                continue;
            };
            // An export star omits the default export.
            for symbol in module
                .source_file
                .symbols
                .iter()
                .filter(|item| item.exported && item.name != "default")
                .take(MAXIMUM_LINKS)
            {
                // Give direct declarations priority over re-exports.
                let key = (links.root.clone(), scope, symbol.name.to_string());
                if targets.contains_key(&key) {
                    continue;
                }
                reexported_names
                    .entry(key)
                    .and_modify(|owner| {
                        // Leave two distinct owners unresolved.
                        if owner.as_ref() != Some(target) {
                            *owner = None;
                        }
                    })
                    .or_insert_with(|| Some(target.clone()));
            }
            // Propagate only explicit, statically resolved export stars.
            if let Some(next) = &module.framework_links {
                pending_exports.extend(next.export_stars.iter().take(remaining_link_count));
            }
        }
    }
    targets.extend(reexported_names);
    targets
}
