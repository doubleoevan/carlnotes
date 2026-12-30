//! Finds the types that a Swift file declares inside other types, before the walk of the file starts. Code can name
//! such a type before the file declares it, and the names of two types can hide each other.

use std::collections::HashSet;

use tree_sitter::Node;

use crate::swift_syntax::node_kinds::{SWIFT_FIELDS, SwiftKind, to_swift_kind};
use crate::syntax_tree::to_text;

/// Limits how deep types stand inside types.
const MAXIMUM_TYPE_NESTING: usize = 32;

/// Holds the types that a file declares inside other types.
#[derive(Debug, Default)]
pub(super) struct NestedTypes {
    /// Holds each nested type by the dotted name of the type around it and by its own name.
    type_names: HashSet<(String, String)>,
}

impl NestedTypes {
    /// Reads the declarations of a file. The code of a function can declare a type too, which only that code can name.
    pub(super) fn read(root_node: Node<'_>, source_text: &str) -> Self {
        let mut nested_types = Self::default();
        let mut remaining_name_bytes = source_text.len().saturating_mul(crate::syntax_tree::BUILT_TEXT_RATIO);
        let mut waiting_bodies = vec![(root_node, String::new(), 0)];
        while let Some((body_node, outer_name, nesting_depth)) = waiting_bodies.pop() {
            let mut body_cursor = body_node.walk();
            for member_node in body_node.children(&mut body_cursor) {
                if !matches!(to_swift_kind(member_node), SwiftKind::Type | SwiftKind::Protocol) {
                    // a type alias gives a type of the program a name inside the type
                    if to_swift_kind(member_node) == SwiftKind::TypeAlias
                        && !outer_name.is_empty()
                        && let Some(alias_name) = find_declared_name(member_node, source_text)
                    {
                        // Charge the enclosing name before copying it into the table.
                        let Some(remaining) = remaining_name_bytes.checked_sub(outer_name.len()) else {
                            return nested_types;
                        };
                        remaining_name_bytes = remaining;
                        nested_types.type_names.insert((outer_name.clone(), alias_name));
                    }
                    continue;
                }

                // keep the type under the name of the type around it
                let Some(type_name) = find_declared_name(member_node, source_text) else {
                    continue;
                };
                let full_name = if outer_name.is_empty() {
                    type_name
                } else {
                    // write down the type by the name around it
                    let bytes = 2 * outer_name.len() + type_name.len() + 1;
                    let Some(remaining) = remaining_name_bytes.checked_sub(bytes) else {
                        return nested_types;
                    };
                    remaining_name_bytes = remaining;
                    // Record the qualified type and its parent.
                    let full_name = format!("{outer_name}.{type_name}");
                    nested_types.type_names.insert((outer_name.clone(), type_name));
                    full_name
                };

                // read the types inside this one later
                let type_body = member_node.child_by_field_id(SWIFT_FIELDS.body);
                if let Some(type_body) = type_body.filter(|_| nesting_depth < MAXIMUM_TYPE_NESTING) {
                    waiting_bodies.push((type_body, full_name, nesting_depth + 1));
                }
            }
        }
        nested_types
    }

    /// Says whether the file declares no type inside another one.
    pub(super) fn is_empty(&self) -> bool {
        self.type_names.is_empty()
    }

    /// Finds the innermost type around a position that declares a type of a name, and returns the full name of that
    /// type. The names of the types around the position come from the outside in.
    pub(super) fn find_full_name(&self, outer_types: &[String], type_name: &str) -> Option<String> {
        let innermost_first = outer_types.iter().rev();
        let mut nesting_types = innermost_first.filter(|outer_name| self.has_type(outer_name, type_name));
        let outer_name = nesting_types.next()?;
        Some(format!("{outer_name}.{type_name}"))
    }

    /// Says whether a type declares a type of a name inside it.
    fn has_type(&self, outer_name: &str, type_name: &str) -> bool {
        // a set of pairs of texts can only be asked with texts of its own
        !self.type_names.is_empty() && self.type_names.contains(&(outer_name.to_owned(), type_name.to_owned()))
    }
}

/// Returns the name that a declaration gives a type, without type arguments and spaces.
fn find_declared_name(declaration_node: Node<'_>, source_text: &str) -> Option<String> {
    let name_node = declaration_node.child_by_field_id(SWIFT_FIELDS.name)?;
    let name_text = to_text(name_node, source_text);
    let plain_text = name_text.split('<').next().unwrap_or(name_text);
    Some(plain_text.split_whitespace().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::swift_syntax::parse_swift;
    use crate::syntax_tree::to_tree;

    #[test]
    fn finds_the_types_inside_other_types() {
        let source_text = "struct Shop {\n  enum State { case open }\n  struct Order { struct Line {} }\n  typealias ID = Int\n}\nextension Shop.Order {\n  struct Tax {}\n}\nfunc open() { struct Hidden {} }\n";
        let syntax_root = parse_swift(source_text).unwrap();
        let nested_types = NestedTypes::read(to_tree(&syntax_root).root_node(), source_text);

        // the innermost type around the position comes first
        let outer_types = ["Shop".to_owned(), "Shop.Order".to_owned()];
        let find_name = |type_name: &str| nested_types.find_full_name(&outer_types, type_name);
        assert_eq!(find_name("Line").as_deref(), Some("Shop.Order.Line"));
        assert_eq!(find_name("Tax").as_deref(), Some("Shop.Order.Tax"));

        // a name that the inner type lacks belongs to the outer one
        assert_eq!(find_name("State").as_deref(), Some("Shop.State"));
        assert_eq!(find_name("ID").as_deref(), Some("Shop.ID"));
        assert_eq!(find_name("Hidden"), None);
        assert_eq!(find_name("Shop"), None);
    }
}
