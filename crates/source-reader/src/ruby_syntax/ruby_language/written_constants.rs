//! Reads a constant as the code writes it: with the modules around the code and with its parts.

use super::constant_keys::{MODULE_SEPARATOR, join_constant};
use crate::name_table::{FactId, NO_FACT};
use crate::ruby_syntax::ruby_reader::declared_types::SCOPE_SEPARATOR;
use crate::untyped_languages::link_index::LinkIndex;

/// Holds a constant as the code writes it.
#[derive(Clone, Copy, Debug)]
pub(super) struct WrittenConstant<'name> {
    /// Names the modules that the code around the constant opens, from the outside in.
    pub scopes_text: &'name str,
    /// Holds the constant with the modules that the code writes in front of it.
    pub constant_name: &'name str,
}

impl<'name> WrittenConstant<'name> {
    /// Reads a constant with the modules around the code. A declared type has both in one name.
    pub(super) fn new(link_index: &'name LinkIndex<'_>, constant_name: FactId, namespace_name: FactId) -> Self {
        let constant_text = link_index.name_table.text(constant_name);
        if namespace_name == NO_FACT {
            return Self::from_scoped_text(constant_text);
        }
        Self {
            scopes_text: link_index.name_table.text(namespace_name),
            constant_name: constant_text,
        }
    }

    /// Reads a name that holds the modules around the code in front of the constant.
    pub(super) fn from_scoped_text(scoped_text: &'name str) -> Self {
        let (scopes_text, constant_name) = scoped_text.rsplit_once(SCOPE_SEPARATOR).unwrap_or(("", scoped_text));
        Self {
            scopes_text,
            constant_name,
        }
    }
}

/// Lists the full names of the modules around the code from the outer one to the inner one.
pub(super) fn list_module_names(scopes_text: &str) -> Vec<String> {
    let mut module_names: Vec<String> = Vec::new();
    for scope_name in scopes_text
        .split(SCOPE_SEPARATOR)
        .filter(|scope_name| !scope_name.is_empty())
    {
        // read a name after `::` from the top level
        let module_name = match scope_name.strip_prefix(MODULE_SEPARATOR) {
            Some(full_name) => full_name.to_owned(),
            None => join_constant(module_names.last().map_or("", String::as_str), scope_name),
        };
        module_names.push(module_name);
    }
    module_names
}

/// Splits the first part of a constant from the later ones.
pub(super) fn split_first_part(constant_name: &str) -> (&str, Option<&str>) {
    match constant_name.split_once(MODULE_SEPARATOR) {
        Some((first_part, later_parts)) => (first_part, Some(later_parts)),
        None => (constant_name, None),
    }
}
