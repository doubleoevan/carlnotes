//! Resolve literal dispatch tables through the same lexical bindings as Python calls.
use super::Reader;
use crate::job_dispatch::job_key;
use crate::read_result::JobHandler;
use crate::syntax_tree::to_text;
use std::collections::{HashMap, HashSet};
use tree_sitter::Node;

/// Retain only direct imports and the evidence needed to exclude an unrelated sibling.
#[derive(Default)]
pub(super) struct Registrations<'file> {
    /// Track ambiguous imports by resolved path.
    imports: HashMap<String, Option<(String, usize)>>,
    /// Count identifiers independently of comments and string contents.
    uses: HashMap<&'file str, usize>,
    /// Identify calls through a table subscript.
    called: HashSet<&'file str>,
    /// Limit exclusions to a single unambiguous dispatch table.
    tables: HashSet<Option<(&'file str, usize)>>,
    /// Associate each callback with its local identifier.
    handlers: Vec<(&'file str, JobHandler)>,
}

impl<'file> Registrations<'file> {
    /// Mark repeated imports and aliases as ineligible for exclusion.
    pub(super) fn note_import(&mut self, path: &str, local: &str, module: &str, member: Option<&str>) {
        let expected = 2 + module.split('.').filter(|part| *part == local).count();
        self.imports
            .entry(path.to_owned())
            .and_modify(|entry| *entry = None)
            .or_insert_with(|| (member == Some(local)).then(|| (local.to_owned(), expected)));
    }

    /// Include uses in nested scopes to keep shared controls conservatively.
    pub(super) fn note_use(&mut self, name: &'file str) {
        *self.uses.entry(name).or_default() += 1;
    }

    /// Require an actual call through a table before omitting another handler.
    pub(super) fn note_call(&mut self, call: Node<'_>, source: &'file str) {
        let Some(index) = call
            .child_by_field_name("function")
            .filter(|node| node.kind() == "subscript")
        else {
            return;
        };
        // Trace only dynamic dispatch through a simple name.
        if let Some(table) = index
            .child_by_field_name("value")
            .filter(|node| node.kind() == "identifier")
            && index
                .child_by_field_name("subscript")
                .is_some_and(|key| key.kind() == "identifier")
        {
            // Match the table only after the whole module has been walked.
            self.called.insert(to_text(table, source));
        }
    }

    /// Exclude only a unique reference used once by the dispatcher.
    pub(super) fn handlers(self) -> Vec<JobHandler> {
        // Keep every import when another table could supply a shared control.
        if self.tables.len() != 1 || !self.tables.iter().flatten().any(|(name, _)| self.called.contains(name)) {
            return self.handlers.into_iter().map(|(_, handler)| handler).collect();
        }
        self.handlers
            .into_iter()
            .map(|(name, mut handler)| {
                // Require just the original import and this one registration.
                if let Some(Some((local, expected))) = self.imports.get(&handler.path) {
                    handler.exclusive = local == name && self.uses.get(name) == Some(expected);
                }
                handler
            })
            .collect()
    }
}

impl Reader<'_> {
    /// Resolve a dictionary value at the point of registration.
    pub(super) fn register_handler(&mut self, pair: Node<'_>) {
        let Some(key) = pair
            .child_by_field_name("key")
            .and_then(|key| job_key(key, self.source))
        else {
            return;
        };
        // Only a static name identifies an imported module.
        let Some(value) = pair
            .child_by_field_name("value")
            .filter(|value| value.kind() == "identifier")
        else {
            return;
        };
        // Keep the resolved path even for grouped and aliased imports.
        let name = to_text(value, self.source);
        let Some(path) = self.binding(name).and_then(|binding| binding.target.clone()) else {
            return;
        };
        // Bind every candidate to its dictionary assignment, even across repeated names.
        let dictionary = pair.parent();
        let table = dictionary
            .and_then(|node| node.parent())
            .filter(|node| node.kind() == "assignment")
            .and_then(|assignment| assignment.child_by_field_name("left"))
            .filter(|node| node.kind() == "identifier")
            .map(|name| (to_text(name, self.source), name.start_byte()));
        // Keep unproven entries for conservative expansion only.
        if let Some(dispatch) = &mut self.dispatch {
            dispatch.tables.insert(table);
            dispatch.handlers.push((
                name,
                JobHandler {
                    key,
                    path,
                    exclusive: false,
                },
            ));
        }
    }
}
