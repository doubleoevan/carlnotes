//! Track the local names in Svelte each blocks without moving expressions in the source.
use crate::language::SyntaxLanguage;
use crate::repository_map::script_symbols::list_pattern_names;
use crate::syntax_tree::{list_syntax_children, parse_file, to_tree};
use std::collections::HashMap;

/// Keep the depth of each name so a nested block can shadow it again.
#[derive(Default)]
pub(super) struct EachBindings<'text> {
    /// Save only names declared in the header, never the list or the optional key.
    blocks: Vec<Vec<&'text str>>,
    /// Count active bindings for a constant-time check at every raw expression.
    active: HashMap<&'text str, usize>,
}

impl<'text> EachBindings<'text> {
    /// Read the item, index and names in a destructuring pattern conservatively.
    pub(super) fn enter(&mut self, pattern: &'text str) {
        let names = list_bindings(pattern);
        // Count all occurrences so that leaving the block restores the surrounding scope.
        for name in &names {
            *self.active.entry(name).or_default() += 1;
        }
        self.blocks.push(names);
    }

    /// Remove only the names introduced by this loop, before its empty-list branch.
    pub(super) fn leave(&mut self) {
        if let Some(names) = self.blocks.pop() {
            // Restore outer bindings that have the same name.
            for name in names {
                if let Some(depth) = self.active.get_mut(name) {
                    *depth = depth.saturating_sub(1);
                }
            }
        }
    }

    /// Check a bare HTML value against the currently visible loop variables.
    pub(super) fn contains(&self, name: &str) -> bool {
        self.active.get(name).is_some_and(|depth| *depth > 0)
    }
}

/// Reuse script destructuring rules so keys and default expressions do not become local bindings.
fn list_bindings(pattern: &str) -> Vec<&str> {
    if !pattern.contains(['{', '[', '=', '/', ':']) {
        return pattern
            .split(',')
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .collect();
    }
    // Use TypeScript parameters to separate the item and index from aliases and type annotations.
    const PREFIX: &str = "function each(";
    let declaration = format!("{PREFIX}{pattern}) {{}}");
    let Ok(tree) = parse_file(&declaration, SyntaxLanguage::TypeScript) else {
        return Vec::new();
    };
    // Read each declared pattern without its default expression or type.
    let Some(parameters) = to_tree(&tree)
        .root_node()
        .named_child(0)
        .and_then(|function| function.child_by_field_name("parameters"))
    else {
        return Vec::new();
    };
    // Return slices of the original header after accounting for the synthetic prefix.
    list_syntax_children(parameters)
        .into_iter()
        .filter_map(|parameter| parameter.child_by_field_name("pattern"))
        .flat_map(list_pattern_names)
        .filter_map(|name| {
            // Reject recovery nodes outside the original header.
            let start = name.start_byte().checked_sub(PREFIX.len())?;
            pattern.get(start..start.checked_add(name.byte_range().len())?)
        })
        .collect()
}
