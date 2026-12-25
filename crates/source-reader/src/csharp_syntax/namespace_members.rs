//! Holds the extension methods and the attributes of packages that a rule file lists. Neither has its type before its
//! name, so one counts only in a file that sees its namespace.

use std::collections::HashMap;

use serde::Deserialize;

use crate::csharp_syntax::ATTRIBUTE_ENDING;
use crate::linked_checks::NameSet;
use crate::name_table::{FactId, NameTable};
use crate::typed_languages::file_scope::FileScope;
use crate::typed_languages::linked_rules::ListedNames;

/// Names a namespace with extension methods and the types that they extend.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExtensionOperations {
    /// Names the namespace that a using has to bring in.
    pub namespace: String,
    /// Lists the extended types.
    pub types: Vec<String>,
    /// Lists the methods.
    pub operations: Vec<String>,
}

/// Holds the members that a rule file lists by their namespace.
#[derive(Debug, Default)]
pub struct NamespaceMembers {
    /// Finds the types that an extension method extends by its namespace and its name. An attribute extends none.
    extended_types: HashMap<(FactId, FactId), NameSet>,
    /// Holds every name, to rule out most calls with one lookup.
    member_names: NameSet,
}

impl NamespaceMembers {
    /// Gives a list of extension methods their indexes.
    pub fn of_extensions(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        extension_operations: &[ExtensionOperations],
    ) -> Self {
        let mut namespace_members = Self::default();
        for listed_extension in extension_operations {
            let namespace_name = listed_names.add_namespace(name_table, &listed_extension.namespace);
            let extended_types = listed_names.add_names(name_table, &listed_extension.types);
            // add each operation of the namespace
            for operation_name in &listed_extension.operations {
                let member_name = name_table.intern(operation_name);
                namespace_members.add_member((namespace_name, member_name), &extended_types);
            }
        }
        namespace_members
    }

    /// Gives a list of attribute classes their indexes. The code names an attribute without the ending of its class.
    pub fn of_attributes(
        listed_names: &mut ListedNames,
        name_table: &mut NameTable,
        attribute_types: &[String],
    ) -> Self {
        let mut namespace_members = Self::default();

        // name each attribute as the code does, without its ending
        for attribute_type in attribute_types {
            let (namespace_text, class_name) = attribute_type.rsplit_once('.').unwrap_or(("", attribute_type));
            let namespace_name = listed_names.add_namespace(name_table, namespace_text);
            let member_name = name_table.intern(class_name.strip_suffix(ATTRIBUTE_ENDING).unwrap_or(class_name));
            namespace_members.add_member((namespace_name, member_name), &NameSet::default());
        }
        namespace_members
    }

    /// Adds a member by its namespace and its name.
    fn add_member(&mut self, (namespace_name, member_name): (FactId, FactId), extended_types: &NameSet) {
        self.member_names.insert(member_name);
        self.extended_types
            .entry((namespace_name, member_name))
            .or_default()
            .extend(extended_types);
    }

    /// Says whether some namespace has a member of this name.
    pub fn has_name(&self, member_name: FactId) -> bool {
        self.member_names.contains(&member_name)
    }

    /// Lists the types that the members of a name extend in one namespace.
    pub fn find_in_namespace(&self, namespace_name: FactId, member_name: FactId) -> Option<&NameSet> {
        self.extended_types.get(&(namespace_name, member_name))
    }

    /// Lists the types that the members of a name extend, for each namespace with such a member that a file sees.
    pub fn list_visible<'members>(
        &'members self,
        file_scope: &'members FileScope<'_, '_>,
        member_name: FactId,
    ) -> impl Iterator<Item = &'members NameSet> {
        let name_scopes = file_scope.visible_names.name_scopes.iter();
        name_scopes
            .take_while(move |_| self.has_name(member_name))
            .flat_map(|name_scope| &name_scope.namespaces)
            .filter_map(move |visible_namespace| self.find_in_namespace(visible_namespace.name, member_name))
    }
}
