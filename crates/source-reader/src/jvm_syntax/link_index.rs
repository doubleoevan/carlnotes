//! Holds the Java and Kotlin files of a read, the names that each package declares, and each declared type with its
//! supertypes and members.

use std::collections::HashMap;

use crate::import_resolver::jvm_builds::{FileSite, JvmBuilds, NO_WORKSPACE, is_test_source_set, to_source_set};
use crate::jvm_syntax::declared_names::{DeclaredNames, FileId};
use crate::jvm_syntax::facts::{FactId, JvmFileFacts, NO_FACT};
use crate::jvm_syntax::linked_rules::LinkedRules;
use crate::jvm_syntax::names::NameTable;
use crate::jvm_syntax::project_types::ProjectTypes;
use crate::jvm_syntax::selected_files::{SelectedFiles, to_stem};
use crate::jvm_syntax::value_types::{TypeRef, ValueType};

/// Ends the name of the class that Java code reaches a Kotlin file's top-level declarations through.
const FACADE_SUFFIX: &str = "Kt";

/// Holds one Java or Kotlin file of the read.
#[derive(Clone, Copy, Debug)]
pub struct LinkedFile<'paths> {
    /// Holds the file's path.
    pub path: &'paths str,
    /// Marks the file's reading among the read's readings.
    pub reading_place: usize,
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
    /// Names the extended type, or no type for one that the read cannot settle.
    pub receiver_type: TypeRef,
}

/// Holds every Java and Kotlin file of a read and what the files declare.
#[derive(Debug)]
pub struct LinkIndex<'paths> {
    /// Holds each name of the files once.
    pub name_table: NameTable,
    /// Holds the rule lists with the place of each name.
    pub linked_rules: LinkedRules,
    /// Holds the selected Java and Kotlin paths, in and outside the read.
    pub selected_files: SelectedFiles<'paths>,
    /// Chooses among the files that declare one name.
    pub jvm_builds: &'paths JvmBuilds,
    /// Lists the files of the read in path order.
    pub linked_files: Vec<LinkedFile<'paths>>,
    /// Counts the files of the read that the selected sources count. A Kotlin script is left out.
    source_file_count: usize,
    /// Finds a file of the read by its path.
    file_ids: HashMap<&'paths str, FileId>,
    /// Holds the first and the last file of each workspace, by the workspace's place.
    workspace_files: Vec<Option<(FileId, FileId)>>,
    /// Holds the top-level names of each package.
    pub declared_names: DeclaredNames,
    /// Holds every declared type.
    pub project_types: ProjectTypes,
    /// Holds the type that each Kotlin type alias stands for, by the alias's file and name.
    pub aliased_types: HashMap<(FileId, FactId), ValueType>,
    /// Holds the types that the extensions of one name in one file extend, by the file's top-level type and the name.
    pub extension_receivers: HashMap<(u32, FactId), Vec<ExtensionReceiver>>,
}

impl<'paths> LinkIndex<'paths> {
    /// Starts an index with no file.
    pub fn new(
        name_table: NameTable,
        linked_rules: LinkedRules,
        selected_files: SelectedFiles<'paths>,
        jvm_builds: &'paths JvmBuilds,
    ) -> Self {
        Self {
            name_table,
            linked_rules,
            selected_files,
            jvm_builds,
            linked_files: Vec::new(),
            source_file_count: 0,
            file_ids: HashMap::new(),
            workspace_files: Vec::new(),
            declared_names: DeclaredNames::default(),
            project_types: ProjectTypes::default(),
            aliased_types: HashMap::new(),
            extension_receivers: HashMap::new(),
        }
    }

    /// Adds a file's types and top-level names. The files arrive in path order.
    pub fn add_file(&mut self, path: &'paths str, reading_place: usize, file_facts: &JvmFileFacts) {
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

        // add the types, then the top-level names
        let first_type_id = self.project_types.add_file(file_id, file_facts);
        let has_top_level_members = self
            .declared_names
            .add_file(file_id, first_type_id, file_facts, &facade_names);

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
        let file_site = self.site_of_new_path(path);
        self.add_workspace_file(file_site.workspace_id, file_id);
        self.linked_files.push(LinkedFile {
            path,
            reading_place,
            first_type_id,
            facade_type,
            has_type_aliases: !file_facts.type_aliases.is_empty(),
            file_site,
        });
    }

    /// Returns where a path sits in the build, and gives the name of its source set a mark.
    fn site_of_new_path(&mut self, path: &str) -> FileSite {
        let source_set = to_source_set(path);
        FileSite {
            workspace_id: self.jvm_builds.find_workspace(path),
            source_set: self.name_table.intern(source_set),
            is_test: is_test_source_set(source_set),
        }
    }

    /// Returns where a selected path outside the read sits in the build.
    pub fn site_of_path(&self, path: &str) -> FileSite {
        let source_set = to_source_set(path);
        FileSite {
            workspace_id: self.jvm_builds.find_workspace(path),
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
        let workspace_place = workspace_id as usize;
        if self.workspace_files.len() <= workspace_place {
            self.workspace_files.resize(workspace_place + 1, None);
        }

        // keep the workspace's first file and end its run at the new file
        if let Some(workspace_files) = self.workspace_files.get_mut(workspace_place) {
            let first_file = workspace_files.map_or(file_id, |(first_file, _)| first_file);
            *workspace_files = Some((first_file, file_id));
        }
    }

    /// Returns the first and the last file of a workspace. Files of other workspaces can sit between them.
    pub fn list_workspace_files(&self, workspace_id: u32) -> Option<(FileId, FileId)> {
        self.workspace_files.get(workspace_id as usize).copied().flatten()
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
