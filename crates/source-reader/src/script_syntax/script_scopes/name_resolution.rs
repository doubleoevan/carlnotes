//! Resolves each use of a name once the walk has declared every name of the file.

use std::collections::HashMap;

use tree_sitter::Node;

use super::{BindingId, NameAccess, NameUse, ScopeId, ScopeReader, ScriptScopes};
use crate::syntax_tree::to_text;

impl<'tree> ScopeReader<'tree, '_> {
    /// Finds the declaration that each use refers to, in the order of the uses.
    fn find_bindings(&self) -> Vec<Option<BindingId>> {
        // list each scope's inner scopes and its uses
        let mut inner_scopes: Vec<Vec<ScopeId>> = vec![Vec::new(); self.scopes.len()];
        let mut use_indexes_by_scope: Vec<Vec<usize>> = vec![Vec::new(); self.scopes.len()];
        for (scope_index, scope) in self.scopes.iter().enumerate() {
            if let Some(outer_scope) = scope.outer_scope {
                inner_scopes[outer_scope.0].push(ScopeId(scope_index));
            }
        }

        // list each use at its scope. the use waits until the walk enters that scope
        for (use_index, name_use) in self.name_uses.iter().enumerate() {
            use_indexes_by_scope[name_use.scope.0].push(use_index);
        }

        // start at the outermost scopes, with no name visible yet
        let mut found_bindings = vec![None; self.name_uses.len()];
        let mut visible_bindings: HashMap<&str, Vec<BindingId>> = HashMap::new();
        let mut scope_steps: Vec<(ScopeId, bool)> = (0..self.scopes.len())
            .rev()
            .filter(|scope_index| self.scopes[*scope_index].outer_scope.is_none())
            .map(|scope_index| (ScopeId(scope_index), false))
            .collect();

        // walk the scope tree once and keep each name's visible declarations. a use costs one lookup at any depth
        while let Some((scope, is_leaving)) = scope_steps.pop() {
            let scope_names = &self.scopes[scope.0].names;

            // leave the scope and uncover the names that the scope covered
            if is_leaving {
                for name in scope_names.keys() {
                    visible_bindings.get_mut(name).and_then(Vec::pop);
                }
                continue;
            }

            // cover the outer names with the scope's names. resolve each use of the scope to the closest declaration
            for (name, binding) in scope_names {
                visible_bindings.entry(name).or_default().push(*binding);
            }
            for use_index in &use_indexes_by_scope[scope.0] {
                // Try a store binding only for a Svelte subscription.
                let name = to_text(self.name_uses[*use_index].node, self.source_text);
                found_bindings[*use_index] = visible_bindings
                    .get(name)
                    .and_then(|bindings| bindings.last())
                    .or_else(|| {
                        // Svelte's runes and generated names are never store subscriptions.
                        let store_name = name.strip_prefix('$')?;
                        if !self.is_svelte
                            || store_name.starts_with('$')
                            || matches!(
                                store_name,
                                "state" | "derived" | "effect" | "props" | "bindable" | "inspect" | "host"
                            )
                        {
                            return None;
                        }
                        visible_bindings.get(store_name)?.last()
                    })
                    .copied();
            }

            // leave the scope after the scopes inside it
            scope_steps.push((scope, true));
            scope_steps.extend(
                inner_scopes[scope.0]
                    .iter()
                    .rev()
                    .map(|inner_scope| (*inner_scope, false)),
            );
        }
        found_bindings
    }

    /// Resolves every use after the walk declared every name.
    pub(super) fn resolve(mut self) -> ScriptScopes<'tree> {
        let mut bindings_by_node_id: HashMap<usize, BindingId> = self
            .bindings
            .iter()
            .enumerate()
            .map(|(binding_index, binding)| (binding.declaring_node_id, BindingId(binding_index)))
            .collect();
        let mut reads_by_binding: HashMap<BindingId, Vec<Node<'tree>>> = HashMap::new();

        // resolve each use. a use before its declaration resolves too
        let found_bindings = self.find_bindings();
        for (NameUse { node, access, .. }, found_binding) in
            std::mem::take(&mut self.name_uses).into_iter().zip(found_bindings)
        {
            let Some(binding) = found_binding else {
                continue;
            };
            bindings_by_node_id.insert(node.id(), binding);

            // record the read and the write of a use. `count++` both reads and writes
            if access != NameAccess::Write {
                reads_by_binding.entry(binding).or_default().push(node);
            }
            if access != NameAccess::Read {
                self.bindings[binding.0].is_constant = false;
            }
        }

        // keep the names of the outermost scope for the tags of a component's template
        let module_scope = self.scopes.first();
        let module_names = module_scope
            .iter()
            .flat_map(|scope| scope.names.iter().map(|(name, binding)| (Box::from(*name), *binding)))
            .collect();
        ScriptScopes {
            bindings: self.bindings,
            bindings_by_node_id,
            reads_by_binding,
            module_names,
        }
    }
}
