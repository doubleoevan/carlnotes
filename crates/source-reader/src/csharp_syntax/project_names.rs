//! Holds what the names of C# files need beside the table of declared names: which names can lead to a type at all, and
//! the usings that count in every file of a project.

use std::collections::HashMap;

use crate::csharp_syntax::name_marks::NameMarks;
use crate::name_table::NameTable;
use crate::read_result::build_files::dotnet_build_file_rows::DotnetUsing;
use crate::typed_languages::declared_names::FileId;
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::linked_rules::ListedNames;

/// Marks the own name of a type at the top of a file, or of a type that a rule lists.
pub const TYPE_NAME: u16 = 1;

/// Marks the own name of a type inside another type.
pub const NESTED_TYPE_NAME: u16 = 1 << 1;

/// Marks a name that a using gives to a type or to a namespace.
pub const ALIAS_NAME: u16 = 1 << 2;

/// Marks a namespace or a namespace around one, such as `Acme` for `Acme.Billing`.
pub const NAMESPACE_NAME: u16 = 1 << 3;

/// Marks one name of a namespace, such as `Billing` for `Acme.Billing`.
pub const NAMESPACE_PART: u16 = 1 << 4;

/// Marks a namespace of a type, an extension method or an attribute that a rule lists or a NuGet package ships.
pub const LISTED_NAMESPACE: u16 = 1 << 5;

/// Marks the name of an extension method.
pub const EXTENSION_NAME: u16 = 1 << 6;

/// Marks the own name of a type that a NuGet package ships.
pub const PACKAGE_TYPE_NAME: u16 = 1 << 7;

/// Marks the name of an extension method that a NuGet package ships.
pub const PACKAGE_METHOD_NAME: u16 = 1 << 8;

/// Limits the used namespaces and the given names that count in one file.
const MAXIMUM_USINGS: usize = 256;

/// Limits the types whose static members count in one file. No public file has more than six.
const MAXIMUM_STATIC_USINGS: usize = 32;

/// Holds a using of a namespace or of the static members of a type.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct VisibleUsing {
    /// Names the namespace or the type as the using writes it.
    pub name: FactId,
    /// Marks the other file that holds the using for its whole project. A using of the file itself, of a project file
    /// and of the SDK marks none.
    pub using_file: FileId,
}

/// Holds a name that a using gives to a type or to a namespace.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct UsingAlias {
    /// Holds the given name.
    pub name: FactId,
    /// Names the type or the namespace as the using writes it.
    pub aliased_name: FactId,
    /// Marks the file that holds the using, or nothing for a using of a project file.
    pub alias_file: FileId,
}

/// Lists usings that count in the same code. A repeated using is in the list once.
#[derive(Clone, Debug, Default)]
pub struct UsingList {
    /// Lists the usings of namespaces.
    pub namespaces: Vec<VisibleUsing>,
    /// Lists the usings of the static members of a type.
    pub static_types: Vec<VisibleUsing>,
    /// Lists the given names.
    pub aliases: Vec<UsingAlias>,
}

impl UsingList {
    /// Adds a using of a namespace, or of the static members of a type.
    pub fn add_using(&mut self, visible_using: VisibleUsing, is_static: bool) {
        let (using_list, maximum_count) = if is_static {
            (&mut self.static_types, MAXIMUM_STATIC_USINGS)
        } else {
            (&mut self.namespaces, MAXIMUM_USINGS)
        };

        // keep each name once
        let is_listed_using = using_list
            .iter()
            .any(|listed_using| listed_using.name == visible_using.name);
        if !is_listed_using && using_list.len() < maximum_count {
            using_list.push(visible_using);
        }
    }

    /// Adds a given name. The first using that gives a name counts.
    pub fn add_alias(&mut self, using_alias: UsingAlias) {
        let is_listed_alias = self
            .aliases
            .iter()
            .any(|listed_alias| listed_alias.name == using_alias.name);

        // the first alias of a name counts
        if !is_listed_alias && self.aliases.len() < MAXIMUM_USINGS {
            self.aliases.push(using_alias);
        }
    }

    /// Adds every using of another list.
    pub fn add_using_list(&mut self, other_using_list: &Self) {
        for (other_usings, is_static) in [
            (&other_using_list.namespaces, false),
            (&other_using_list.static_types, true),
        ] {
            for other_using in other_usings {
                self.add_using(*other_using, is_static);
            }
        }

        // add the aliases too
        for other_alias in &other_using_list.aliases {
            self.add_alias(*other_alias);
        }
    }
}

/// Holds the marks of the names of a read's C# files and the usings of each project.
#[derive(Debug, Default)]
pub struct ProjectNames {
    /// Holds what each name can lead to.
    name_marks: NameMarks,
    /// Holds the usings of each project by the index of the project. The files with no project share one list.
    usings_by_project: HashMap<u32, UsingList>,
}

impl ProjectNames {
    /// Starts with the types that the rules list and with the usings of the project files and the SDK.
    /// `project_usings` lists them by the index of each project.
    pub fn new(name_table: &mut NameTable, listed_names: &ListedNames, project_usings: &[Vec<DotnetUsing>]) -> Self {
        let mut project_names = Self::default();

        // mark the types and the namespaces that the rules name
        for (package_name, own_name) in listed_names.list_names() {
            project_names.name_marks.add(own_name, TYPE_NAME);
            project_names.add_listed_namespace(name_table, package_name);
        }
        for namespace_name in listed_names.list_namespaces() {
            project_names.add_listed_namespace(name_table, namespace_name);
        }

        // no file holds these usings, so a name that comes through one adds no reference
        for (project_index, dotnet_usings) in (0..).zip(project_usings) {
            let mut using_list = UsingList::default();
            for dotnet_using in dotnet_usings {
                let used_name = name_table.intern(&dotnet_using.full_name);
                if let Some(alias_text) = &dotnet_using.alias {
                    let alias_name = name_table.intern(alias_text);
                    project_names.name_marks.add(alias_name, ALIAS_NAME);
                    using_list.add_alias(UsingAlias {
                        name: alias_name,
                        aliased_name: used_name,
                        alias_file: NO_FACT,
                    });
                    continue;
                }
                let visible_using = VisibleUsing {
                    name: used_name,
                    using_file: NO_FACT,
                };
                using_list.add_using(visible_using, dotnet_using.is_static);
            }
            project_names.usings_by_project.insert(project_index, using_list);
        }
        project_names
    }

    /// Marks the name of a type or an extension method that a NuGet package ships, together with its namespace.
    pub fn add_package_name(
        &mut self,
        name_table: &mut NameTable,
        (namespace_name, own_name): (FactId, FactId),
        name_mark: u16,
    ) {
        self.name_marks.add(own_name, name_mark);
        self.add_listed_namespace(name_table, namespace_name);
    }

    /// Marks the namespace of something that a rule lists or a package ships.
    fn add_listed_namespace(&mut self, name_table: &mut NameTable, namespace_name: FactId) {
        self.name_marks.add(namespace_name, LISTED_NAMESPACE);
        self.add_namespace(name_table, namespace_name);
    }

    /// Marks a namespace, each namespace around it and each name of it.
    fn add_namespace(&mut self, name_table: &mut NameTable, namespace_name: FactId) {
        // a marked namespace has marked every namespace around it
        let mut current_text = name_table.text(namespace_name).to_owned();
        while !current_text.is_empty() {
            let current_namespace = name_table.intern(&current_text);
            if self.has_mark(current_namespace, NAMESPACE_NAME) {
                break;
            }
            self.name_marks.add(current_namespace, NAMESPACE_NAME);

            // cut the last name off and go on with the namespace around it
            let last_name_start = current_text.rfind('.').map_or(0, |dot_offset| dot_offset + 1);
            let last_name = name_table.intern(current_text.get(last_name_start..).unwrap_or_default());
            self.name_marks.add(last_name, NAMESPACE_PART);
            current_text.truncate(last_name_start.saturating_sub(1));
        }
    }

    /// Adds the names that a file declares and the usings that count in every file of its project. The files arrive in
    /// path order, so the first file that holds a using is the one that a name references.
    pub fn add_file(
        &mut self,
        name_table: &mut NameTable,
        (file_id, project_index): (FileId, u32),
        file_facts: &FileFacts,
    ) {
        for type_fact in &file_facts.types {
            let is_nested = type_fact.container != NO_FACT;
            self.name_marks.add(
                type_fact.name,
                if is_nested {
                    NESTED_TYPE_NAME
                } else {
                    TYPE_NAME
                },
            );
            self.add_namespace(name_table, type_fact.package_name);
        }

        // mark the extension methods and the aliases of the file
        for (extension_name, _) in file_facts.list_extensions() {
            self.name_marks.add(extension_name, EXTENSION_NAME);
        }
        for type_alias in &file_facts.type_aliases {
            self.name_marks.add(type_alias.name, ALIAS_NAME);
        }

        // keep the usings with the word `global` for the whole project
        let global_imports = file_facts.imports.iter().filter(|import_fact| import_fact.is_global);
        for import_fact in global_imports {
            let visible_using = VisibleUsing {
                name: import_fact.name,
                using_file: file_id,
            };
            self.usings_by_project
                .entry(project_index)
                .or_default()
                .add_using(visible_using, import_fact.is_static);
        }

        // an alias of a `global using` counts for the project too
        let global_aliases = file_facts
            .type_aliases
            .iter()
            .filter(|type_alias| !type_alias.is_private);
        for type_alias in global_aliases {
            // add it to the usings of the project
            self.usings_by_project
                .entry(project_index)
                .or_default()
                .add_alias(UsingAlias {
                    name: type_alias.name,
                    aliased_name: file_facts.to_written_name(type_alias.written_type),
                    alias_file: file_id,
                });
        }
    }

    /// Says whether a name has one of some marks.
    pub fn has_mark(&self, name_id: FactId, name_marks: u16) -> bool {
        self.name_marks.has_any_mark(name_id, name_marks)
    }

    /// Returns the usings that count in every file of a project.
    pub fn list_usings(&self, project_index: u32) -> Option<&UsingList> {
        self.usings_by_project.get(&project_index)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes a using of a project file.
    fn to_dotnet_using(full_name: &str, alias_name: Option<&str>) -> DotnetUsing {
        DotnetUsing {
            full_name: full_name.to_owned(),
            alias: alias_name.map(str::to_owned),
            ..DotnetUsing::default()
        }
    }

    #[test]
    fn marks_each_namespace_around_a_namespace() {
        let mut name_table = NameTable::default();
        let mut project_names = ProjectNames::default();
        let billing_name = name_table.intern("Acme.Shop.Billing");
        project_names.add_namespace(&mut name_table, billing_name);

        // expect a mark on the namespace and on each one around it
        for namespace_text in ["Acme", "Acme.Shop", "Acme.Shop.Billing"] {
            let namespace_name = name_table.find(namespace_text).unwrap();
            assert!(
                project_names.has_mark(namespace_name, NAMESPACE_NAME),
                "{namespace_text}"
            );
        }

        // expect a part of a name to be no namespace
        assert!(project_names.has_mark(name_table.find("Shop").unwrap(), NAMESPACE_PART));
        assert!(!project_names.has_mark(name_table.find("Shop").unwrap(), NAMESPACE_NAME));
    }

    #[test]
    fn lists_the_usings_of_a_project_file_once() {
        let mut name_table = NameTable::default();
        let project_usings = vec![vec![
            to_dotnet_using("System.IO", None),
            to_dotnet_using("System.IO", None),
            to_dotnet_using("Acme.Money", Some("Price")),
        ]];
        let project_names = ProjectNames::new(&mut name_table, &ListedNames::default(), &project_usings);

        // a given name is no namespace
        let using_list = project_names.list_usings(0).unwrap();
        assert_eq!(using_list.namespaces.len(), 1);
        assert_eq!(using_list.aliases.len(), 1);
        assert!(project_names.has_mark(name_table.find("Price").unwrap(), ALIAS_NAME));
        assert!(project_names.list_usings(1).is_none());
    }
}
