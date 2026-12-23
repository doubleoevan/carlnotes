//! Track lexical names and resolve aliases without retaining arbitrary expressions.

use super::bindings::Import;
use super::expressions::qualified_name;
use super::{Binding, Reader, Scope};
use crate::read_result::{SourceSymbol, SymbolKind, to_line_number, to_start_line};
use crate::shared_text::SharedText;
use crate::syntax_tree::{list_syntax_children, to_end_line, to_line, to_text};
use tree_sitter::Node;

impl Reader<'_> {
    /// Return the active scope.
    pub(super) fn scope(&self) -> &Scope {
        self.scopes.last().unwrap_or(&self.module)
    }

    /// Bind a name in this scope only.
    pub(super) fn scope_mut(&mut self) -> &mut Scope {
        self.scopes.last_mut().unwrap_or(&mut self.module)
    }

    /// Find a lexical name within a bounded walk.
    pub(super) fn binding(&self, name: &str) -> Option<&Binding> {
        self.scopes
            .iter()
            .rev()
            .take(64)
            .find_map(|scope| scope.names.get(name))
            .or_else(|| self.module.names.get(name))
    }

    /// Mask an outer binding for parameters and iteration variables.
    pub(super) fn shadow(&mut self, node: Option<Node<'_>>) {
        let Some(node) = node else {
            return;
        };
        // Assignment to an attribute or subscript leaves its receiver bound.
        let mut pending = vec![node];
        while let Some(target) = pending.pop() {
            match target.kind() {
                "identifier" => {
                    let name = to_text(target, self.source).to_owned();
                    self.scope_mut().names.insert(name, Binding::default());
                }
                "pattern_list" | "tuple_pattern" | "list_pattern" | "tuple" | "list" => {
                    pending.extend(list_syntax_children(target));
                }
                // Unwrap a parameter without binding its annotation or default value.
                "typed_parameter"
                | "typed_default_parameter"
                | "default_parameter"
                | "list_splat_pattern"
                | "dictionary_splat_pattern"
                | "as_pattern_target" => {
                    pending.extend(target.child_by_field_name("name").or_else(|| target.named_child(0)));
                }
                _ => {}
            }
        }
    }

    /// Prefer selected modules, including relative submodules, over a package name.
    pub(super) fn bind_import(&mut self, import: Import) {
        let Import {
            local,
            module,
            mut member,
            prefix,
        } = import;
        let file = &mut self.reading.source_file;
        let mut target = self.resolver.resolve_python(&file.path, &module);
        if let Some(name) = &member
            && name != "*"
        {
            // Join a relative member without an extra dot.
            let separator = if module.ends_with('.') {
                ""
            } else {
                "."
            };
            // Prefer a selected submodule over a same-named external member.
            if let Some(path) = self
                .resolver
                .resolve_python(&file.path, &format!("{module}{separator}{name}"))
            {
                member = None;
                target = Some(path);
            }
        }
        // Record imports even when the file never calls the imported name.
        if let Some(path) = &target {
            if path != &file.path {
                file.references.push(path.as_str().into());
                if let Some(dispatch) = &mut self.dispatch {
                    dispatch.note_import(path, &local, &module, member.as_deref());
                }
            }
        } else if module.starts_with('.') {
            // Keep unresolved relative imports out of public package names.
            file.unresolved.push(module.as_str().into());
            return;
        } else {
            file.resolved_packages.push(module.as_str().into());
        }
        // Resolve only the wildcard names this file actually uses.
        if local == "*" {
            if let Some(path) = target {
                self.scope_mut().wildcards.push(path);
            }
            return;
        }
        // Bind independently imported dotted modules without overwriting a sibling.
        let local = if prefix.contains('.') {
            prefix.clone()
        } else {
            local
        };
        // Retain the original qualified name through aliases.
        let qualified = member
            .as_ref()
            .map_or_else(|| module.clone(), |name| format!("{module}.{name}"));
        self.scope_mut().names.insert(
            local,
            Binding {
                qualified,
                prefix,
                target,
                member,
                ..Binding::default()
            },
        );
    }

    /// Cover decorators, leading comments and the complete function or class body.
    pub(super) fn enter_definition(&mut self, node: Node<'_>) {
        let name = node
            .child_by_field_name("name")
            .map_or("", |name| to_text(name, self.source));
        let is_class_scope = node.kind() == "class_definition";
        // Distinguish methods from nested functions.
        let kind = if is_class_scope {
            SymbolKind::Class
        } else if self.scope().is_class_scope {
            SymbolKind::Method
        } else {
            SymbolKind::Function
        };
        // Include leading decorators in the range.
        let mut first = node
            .parent()
            .filter(|parent| parent.kind() == "decorated_definition")
            .unwrap_or(node);
        // Capture contiguous comments above the decorated definition.
        while let Some(comment) = first
            .prev_named_sibling()
            .filter(|previous| previous.kind() == "comment" && to_end_line(*previous) + 1 == to_line(first))
        {
            first = comment;
        }
        // Export only module definitions, including explicitly listed private names.
        let exposed = self.resolver.python.exposes(&self.reading.source_file.path, name);
        let exported = self.scopes.is_empty()
            && (exposed
                || self
                    .exports
                    .as_ref()
                    .map_or(!name.starts_with('_'), |names| names.contains(name)));
        // Include comments housed by the enclosing class outside its body node.
        let comments = self.source[..first.start_byte()]
            .rsplit('\n')
            .skip(1)
            .take_while(|line| line.trim_start().starts_with('#'))
            .count();
        let container = self.scope().name.clone();
        let line = to_line(node);
        self.reading.source_file.symbols.push(SourceSymbol {
            name: name.into(),
            kind,
            container: container.as_deref().map(SharedText::from),
            start_line: to_start_line(to_line(first).saturating_sub(comments), line),
            line: to_line_number(line),
            end_line: to_line_number(to_end_line(node)),
            exported,
        });
        self.scope_mut().names.insert(name.to_owned(), Binding::default());
        let is_async_scope = node.child(0).is_some_and(|child| child.kind() == "async");
        self.scopes.push(Scope {
            name: Some(name.to_owned()),
            is_class_scope,
            is_async_scope,
            ..Scope::default()
        });
    }

    /// Track static aliases, constructed clients and bounded query assignments.
    pub(super) fn assign(&mut self, node: Node<'_>) {
        let Some(left) = node
            .child_by_field_name("left")
            .or_else(|| node.child_by_field_name("name"))
        else {
            return;
        };
        // Read the value before overriding the binding.
        let Some(right) = node
            .child_by_field_name("right")
            .or_else(|| node.child_by_field_name("value"))
        else {
            return;
        };
        // Bound the assignment text retained for analysis.
        if left.kind() != "identifier" || right.end_byte() - right.start_byte() > 4096 {
            self.shadow(Some(left));
            return;
        }
        // Keep the source of calls made through a named instance.
        let name = to_text(left, self.source);
        let receiver = qualified_name(right, self.source).and_then(|qualified| self.resolve(&qualified));
        // Keep imported aliases and constructed clients.
        let mut value = receiver
            .filter(|binding| {
                right.kind() != "call"
                    || binding
                        // Distinguish a constructor from a completed method call.
                        .qualified
                        .rsplit('.')
                        .next()
                        .is_some_and(|member| member.starts_with(char::is_uppercase))
            })
            .unwrap_or_default();
        // Replace stale query facts on reassignment.
        value.prefix = name.to_owned();
        value.is_bounded = self.is_bounded(right);
        value.is_queryset = self.is_queryset(right);
        value.loaded_relationships = self.loaded_relationships(right);
        value.is_constant = super::operations::is_literal(right, self.source);
        self.scope_mut().names.insert(name.to_owned(), value);
    }

    /// Identify the imported receiver and the selected member of a dotted call.
    pub(super) fn resolve(&self, callee: &str) -> Option<Binding> {
        let head = callee;
        let receiver = head.split('.').next()?;
        let root = self.binding(receiver);
        if root.is_some_and(|value| value.prefix.is_empty()) {
            return None;
        }
        // Prefer the longest matching dotted import.
        let mut value = head
            .match_indices('.')
            .rev()
            .take(16)
            .find_map(|(index, _)| self.binding(&head[..index]))
            .or(root)
            .cloned()
            .or_else(|| self.wildcard(receiver))?;
        // Keep chained APIs on a constructed client.
        let tail = callee.strip_prefix(&value.prefix)?.trim_start_matches('.');
        if value.qualified.is_empty() && value.target.is_none() {
            return None;
        }
        // Resolve the first imported member and its full API path.
        if !tail.is_empty() && value.qualified.len() + tail.len() < 1024 {
            value.qualified.push('.');
            value.qualified.push_str(tail);
            // Retain the first member for walking re-exports.
            value
                .member
                .get_or_insert_with(|| tail.split('.').next().unwrap_or(tail).to_owned());
        }
        Some(value)
    }

    /// Look up only an explicitly exported name in a selected initializer.
    fn wildcard(&self, receiver: &str) -> Option<Binding> {
        let path = self
            .scopes
            .iter()
            .rev()
            .take(64)
            // Visit module imports after nested scopes.
            .chain([&self.module])
            .flat_map(|scope| scope.wildcards.iter().rev())
            .find(|path| self.resolver.python.exports_name(path, receiver))?;
        Some(Binding {
            target: Some(path.clone()),
            member: Some(receiver.to_owned()),
            prefix: receiver.to_owned(),
            ..Binding::default()
        })
    }
}
