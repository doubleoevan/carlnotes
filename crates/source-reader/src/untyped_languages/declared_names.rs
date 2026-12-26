//! Finds the declarations of a name in the files of a read. A file's own project decides first, then the projects that
//! it requires, and then every other project.

use crate::import_resolver::linked_projects::{LinkedProjects, MAXIMUM_CLASS_FILES};
use crate::name_table::{FactId, NO_FACT};

/// Limits the declarations that a search over every project reads.
const MAXIMUM_READ_DECLARATIONS: usize = 64;

/// Marks a file of the read by its index in the path order.
pub type FileId = u32;

/// Holds one declaration of a name. The declarations sort by the name, the project, the file and the index.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct NameDeclaration {
    /// Holds the name.
    name: FactId,
    /// Marks the project of the file.
    project_id: u32,
    /// Marks the file.
    file_id: FileId,
    /// Marks the declared item in its own list. The index of an alias is the name of the class behind it.
    item_index: u32,
}

/// Holds the declared names of one kind, such as the names of the classes.
#[derive(Clone, Debug, Default)]
pub struct DeclaredNames {
    /// Lists the declarations in order.
    name_declarations: Vec<NameDeclaration>,
}

impl DeclaredNames {
    /// Adds the declaration of a name.
    pub fn add_declaration(&mut self, declared_name: FactId, project_id: u32, file_id: FileId, item_index: u32) {
        if declared_name != NO_FACT {
            self.name_declarations.push(NameDeclaration {
                name: declared_name,
                project_id,
                file_id,
                item_index,
            });
        }
    }

    /// Sorts the names once every file is added and keeps the first declaration of each name in a file.
    pub fn sort_declarations(&mut self) {
        self.name_declarations.sort_unstable();
        self.name_declarations.dedup_by_key(|name_declaration| {
            (
                name_declaration.name,
                name_declaration.project_id,
                name_declaration.file_id,
            )
        });
        self.name_declarations.shrink_to_fit();
    }

    /// Lists the declarations of a name in the project, or else in the projects that it requires, or else in any other
    /// one. Each file gives its first declaration, up to the limit of files.
    pub fn find_declarations(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<u32> {
        let found_declarations = self.find_declarations_with_files(linked_projects, project_id, declared_name);
        found_declarations
            .into_iter()
            .map(|(_, item_index)| item_index)
            .collect()
    }

    /// Lists the same declarations, each with its file.
    pub fn find_declarations_with_files(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<(FileId, u32)> {
        let seen_declarations = self.find_seen_declarations_with_files(linked_projects, project_id, declared_name);
        if !seen_declarations.is_empty() {
            return seen_declarations;
        }

        // list the declarations of every other project last
        list_declarations_by_file(self.list_declarations(declared_name))
    }

    /// Lists the declarations of a name in the project, or else in the projects that it requires.
    pub fn find_seen_declarations(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<u32> {
        let seen_declarations = self.find_seen_declarations_with_files(linked_projects, project_id, declared_name);
        seen_declarations
            .into_iter()
            .map(|(_, item_index)| item_index)
            .collect()
    }

    /// Lists the declarations of a name in every project, up to a limit.
    pub fn find_every_declaration(&self, declared_name: FactId) -> Vec<u32> {
        self.list_declarations(declared_name)
            .iter()
            .take(MAXIMUM_READ_DECLARATIONS)
            .map(|name_declaration| name_declaration.item_index)
            .collect()
    }

    /// Lists the declarations of a name in the project alone.
    pub fn find_own_declarations(&self, project_id: u32, declared_name: FactId) -> Vec<u32> {
        let own_declarations = list_project_declarations(self.list_declarations(declared_name), project_id);
        own_declarations
            .iter()
            .take(MAXIMUM_CLASS_FILES)
            .map(|name_declaration| name_declaration.item_index)
            .collect()
    }

    /// Lists the declarations of a name in the project, or else in the projects that it requires, each with its file.
    fn find_seen_declarations_with_files(
        &self,
        linked_projects: &LinkedProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<(FileId, u32)> {
        let name_declarations = self.list_declarations(declared_name);
        let own_declarations = list_project_declarations(name_declarations, project_id);
        if !own_declarations.is_empty() {
            return list_declarations_by_file(own_declarations);
        }

        // most names have few declarations, so look for the project of each one among the required ones
        let seen_projects = linked_projects.list_seen_projects(project_id);
        if name_declarations.len() <= seen_projects.len() {
            let is_seen =
                |name_declaration: &&NameDeclaration| seen_projects.binary_search(&name_declaration.project_id).is_ok();
            return list_declarations_by_file(name_declarations.iter().filter(is_seen));
        }

        // look for each required project. they are in rising order, and so are their declarations
        let seen_declarations = seen_projects
            .iter()
            .flat_map(|seen_project| list_project_declarations(name_declarations, *seen_project));
        list_declarations_by_file(seen_declarations)
    }

    /// Lists the declarations of each name that several files of one project declare.
    pub fn list_repeated_declarations(&self) -> Vec<Vec<u32>> {
        let same_names = self.name_declarations.chunk_by(|first_declaration, next_declaration| {
            (first_declaration.name, first_declaration.project_id)
                == (next_declaration.name, next_declaration.project_id)
        });

        // list the declarations of each repeated name
        let repeated_names = same_names.filter(|name_declarations| name_declarations.len() > 1);
        let to_item_index = |name_declaration: &NameDeclaration| name_declaration.item_index;
        repeated_names
            .map(|name_declarations| name_declarations.iter().map(to_item_index).collect())
            .collect()
    }

    /// Lists the declarations of a name in every project.
    fn list_declarations(&self, declared_name: FactId) -> &[NameDeclaration] {
        let first_index = self
            .name_declarations
            .partition_point(|name_declaration| name_declaration.name < declared_name);

        // take the declarations of the name, which follow each other
        let later_declarations = &self.name_declarations[first_index..];
        let declaration_count =
            later_declarations.partition_point(|name_declaration| name_declaration.name == declared_name);
        &later_declarations[..declaration_count]
    }
}

/// Lists the declarations in one project among all the declarations of a name.
fn list_project_declarations(name_declarations: &[NameDeclaration], project_id: u32) -> &[NameDeclaration] {
    let first_index = name_declarations.partition_point(|name_declaration| name_declaration.project_id < project_id);
    let later_declarations = &name_declarations[first_index..];
    let declaration_count =
        later_declarations.partition_point(|name_declaration| name_declaration.project_id == project_id);
    &later_declarations[..declaration_count]
}

/// Lists the declaration of each file, up to the limit of files.
fn list_declarations_by_file<'names>(
    name_declarations: impl IntoIterator<Item = &'names NameDeclaration>,
) -> Vec<(FileId, u32)> {
    name_declarations
        .into_iter()
        .take(MAXIMUM_CLASS_FILES)
        .map(|name_declaration| (name_declaration.file_id, name_declaration.item_index))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_nearest_declarations_of_a_name() {
        // let `app` require `kit`, and let `other` stand alone
        let mut linked_projects = LinkedProjects::default();
        linked_projects.add_project("app", "app", vec![1]);
        linked_projects.add_project("kit", "kit", Vec::new());
        linked_projects.add_project("other", "other", Vec::new());

        // name 7 stands in every project, name 8 in two of them and name 9 in the last one
        let mut declared_names = DeclaredNames::default();
        for (declared_name, project_id, file_id, item_index) in [
            (7, 2, 5, 50),
            (7, 0, 0, 1),
            (7, 0, 0, 2),
            (7, 1, 3, 30),
            (8, 2, 5, 51),
            (8, 1, 3, 31),
            (8, 1, 4, 40),
            (9, 2, 5, 52),
        ] {
            declared_names.add_declaration(declared_name, project_id, file_id, item_index);
        }
        declared_names.sort_declarations();

        // expect the file's own project first, then the required one, then any other one
        let find_name = |declared_name| declared_names.find_declarations(&linked_projects, 0, declared_name);
        assert_eq!(find_name(7), [1]);
        assert_eq!(find_name(8), [31, 40]);
        assert_eq!(find_name(9), [52]);
        assert_eq!(find_name(10), [0_u32; 0]);
    }

    #[test]
    fn stops_at_the_limit_of_files() {
        let mut declared_names = DeclaredNames::default();
        (0..20).for_each(|file_id| declared_names.add_declaration(7, 0, file_id, file_id));
        declared_names.sort_declarations();
        let item_indexes = declared_names.find_declarations(&LinkedProjects::default(), 0, 7);
        assert_eq!(item_indexes.len(), MAXIMUM_CLASS_FILES);
    }
}
