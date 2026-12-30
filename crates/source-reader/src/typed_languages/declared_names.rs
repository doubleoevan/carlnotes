//! Indexes the names that each package of a read declares at its top level.

use std::collections::HashMap;

use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT, to_fact_id};

/// Limits the files that one name with several candidates references.
pub const MAXIMUM_CANDIDATE_FILES: usize = 8;

/// Marks a file by its index among the read's files, in path order.
pub type FileId = u32;

/// Says what a top-level name declares.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DeclaredKind {
    /// Declares a class, an interface, an enum or an object.
    Type,
    /// Declares a Kotlin type alias.
    TypeAlias,
    /// Declares a Kotlin top-level function.
    Function,
    /// Declares a Kotlin top-level property.
    Property,
    /// Declares a Kotlin extension function or property, or a C# extension method.
    Extension,
    /// Names the class that Java code reaches a Kotlin file's top-level declarations through.
    Facade,
}

/// Holds one top-level declaration of a name.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DeclaredName {
    /// Marks the declaring file.
    pub file_id: FileId,
    /// Says what the name declares.
    pub kind: DeclaredKind,
    /// Marks the declared type, the type that holds the top-level declarations of a Kotlin file, or the static class of
    /// a C# extension method.
    pub type_id: u32,
}

/// Holds the declarations of one package by their names, in the order of the files.
pub type PackageNames = HashMap<FactId, Vec<DeclaredName>>;

/// Holds the top-level names of each declared package.
#[derive(Debug, Default)]
pub struct DeclaredNames {
    /// Holds each package's names by the package's name. The root package has no name.
    packages: HashMap<FactId, PackageNames>,
}

impl DeclaredNames {
    /// Adds what one file declares at its top level. Returns whether a Kotlin file declares a function or a property
    /// there, which a type of their own holds.
    pub fn add_file(
        &mut self,
        file_id: FileId,
        first_type_id: u32,
        file_facts: &FileFacts,
        facade_names: &[FactId],
    ) -> bool {
        let package_names = self.packages.entry(file_facts.package_name).or_default();
        let mut add_name = |own_name: FactId, declared_kind: DeclaredKind, type_id: u32| {
            let declared_names = package_names.entry(own_name).or_default();

            // keep the first of a function's overloads and of the types that a file gives one name
            let is_declared_again = declared_names
                .last()
                .is_some_and(|last_name| last_name.file_id == file_id && last_name.kind == declared_kind);
            if own_name != NO_FACT && !is_declared_again {
                declared_names.push(DeclaredName {
                    file_id,
                    kind: declared_kind,
                    type_id,
                });
            }
        };

        // add the types that other files can name. a private top-level type stays in its file
        let mut type_id = first_type_id;
        for type_fact in &file_facts.types {
            if type_fact.container == NO_FACT && !type_fact.is_private {
                add_name(type_fact.name, DeclaredKind::Type, type_id);
            }
            type_id += 1;
        }

        // add the type aliases that other files can name
        for type_alias in file_facts
            .type_aliases
            .iter()
            .filter(|type_alias| !type_alias.is_private)
        {
            add_name(type_alias.name, DeclaredKind::TypeAlias, type_id);
        }

        // add a Kotlin file's top-level functions and properties. the type after the file's own types holds them
        let mut has_top_level_members = false;
        let file_functions = file_facts.functions.iter();
        for function_fact in file_functions.filter(|function_fact| function_fact.owner == NO_FACT) {
            has_top_level_members = true;
            if !function_fact.is_private {
                add_name(
                    function_fact.name,
                    to_member_kind(function_fact.extension_receiver, DeclaredKind::Function),
                    type_id,
                );
            }
        }

        // a property outside every type counts the same way
        let file_fields = file_facts.fields.iter();
        for field_fact in file_fields.filter(|field_fact| field_fact.owner == NO_FACT) {
            has_top_level_members = true;
            if !field_fact.is_private {
                add_name(
                    field_fact.name,
                    to_member_kind(field_fact.extension_receiver, DeclaredKind::Property),
                    type_id,
                );
            }
        }

        // add the names that Java code calls the top-level declarations through
        if has_top_level_members {
            for facade_name in facade_names {
                add_name(*facade_name, DeclaredKind::Facade, type_id);
            }
        }
        has_top_level_members
    }

    /// Adds the types and the extension methods of a C# file. Each type has a namespace of its own, and an extension
    /// method counts in the namespace of its static class.
    pub fn add_csharp_file(&mut self, file_id: FileId, first_type_id: u32, file_facts: &FileFacts) {
        let mut add_name = |package_name: FactId, own_name: FactId, declared_name: DeclaredName| {
            let package_names = self.packages.entry(package_name).or_default();
            let declared_names = package_names.entry(own_name).or_default();
            if declared_names.last() != Some(&declared_name) {
                declared_names.push(declared_name);
            }
        };

        // add the types that other files can name. a `file` type stays in its file
        for (type_id, type_fact) in (first_type_id..).zip(&file_facts.types) {
            if type_fact.container == NO_FACT && !type_fact.is_private {
                add_name(
                    type_fact.package_name,
                    type_fact.name,
                    DeclaredName {
                        file_id,
                        kind: DeclaredKind::Type,
                        type_id,
                    },
                );
            }
        }

        // add each extension method and extension property once for its static class
        for (extension_name, owner_id) in file_facts.list_extensions() {
            if let Some(owner_fact) = file_facts.types.get(owner_id as usize) {
                add_name(
                    owner_fact.package_name,
                    extension_name,
                    DeclaredName {
                        file_id,
                        kind: DeclaredKind::Extension,
                        type_id: first_type_id.saturating_add(owner_id),
                    },
                );
            }
        }
    }

    /// Adds what a Swift file declares at its top level to each module of the file. Returns whether the file declares a
    /// function or a variable there, which a type of their own holds.
    pub fn add_swift_file(
        &mut self,
        file_id: FileId,
        first_type_id: u32,
        file_facts: &FileFacts,
        own_modules: &[FactId],
    ) -> bool {
        // list the types that other files can name. an extension declares no name of its own
        let mut added_names: Vec<(FactId, DeclaredName)> = Vec::new();
        let mut add_name = |own_name: FactId, declared_kind: DeclaredKind, type_id: u32| {
            let declared_name = DeclaredName {
                file_id,
                kind: declared_kind,
                type_id,
            };
            added_names.push((own_name, declared_name));
        };
        for (type_id, type_fact) in (first_type_id..).zip(&file_facts.types) {
            if type_fact.container == NO_FACT && !type_fact.is_private && !type_fact.is_partial {
                add_name(type_fact.name, DeclaredKind::Type, type_id);
            }
        }

        // the type after the file's own types holds the functions and the variables
        let top_level_type = first_type_id.saturating_add(to_fact_id(file_facts.types.len()));
        let type_aliases = file_facts.type_aliases.iter();
        for type_alias in type_aliases.filter(|type_alias| !type_alias.is_private) {
            add_name(type_alias.name, DeclaredKind::TypeAlias, top_level_type);
        }

        // only a function outside every type is a name of the module
        let file_functions = file_facts.functions.iter();
        for function_fact in file_functions.filter(|function_fact| function_fact.owner == NO_FACT) {
            if !function_fact.is_private && !function_fact.is_local {
                add_name(function_fact.name, DeclaredKind::Function, top_level_type);
            }
        }

        // and so is only such a variable
        let file_fields = file_facts.fields.iter();
        for field_fact in file_fields.filter(|field_fact| field_fact.owner == NO_FACT) {
            if !field_fact.is_private {
                add_name(field_fact.name, DeclaredKind::Property, top_level_type);
            }
        }

        // add each name once to each module. functions with one name are one entry
        for own_module in own_modules {
            let module_names = self.packages.entry(*own_module).or_default();
            for (own_name, declared_name) in &added_names {
                let declared_names = module_names.entry(*own_name).or_default();

                // a name that stands for several functions of the file counts once
                if *own_name != NO_FACT && declared_names.last() != Some(declared_name) {
                    declared_names.push(*declared_name);
                }
            }
        }

        // say whether the file has a top level of its own
        file_facts
            .functions
            .iter()
            .any(|function_fact| function_fact.owner == NO_FACT)
            || file_facts.fields.iter().any(|field_fact| field_fact.owner == NO_FACT)
    }

    /// Lists the declarations of a name at the top level of a package.
    pub fn find(&self, package_name: FactId, own_name: FactId) -> &[DeclaredName] {
        self.find_package(package_name)
            .and_then(|package_names| package_names.get(&own_name))
            .map_or(&[], Vec::as_slice)
    }

    /// Returns what the files of the read declare in a package.
    pub fn find_package(&self, package_name: FactId) -> Option<&PackageNames> {
        self.packages.get(&package_name)
    }

    /// Says whether a file of the read declares a package.
    pub fn has_package(&self, package_name: FactId) -> bool {
        self.packages.contains_key(&package_name)
    }
}

/// Lists the files of a name's declarations, each file once and at most the limit of one name.
pub fn list_declaring_files<'names>(declared_names: impl IntoIterator<Item = &'names DeclaredName>) -> Vec<FileId> {
    let mut declaring_files: Vec<FileId> = Vec::new();
    for declared_name in declared_names {
        if declaring_files.len() == MAXIMUM_CANDIDATE_FILES {
            break;
        }

        // keep a file that is not in the list yet
        if !declaring_files.contains(&declared_name.file_id) {
            declaring_files.push(declared_name.file_id);
        }
    }
    declaring_files
}

/// Returns the kind of a top-level function or property. One with a receiver type is an extension.
fn to_member_kind(extension_receiver: FactId, plain_kind: DeclaredKind) -> DeclaredKind {
    if extension_receiver == NO_FACT {
        plain_kind
    } else {
        DeclaredKind::Extension
    }
}
