//! Opens and closes the scopes, the blocks and the loops of a Rust file. A name ends with the scope or the block that
//! binds it.

use tree_sitter::Node;

use super::bindings::list_pattern_names;
use super::names::Binding;
use super::scoped_names::NameCounts;
use super::{ClosureKind, Reader};

/// Holds what one module, function, `impl` block, trait, closure or async block says about the code in it.
#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Scope {
    /// Marks the scope of a module.
    pub is_module: bool,
    /// Marks code that runs on an async executor.
    pub is_async: bool,
    /// Counts the loops and iterator closures around the code.
    pub loop_depth: usize,
    /// Counts the loops and the iterator closures that run once for each item.
    pub item_loop_depth: usize,
    /// Holds the bytes of the function around the code.
    pub function_range: Option<(usize, usize)>,
    /// Says whether the function limits how many tasks run at once, once the function's text is read.
    pub has_fan_out_control: Option<bool>,
    /// Holds where the names that the code can use start. A module hides the names around it.
    pub visible_start: NameCounts,
    /// Holds where the variables that the code can use start. A function hides the variables around it.
    pub variable_start: NameCounts,
}

/// Holds the body of an open loop.
pub(super) struct LoopBody<'file> {
    /// Holds the body's node.
    node_id: usize,
    /// Marks a `for` loop, which runs its body once for each item.
    is_item_loop: bool,
    /// Lists the names of a `for` loop's pattern. They start with the body, after the value that the loop goes over.
    pattern_names: Vec<&'file str>,
}

impl Reader<'_> {
    /// Returns the innermost open scope.
    pub(super) fn current_scope(&self) -> &Scope {
        // the file's own scope stays open for the whole walk
        &self.open_scopes[self.open_scopes.len() - 1]
    }

    /// Returns the innermost open scope to change it.
    pub(super) fn current_scope_mut(&mut self) -> &mut Scope {
        let innermost_index = self.open_scopes.len() - 1;
        &mut self.open_scopes[innermost_index]
    }

    /// Opens the scope of a module, a function, an `impl` block or a trait.
    pub(super) fn open_scope(&mut self, new_scope: Scope) {
        let name_counts = self.scoped_names.count_names();
        let visible_start = match self.open_scopes.last() {
            Some(outer_scope) if !new_scope.is_module => outer_scope.visible_start,
            _ => name_counts,
        };
        self.scoped_names.open_block();
        self.open_scopes.push(Scope {
            visible_start,
            variable_start: name_counts,
            ..new_scope
        });
    }

    /// Opens a scope that keeps what the scope around it says about its code.
    fn open_inner_scope(&mut self) -> &mut Scope {
        let inner_scope = Scope {
            is_module: false,
            ..*self.current_scope()
        };
        self.scoped_names.open_block();
        self.open_scopes.push(inner_scope);
        self.current_scope_mut()
    }

    /// Closes the innermost scope and ends its names.
    pub(super) fn close_scope(&mut self) {
        self.open_scopes.pop();
        self.scoped_names.close_block();
    }

    /// Lets the code use the names around its inline module, as `use super::*` says.
    pub(super) fn show_parent_names(&mut self) {
        let module_index = self.open_scopes.iter().rposition(|scope| scope.is_module);
        let parent_index = module_index.and_then(|module_index| module_index.checked_sub(1));
        if let Some(parent_index) = parent_index {
            self.current_scope_mut().visible_start = self.open_scopes[parent_index].visible_start;
        }
    }

    /// Says whether another file can reach the names that the code binds. A name of a block ends with the block.
    pub(super) fn exports_names(&self) -> bool {
        self.current_scope().is_module && self.scoped_names.count_blocks() == self.open_scopes.len()
    }

    /// Opens a closure with what the call around it says: an iterator runs it for each item, or a thread runs it.
    pub(super) fn enter_closure(&mut self, node: Node<'_>) {
        let closure_role = self.closure_roles_by_node_id.remove(&node.id()).unwrap_or_default();
        let closure_scope = self.open_inner_scope();
        match closure_role.closure_kind {
            ClosureKind::Iterator => {
                closure_scope.loop_depth += 1;
                closure_scope.item_loop_depth += 1;
            }
            ClosureKind::Offloaded => closure_scope.is_async = false,
            ClosureKind::Plain => {}
        }
        if let Some(parameters_node) = node.child_by_field_name("parameters") {
            self.bind_parameters(parameters_node, closure_role.argument_origin.as_ref());
        }
    }

    /// Opens an async block. Its code runs on an executor even inside a sync function.
    pub(super) fn enter_async_block(&mut self) {
        self.open_inner_scope().is_async = true;
    }

    /// Opens an `else`. The names of an `if let` end before it.
    pub(super) fn enter_else(&mut self) {
        self.scoped_names.close_block();
        self.scoped_names.open_block();
    }

    /// Opens a match arm and binds the names of its pattern.
    pub(super) fn enter_match_arm(&mut self, node: Node<'_>) {
        self.scoped_names.open_block();
        self.bind_pattern_of(node);
    }

    /// Opens a loop and remembers its body.
    pub(super) fn enter_loop(&mut self, node: Node<'_>) {
        self.scoped_names.open_block();
        let Some(body_node) = node.child_by_field_name("body") else {
            return;
        };

        // a `for` loop alone has a pattern
        let pattern_node = node.child_by_field_name("pattern");
        let source_text = self.source_text;
        self.loop_bodies.push(LoopBody {
            node_id: body_node.id(),
            is_item_loop: pattern_node.is_some(),
            pattern_names: pattern_node
                .map_or_else(Vec::new, |pattern_node| list_pattern_names(pattern_node, source_text)),
        });
    }

    /// Opens a block: counts the loop that the block is the body of and binds the names that its items declare.
    pub(super) fn enter_block(&mut self, node: Node<'_>) {
        self.scoped_names.open_block();

        // count one more loop around the code of a loop's body
        let loop_body = self
            .loop_bodies
            .last_mut()
            .filter(|open_body| open_body.node_id == node.id());
        if let Some(loop_body) = loop_body {
            // take what the scope needs before the scope changes
            let item_loop_count = usize::from(loop_body.is_item_loop);
            let pattern_names = std::mem::take(&mut loop_body.pattern_names);
            let current_scope = self.current_scope_mut();
            current_scope.loop_depth += 1;
            current_scope.item_loop_depth += item_loop_count;

            // bind the names of the loop's pattern as values that nothing is known about
            for pattern_name in pattern_names {
                self.scoped_names.bind_name(pattern_name, Binding::default());
            }
        }
        self.read_items(node, true);
    }

    /// Closes a block and the loop that the block is the body of.
    pub(super) fn leave_block(&mut self, node: Node<'_>) {
        self.scoped_names.close_block();
        let innermost_body = self.loop_bodies.last();
        if innermost_body.is_none_or(|open_body| open_body.node_id != node.id()) {
            return;
        }

        // count one loop less around the code after the body
        if let Some(loop_body) = self.loop_bodies.pop() {
            let item_loop_count = usize::from(loop_body.is_item_loop);
            let current_scope = self.current_scope_mut();
            current_scope.loop_depth = current_scope.loop_depth.saturating_sub(1);
            current_scope.item_loop_depth = current_scope.item_loop_depth.saturating_sub(item_loop_count);
        }
    }
}
