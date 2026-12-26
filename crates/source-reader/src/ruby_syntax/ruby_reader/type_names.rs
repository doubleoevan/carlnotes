//! Names the types and the constants that a file declares with the types around them, and marks the types that the file
//! only opens.

use std::borrow::Cow;

use tree_sitter::Node;

use super::names::TOP_LEVEL_SIGN;
use super::{OpenType, RubyReader};
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::ruby_syntax::relation_names::MODULE_SEPARATOR;

/// Marks a type whose body holds nothing but other types. Its file says nothing about the type itself.
pub(crate) const NAME_SPACE_MARK: &str = "only types";

/// Marks a type whose body is empty.
pub(crate) const EMPTY_TYPE_MARK: &str = "no body";

/// Limits the types around the code that the first part of a name is compared with.
const MAXIMUM_COMPARED_TYPES: usize = 64;

impl RubyReader<'_, '_> {
    /// Returns the full name of a type or a constant that the code declares with the types around it.
    pub(super) fn to_full_name(&self, written_name: &str) -> String {
        let scope_name = self.to_scope_name(written_name);
        if let Some(full_name) = scope_name.strip_prefix(TOP_LEVEL_SIGN) {
            return full_name.to_owned();
        }
        match self.open_types.last() {
            Some(open_type) => format!("{}{MODULE_SEPARATOR}{scope_name}", self.full_type_name(open_type)),
            None => scope_name.into_owned(),
        }
    }

    /// Returns the name that a type or a constant has in the innermost type around it, or its full name after `::` if
    /// it does not belong to that type. Ruby looks for the first part of `Fleet::Bike` as for any other constant, and
    /// inside of `module Fleet` that part is the module itself.
    pub(super) fn to_scope_name<'name>(&self, written_name: &'name str) -> Cow<'name, str> {
        let Some((first_part, later_parts)) = written_name.split_once(MODULE_SEPARATOR) else {
            return Cow::Borrowed(written_name);
        };

        // find the innermost type around the code whose name ends with the first part
        let has_name = |open_type: &&OpenType<'_>| open_type.name.rsplit(MODULE_SEPARATOR).next() == Some(first_part);
        let near_types = self.open_types.iter().rev().take(MAXIMUM_COMPARED_TYPES);
        if let Some(named_type) = near_types.into_iter().find(has_name) {
            let outer_name = self.full_type_name(named_type);
            return Cow::Owned(format!("{TOP_LEVEL_SIGN}{outer_name}{MODULE_SEPARATOR}{later_parts}"));
        }

        // find the first part of `class Fleet::BikeTest` around the code at the top level too
        let outermost_type = self.open_types.first();
        let starts_alike =
            outermost_type.is_some_and(|open_type| open_type.name.split(MODULE_SEPARATOR).next() == Some(first_part));
        if starts_alike {
            return Cow::Owned(format!("{TOP_LEVEL_SIGN}{written_name}"));
        }
        Cow::Borrowed(written_name)
    }

    /// Returns the full name of a type around the walk's position.
    fn full_type_name(&self, open_type: &OpenType<'_>) -> &str {
        let type_fact = &self.fact_builder.file_facts.types[open_type.type_id as usize];
        self.fact_builder.name_text(type_fact.name)
    }
}

/// Returns the mark of a type that its body says nothing about, or nothing for any other type.
pub(super) fn to_body_mark(type_node: Node<'_>) -> Option<&'static str> {
    let Some(body_node) = to_field(type_node, RUBY_FIELDS.body) else {
        return Some(EMPTY_TYPE_MARK);
    };

    // list the statements of the body without its comments
    let mut child_cursor = body_node.walk();
    let mut body_children = body_node
        .named_children(&mut child_cursor)
        .filter(|child_node| !child_node.is_extra())
        .peekable();

    // look at the statements up to the first one that is no type
    if body_children.peek().is_none() {
        return Some(EMPTY_TYPE_MARK);
    }
    body_children
        .all(|child_node| matches!(to_ruby_kind(child_node), RubyKind::Class | RubyKind::Module))
        .then_some(NAME_SPACE_MARK)
}
