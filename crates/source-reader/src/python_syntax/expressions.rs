//! Read query and collection bounds from the expression that produces the value.

use super::{Binding, Reader};
use crate::syntax_tree::{MAXIMUM_LINKS, MAXIMUM_VALUE_BYTES, SyntaxWalk, WalkStep, list_syntax_children, to_text};
use tree_sitter::Node;

/// Keep only identifiers on the call path. A computed member cannot prove an API.
pub(super) fn qualified_name(mut node: Node<'_>, source: &str) -> Option<String> {
    if node.end_byte() - node.start_byte() > 1024 {
        return None;
    }
    // Discard each call's arguments while following the receiver.
    let mut parts = Vec::new();
    for _ in 0..MAXIMUM_LINKS {
        match node.kind() {
            "identifier" => {
                parts.push(to_text(node, source));
                parts.reverse();
                return Some(parts.join("."));
            }
            // Traverse only named attributes.
            "attribute" => {
                let attribute = node.child_by_field_name("attribute")?;
                if attribute.kind() != "identifier" {
                    return None;
                }
                parts.push(to_text(attribute, source));
                node = node.child_by_field_name("object")?;
            }
            "call" => node = node.child_by_field_name("function")?,
            "parenthesized_expression" | "await" => node = node.named_child(0)?,
            _ => return None,
        }
    }
    None
}

/// Select the first positional value for a collection or query operator.
fn argument(node: Node<'_>) -> Option<Node<'_>> {
    node.child_by_field_name("arguments")?.named_child(0)
}

/// Follow the object of a bound method.
fn receiver(node: Node<'_>) -> Option<Node<'_>> {
    node.child_by_field_name("function")?.child_by_field_name("object")
}

/// Locate the call that consumes a value without inspecting sibling expressions.
pub(super) fn outer_call(node: Node<'_>) -> Node<'_> {
    let mut current = node;
    for _ in 0..16 {
        let Some(parent) = current.parent() else {
            break;
        };
        if !matches!(
            parent.kind(),
            "attribute" | "call" | "await" | "parenthesized_expression" | "subscript"
        ) {
            break;
        }
        current = parent;
    }
    current
}

impl Reader<'_> {
    /// Follow actual query receivers, input ranges and result-producing arguments.
    pub(super) fn is_bounded(&self, mut node: Node<'_>) -> bool {
        if node.end_byte() - node.start_byte() > MAXIMUM_VALUE_BYTES {
            return false;
        }
        // Cap the number of links traced through a single expression.
        for _ in 0..32 {
            let next = match node.kind() {
                "identifier" => {
                    return self
                        .binding(to_text(node, self.source))
                        .is_some_and(|binding| binding.is_bounded);
                }
                "await" | "parenthesized_expression" | "list_splat" => node.named_child(0),
                "generator_expression" | "list_comprehension" | "set_comprehension" => list_syntax_children(node)
                    .into_iter()
                    .find(|item| item.kind() == "for_in_clause")
                    .and_then(|clause| clause.child_by_field_name("right")),
                // Recognize only a slice with a finite upper bound.
                "subscript" => {
                    if let Some(slice) = node.child_by_field_name("subscript")
                        && slice.kind() == "slice"
                        && to_text(slice, self.source)
                            .split(':')
                            .nth(1)
                            .is_some_and(|end| end.trim().parse::<usize>().is_ok())
                    {
                        // Accept a literal upper bound.
                        return true;
                    }
                    node.child_by_field_name("value")
                }
                // Follow only the input that supplies the collection.
                "call" => {
                    let Some(function) = node.child_by_field_name("function") else {
                        return false;
                    };
                    let method = function.child_by_field_name("attribute").unwrap_or(function);
                    match to_text(method, self.source) {
                        // Require literal range bounds.
                        "range" => {
                            return node.child_by_field_name("arguments").is_some_and(|args| {
                                args.named_child_count() > 0
                                    && list_syntax_children(args).iter().all(|item| item.kind() == "integer")
                            });
                        }
                        "limit" | "page" => return argument(node).is_some_and(|value| value.kind() != "none"),
                        "islice" => return true,
                        "list" | "set" | "tuple" | "sorted" | "execute" | "gather" => argument(node),
                        "scalars" if argument(node).is_some() => argument(node),
                        _ => receiver(node),
                    }
                }
                _ => return false,
            };
            let Some(value) = next else {
                return false;
            };
            node = value;
        }
        false
    }

    /// Retain only a lazy queryset or its direct alias.
    pub(super) fn is_queryset(&self, node: Node<'_>) -> bool {
        if node.kind() == "identifier" {
            return self
                .binding(to_text(node, self.source))
                .is_some_and(|value| value.is_queryset);
        }
        // Exclude containers that already materialized the query.
        node.kind() == "call"
            && qualified_name(node, self.source).is_some_and(|name| {
                name.contains(".objects.")
                    && matches!(
                        name.rsplit('.').next(),
                        Some("all" | "filter" | "select_related" | "prefetch_related")
                    )
            })
    }

    /// Associate eager loads only with this query's result or the collection being iterated.
    pub(super) fn loaded_relationships(&self, node: Node<'_>) -> Vec<String> {
        if node.end_byte() - node.start_byte() > 4096 {
            return Vec::new();
        }
        let mut names = Vec::new();
        // Carry loaded fields through result aliases.
        if let Some(path) = qualified_name(node, self.source)
            && let Some(binding) = path.split('.').next().and_then(|root| self.binding(root))
        {
            names.clone_from(&binding.loaded_relationships);
        }
        // Keep only literal relationship names passed to a loader.
        for step in SyntaxWalk::new(node) {
            let WalkStep::Enter(call) = step else {
                continue;
            };
            if call.kind() != "call" || names.len() >= 16 {
                continue;
            }
            // Read the loader name from its receiver.
            let Some(function) = call.child_by_field_name("function") else {
                continue;
            };
            let method = function.child_by_field_name("attribute").unwrap_or(function);
            if !matches!(
                to_text(method, self.source),
                "selectinload" | "joinedload" | "prefetch_related" | "select_related"
            ) {
                continue;
            }
            // Accept a direct field or a Django relationship literal.
            if let Some(field) = argument(call) {
                let name = field.child_by_field_name("attribute").unwrap_or(field);
                let relation = to_text(name, self.source).trim_matches(['\'', '"']);
                if relation.len() <= 128 && relation.chars().all(|ch| ch == '_' || ch.is_alphanumeric()) {
                    // Keep a field name without its parent model.
                    names.push(relation.to_owned());
                }
            }
        }
        names
    }

    /// Inherit only the relationships proven on this loop's own iterable.
    pub(super) fn bind_iteration(&mut self, node: Node<'_>) {
        let left = node.child_by_field_name("left");
        let loaded_relationships = node
            .child_by_field_name("right")
            .map(|iterable| self.loaded_relationships(iterable))
            .unwrap_or_default();
        // Bind the iteration target after inspecting the iterable.
        self.shadow(left);
        if !loaded_relationships.is_empty()
            && let Some(target) = left.filter(|item| item.kind() == "identifier")
        {
            let name = to_text(target, self.source).to_owned();
            self.scope_mut().names.insert(
                name,
                Binding {
                    loaded_relationships,
                    ..Binding::default()
                },
            );
        }
    }

    /// Require an exact receiver and field when suppressing a lazy relationship check.
    pub(super) fn preloaded(&self, node: Node<'_>) -> bool {
        let Some(name) = qualified_name(node, self.source) else {
            return false;
        };
        // Match the awaited field on its own receiver.
        let Some((receiver, field)) = name.split_once(".awaitable_attrs.") else {
            return false;
        };
        self.binding(receiver)
            .is_some_and(|binding| binding.loaded_relationships.iter().any(|relation| relation == field))
    }
}
