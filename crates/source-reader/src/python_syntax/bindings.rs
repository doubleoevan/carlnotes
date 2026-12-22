//! Extract static Python import bindings and scope-local names from the grammar.

use crate::syntax_tree::{list_syntax_children, to_text};
use std::collections::HashSet;
use tree_sitter::Node;

/// A single item in an import statement.
pub struct Import {
    /// Name visible in the importing scope.
    pub local: String,
    /// Dotted module name, including leading dots.
    pub module: String,
    /// Name imported from the module.
    pub member: Option<String>,
    /// Prefix stripped from an unaliased qualified call.
    pub prefix: String,
}

/// Read the names of an import without parsing comments or strings.
pub fn imports(statement: Node<'_>, source: &str) -> Option<Vec<Import>> {
    if !matches!(statement.kind(), "import_statement" | "import_from_statement") {
        return Some(Vec::new());
    }
    // Separate the module from its individually aliased names.
    let module = statement.child_by_field_name("module_name");
    // Reject an oversized shared prefix before expanding a grouped import.
    if module.is_some_and(|node| node.end_byte() - node.start_byte() > 1024) {
        return None;
    }
    let prefix_text = module.map(|node| to_text(node, source).replace(' ', ""));
    let mut items = Vec::new();
    // Keep the shared prefix outside the member loop.
    for item in list_syntax_children(statement) {
        if Some(item) == module || !matches!(item.kind(), "aliased_import" | "dotted_name" | "wildcard_import") {
            continue;
        }
        let name = to_text(item.child_by_field_name("name").unwrap_or(item), source).replace([' ', '\n'], "");
        // Use the visible alias for local resolution.
        let alias = item.child_by_field_name("alias").map(|alias| to_text(alias, source));
        let local = alias
            .unwrap_or_else(|| name.split('.').next().unwrap_or(&name))
            .to_owned();
        let prefix = if alias.is_none() && module.is_none() {
            // Retain dotted names when no alias replaces the prefix.
            name.clone()
        } else {
            local.clone()
        };
        // Preserve relative dots for the project resolver.
        items.push(Import {
            local,
            prefix,
            module: prefix_text.clone().unwrap_or_else(|| name.clone()),
            member: module.map(|_| name),
        });
    }
    Some(items)
}

/// Bound star imports and explicit private exports to a literal list or tuple.
pub fn literal_exports(root: Node<'_>, source: &str) -> Option<HashSet<String>> {
    for statement in list_syntax_children(root) {
        let Some(assignment) = statement.named_child(0) else {
            continue;
        };
        // Accept only a direct assignment to the export list.
        if assignment.kind() != "assignment"
            || !assignment
                .child_by_field_name("left")
                .is_some_and(|left| to_text(left, source) == "__all__")
        {
            continue;
        }
        // Require a static sequence of names.
        let value = assignment.child_by_field_name("right")?;
        if !matches!(value.kind(), "list" | "tuple") {
            return None;
        }
        // Reject expressions and dynamic entries.
        return list_syntax_children(value)
            .into_iter()
            .map(|item| {
                let name = to_text(item, source).trim_matches(['\'', '"']);
                // Keep only literal Python identifiers.
                (item.kind() == "string"
                    && name
                        .chars()
                        .all(|character| character == '_' || character.is_alphanumeric()))
                .then(|| name.to_owned())
            })
            // Discard the entire list if an entry was dynamic.
            .collect();
    }
    None
}
