//! Holds the Java and Kotlin files or the C# files of a read, the names that each package declares, and each declared
//! type with its supertypes and members.

use std::collections::HashMap;

use crate::csharp_syntax::package_members::PackageMembers;
use crate::csharp_syntax::package_types::PackageTypes;
use crate::csharp_syntax::project_names::ProjectNames;
use crate::import_resolver::workspace_builds::{
    FileSite, NO_WORKSPACE, WorkspaceBuilds, is_test_source_set, to_source_set,
};
use crate::jvm_syntax::selected_files::{SelectedFiles, to_stem};
use crate::name_table::NameTable;
use crate::swift_syntax::swift_names::SwiftNames;
use crate::typed_languages::declared_names::{DeclaredNames, FileId};
use crate::typed_languages::facts::{FactId, FileFacts, NO_FACT};
use crate::typed_languages::linked_rules::LinkedRules;
use crate::typed_languages::project_types::{ProjectTypes, TypeMember};
use crate::typed_languages::value_types::ValueType;

/// Ends the name of the class that Java code reaches a Kotlin file's top-level declarations through.
const FACADE_SUFFIX: &str = "Kt";

/// Holds one Java, Kotlin or C# file of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFile<'paths> {
    /// Holds the file's path.
    pub path: &'paths str,
    /// Marks the file's reading among the read's readings.
    pub reading_index: usize,
    /// Marks the first of the file's declared types among every type.
    pub first_type_id: u32,
    /// Marks the type that holds a Kotlin file's top-level functions and properties.
    pub facade_type: u32,
    /// Says whether the file declares a type alias.
    pub has_type_aliases: bool,
    /// Holds the file's workspace and source set.
    pub file_site: FileSite,
}

/// Holds an extension function or property with the type that it extends.
#[derive(Clone, Copy, Debug)]
pub struct ExtensionReceiver {
    /// Holds the extended type, or no type for one that the read cannot settle.
    pub receiver_type: ValueType,
    /// Holds the extension itself.
    pub type_member: TypeMember,
}

/// Holds every Java and Kotlin file or every C# file of a read and what the files declare.
#[derive(Debug)]
pub struct LinkIndex<'paths> {
    /// Holds each name of the files once.
    pub name_table: NameTable,
    /// Holds the rule lists with the index of each name.
    pub linked_rules: LinkedRules,
    /// Holds the selected Java and Kotlin paths, in and outside the read.
    pub selected_files: SelectedFiles<'paths>,
    /// Chooses among the files that declare one name.
    pub workspace_builds: &'paths WorkspaceBuilds,
    /// Lists the files of the read in path order.
    pub linked_files: Vec<LinkedFile<'paths>>,
    /// Counts the files of the read that the selected sources count. A Kotlin script is left out.
    source_file_count: usize,
    /// Holds the usings of each .NET project and the names that can lead a C# file to a type.
    pub project_names: ProjectNames,
    /// Holds the NuGet packages of the types and the extension methods that the C# files name. Only a Tech Stack read
    /// fills it.
    pub package_types: PackageTypes,
    /// Holds what the members of package types return and give to lambdas. Only a Tech Stack read fills it.
    pub package_members: PackageMembers,
    /// Holds the modules of the Swift files and what their extensions add to other types.
    pub swift_names: SwiftNames<'paths>,
    /// Finds a file of the read by its path.
    file_ids: HashMap<&'paths str, FileId>,
    /// Holds the first and the last file of each workspace, by the workspace's index.
    workspace_files: Vec<Option<(FileId, FileId)>>,
    /// Holds the top-level names of each package.
    pub declared_names: DeclaredNames,
    /// Holds every declared type.
    pub project_types: ProjectTypes,
    /// Holds the full name of each C# type of the read that a rule lists. A repository can hold a listed package as
    /// source.
    pub listed_types: HashMap<u32, FactId>,
    /// Holds the namespace of each C# type of the read that stands beside listed extension methods.
    pub listed_namespaces: HashMap<u32, FactId>,
    /// Holds the type that each Kotlin type alias and each alias of a C# using stands for, by the alias's file and
    /// name.
    pub aliased_types: HashMap<(FileId, FactId), ValueType>,
    /// Holds the types that the extensions of one name extend, by the type that holds them and the name. A Kotlin
    /// file's top-level type or a C# static class holds them.
    pub extension_receivers: HashMap<(u32, FactId), Vec<ExtensionReceiver>>,
}

impl<'paths> LinkIndex<'paths> {
    /// Starts an index with no file.
    pub fn new(
        name_table: NameTable,
        linked_rules: LinkedRules,
        selected_files: SelectedFiles<'paths>,
        workspace_builds: &'paths WorkspaceBuilds,
    ) -> Self {
        Self {
            name_table,
            linked_rules,
            selected_files,
            workspace_builds,
            linked_files: Vec::new(),
            source_file_count: 0,
            project_names: ProjectNames::default(),
            package_types: PackageTypes::default(),
            package_members: PackageMembers::default(),
            swift_names: SwiftNames::default(),
            file_ids: HashMap::new(),
            workspace_files: Vec::new(),
            declared_names: DeclaredNames::default(),
            project_types: ProjectTypes::default(),
            listed_types: HashMap::new(),
            listed_namespaces: HashMap::new(),
            aliased_types: HashMap::new(),
            extension_receivers: HashMap::new(),
        }
    }

    /// Adds a file's types and top-level names. The files arrive in path order.
    pub fn add_file(&mut self, path: &'paths str, reading_index: usize, file_facts: &FileFacts) {
        let Ok(file_id) = FileId::try_from(self.linked_files.len()) else {
            return;
        };

        // name the class that Java code reaches a Kotlin file's top-level declarations through
        let facade_names: Vec<FactId> = if !file_facts.is_kotlin() {
            Vec::new()
        } else if file_facts.facade_name == NO_FACT {
            vec![self.name_table.intern(&to_facade_name(path))]
        } else {
            vec![file_facts.facade_name]
        };

        // add the types that the file declares
        let first_type_id = self.project_types.add_file(file_id, file_facts);

        // add the top-level names. a C# file declares nothing outside its types
        let is_csharp = file_facts.is_csharp();
        let declared_names = &mut self.declared_names;
        let has_top_level_members = if is_csharp {
            declared_names.add_csharp_file(file_id, first_type_id, file_facts);
            false
        } else if file_facts.is_swift() {
            // a file declares its names in each of its modules
            let own_modules =
                self.swift_names
                    .add_file(&mut self.name_table, (path, file_id, first_type_id), file_facts);
            declared_names.add_swift_file(file_id, first_type_id, file_facts, &own_modules)
        } else {
            declared_names.add_file(file_id, first_type_id, file_facts, &facade_names)
        };

        // the type after a Kotlin file's own types holds its top level
        let facade_type = if has_top_level_members {
            self.project_types.add_facade(file_id)
        } else {
            NO_FACT
        };

        // index the file by its path. the count of source files leaves out a Kotlin script
        self.file_ids.insert(path, file_id);
        self.source_file_count += usize::from(!path.ends_with(".kts"));

        // settle where the file sits in the build once. every lookup of a name compares the sites of files
        let file_site = if is_csharp {
            self.site_of_csharp_path(path)
        } else {
            self.site_of_new_path(path)
        };
        self.add_workspace_file(file_site.workspace_id, file_id);

        // join the parts of a partial type and keep the usings that count in the whole project
        if is_csharp {
            let workspace_id = file_site.workspace_id;
            self.project_types.join_parts(workspace_id, first_type_id, file_facts);
            self.project_names
                .add_file(&mut self.name_table, (file_id, workspace_id), file_facts);
            self.add_listed_types(first_type_id, file_facts);
        }

        // the map records the construction of a generic type under its plain name
        for type_fact in file_facts.types.iter().filter(|_| is_csharp) {
            if let Some(name_without_type_count) =
                to_name_without_type_count(self.name_table.text(type_fact.name)).map(str::to_owned)
            {
                self.name_table.intern(&name_without_type_count);
            }
        }
        self.linked_files.push(LinkedFile {
            path,
            reading_index,
            first_type_id,
            facade_type,
            has_type_aliases: !file_facts.type_aliases.is_empty(),
            file_site,
        });
    }

    /// Adds each type of a C# file that a rule lists, and each one whose namespace holds listed extension methods.
    fn add_listed_types(&mut self, first_type_id: u32, file_facts: &FileFacts) {
        let listed_names = &self.linked_rules.listed_names;
        for (type_id, type_fact) in (first_type_id..).zip(&file_facts.types) {
            // pass over a type inside another type, because no rule lists one
            if type_fact.container != NO_FACT {
                continue;
            }

            // keep the listed name of the type, and its namespace if the namespace has listed extension methods
            if let Some(full_name) = listed_names.find(type_fact.package_name, type_fact.name) {
                self.listed_types.insert(type_id, full_name);
            }
            if listed_names.has_namespace(type_fact.package_name) {
                self.listed_namespaces.insert(type_id, type_fact.package_name);
            }
        }
    }

    /// Returns the project of a C# file. A .NET project has no source sets.
    fn site_of_csharp_path(&self, file_path: &str) -> FileSite {
        FileSite {
            workspace_id: self.workspace_builds.find_workspace(file_path),
            source_set: NO_FACT,
            is_test: false,
        }
    }

    /// Returns where a path sits in the build, and gives the name of its source set a mark.
    fn site_of_new_path(&mut self, path: &str) -> FileSite {
        let source_set = to_source_set(path);
        FileSite {
            workspace_id: self.workspace_builds.find_workspace(path),
            source_set: self.name_table.intern(source_set),
            is_test: is_test_source_set(source_set),
        }
    }

    /// Returns where a selected path outside the read sits in the build.
    pub fn site_of_path(&self, path: &str) -> FileSite {
        let source_set = to_source_set(path);
        FileSite {
            workspace_id: self.workspace_builds.find_workspace(path),
            source_set: self.name_table.find(source_set).unwrap_or(NO_FACT),
            is_test: is_test_source_set(source_set),
        }
    }

    /// Widens a workspace's run of files to a file. The files arrive in path order.
    fn add_workspace_file(&mut self, workspace_id: u32, file_id: FileId) {
        if workspace_id == NO_WORKSPACE {
            return;
        }

        // make room for the workspace
        let workspace_index = workspace_id as usize;
        if self.workspace_files.len() <= workspace_index {
            self.workspace_files.resize(workspace_index + 1, None);
        }

        // keep the workspace's first file and end its run at the new file
        if let Some(workspace_files) = self.workspace_files.get_mut(workspace_index) {
            let first_file = workspace_files.map_or(file_id, |(first_file, _)| first_file);
            *workspace_files = Some((first_file, file_id));
        }
    }

    /// Returns the first and the last file of a workspace. Files of other workspaces can sit between them.
    pub fn list_workspace_files(&self, workspace_id: u32) -> Option<(FileId, FileId)> {
        self.workspace_files.get(workspace_id as usize).copied().flatten()
    }

    /// Returns the name that code calls to construct a type. The name of a generic C# type leaves the number of its
    /// type parameters out.
    pub fn to_called_name(&self, type_name: FactId) -> FactId {
        let name_without_type_count = to_name_without_type_count(self.name_table.text(type_name));
        name_without_type_count
            .and_then(|name_without_type_count| self.name_table.find(name_without_type_count))
            .unwrap_or(type_name)
    }

    /// Returns where a file of the read sits in the build.
    pub fn file_site(&self, file_id: FileId) -> FileSite {
        self.linked_file(file_id).map_or(
            FileSite {
                workspace_id: NO_WORKSPACE,
                source_set: NO_FACT,
                is_test: false,
            },
            |linked_file| linked_file.file_site,
        )
    }

    /// Says whether the read holds every selected Java and Kotlin file.
    pub fn is_whole_read(&self) -> bool {
        self.source_file_count >= self.selected_files.len()
    }

    /// Finds a file of the read by its path.
    pub fn find_file(&self, path: &str) -> Option<FileId> {
        self.file_ids.get(path).copied()
    }

    /// Returns a file of the read.
    pub fn linked_file(&self, file_id: FileId) -> Option<&LinkedFile<'paths>> {
        self.linked_files.get(file_id as usize)
    }

    /// Returns the path of a file of the read, or no text for a missing file.
    pub fn path(&self, file_id: FileId) -> &'paths str {
        self.linked_file(file_id).map_or("", |linked_file| linked_file.path)
    }

    /// Returns the path of the file that declares a type.
    pub fn type_path(&self, type_id: u32) -> &'paths str {
        self.project_types
            .get(type_id)
            .map_or("", |project_type| self.path(project_type.file_id))
    }
}

/// Returns the name of a generic C# type without the number of its type parameters, such as `Page` for ``Page`1``.
pub fn to_name_without_type_count(type_text: &str) -> Option<&str> {
    let (name_without_type_count, type_count) = type_text.split_once('`')?;
    let is_type_count = !type_count.is_empty() && type_count.bytes().all(|count_digit| count_digit.is_ascii_digit());
    is_type_count.then_some(name_without_type_count)
}

/// Returns the default name of the class that holds a Kotlin file's top-level declarations, such as `OrderMappersKt`
/// for `OrderMappers.kt`. The compiler writes `_` for a character that is no letter or digit and before a first digit.
fn to_facade_name(path: &str) -> String {
    let is_replaced = |character: char| !character.is_alphabetic() && !character.is_ascii_digit();
    let class_name = to_stem(path).replace(is_replaced, "_");

    // start the name with a capital letter or with `_`
    let mut name_characters = class_name.chars();
    match name_characters.next() {
        Some(first_character) if !first_character.is_ascii_digit() => {
            let first_letter = first_character.to_uppercase();
            format!("{first_letter}{}{FACADE_SUFFIX}", name_characters.as_str())
        }
        _ => format!("_{class_name}{FACADE_SUFFIX}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_class_of_a_kotlin_files_top_level() {
        for (file_name, facade_name) in [
            ("OrderMappers.kt", "OrderMappersKt"),
            ("routes.kt", "RoutesKt"),
            ("order-mappers.kt", "Order_mappersKt"),
            ("Platform.jvm.kt", "Platform_jvmKt"),
            ("2024Report.kt", "_2024ReportKt"),
        ] {
            assert_eq!(
                to_facade_name(&format!("src/main/kotlin/com/acme/{file_name}")),
                facade_name
            );
        }
    }
}
