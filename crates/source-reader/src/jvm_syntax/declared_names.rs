//! Indexes the names that each package of a read declares at its top level.

use std::collections::HashMap;

use crate::jvm_syntax::facts::{FactId, JvmFileFacts, NO_FACT};
use crate::jvm_syntax::selected_files::MAXIMUM_CANDIDATE_FILES;

/// Marks a file by its place among the read's files, in path order.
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
    /// Declares a Kotlin extension function or property.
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
    /// Marks the declared type, or the type that holds the top-level declarations of a Kotlin file.
    pub type_id: u32,
}

/// Holds the top-level names of each declared package.
#[derive(Debug, Default)]
pub struct DeclaredNames {
    /// Holds each package's names by the package's name. The root package has no name.
    packages: HashMap<FactId, HashMap<FactId, Vec<DeclaredName>>>,
}

impl DeclaredNames {
    /// Adds what one file declares at its top level. Returns whether a Kotlin file declares a function or a property
    /// there, which a type of their own holds.
    pub fn add_file(
        &mut self,
        file_id: FileId,
        first_type_id: u32,
        file_facts: &JvmFileFacts,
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
        for jvm_type in &file_facts.types {
            if jvm_type.container == NO_FACT && !jvm_type.is_private {
                add_name(jvm_type.name, DeclaredKind::Type, type_id);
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
        for jvm_function in file_functions.filter(|jvm_function| jvm_function.owner == NO_FACT) {
            has_top_level_members = true;
            if !jvm_function.is_private {
                add_name(
                    jvm_function.name,
                    to_member_kind(jvm_function.extension_receiver, DeclaredKind::Function),
                    type_id,
                );
            }
        }
        for jvm_field in file_facts.fields.iter().filter(|jvm_field| jvm_field.owner == NO_FACT) {
            has_top_level_members = true;
            if !jvm_field.is_private {
                add_name(
                    jvm_field.name,
                    to_member_kind(jvm_field.extension_receiver, DeclaredKind::Property),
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

    /// Lists the declarations of a name at the top level of a package.
    pub fn find(&self, package_name: FactId, own_name: FactId) -> &[DeclaredName] {
        self.packages
            .get(&package_name)
            .and_then(|package_names| package_names.get(&own_name))
            .map_or(&[], Vec::as_slice)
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
