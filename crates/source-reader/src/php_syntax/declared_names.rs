//! Finds the declarations of a name in the files of a read. A file's own project decides first, then the projects that
//! it requires, and then every other project.

use crate::import_resolver::composer_projects::{ComposerProjects, MAXIMUM_CLASS_FILES};
use crate::name_table::{FactId, NO_FACT};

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
#[derive(Debug, Default)]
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
        composer_projects: &ComposerProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<u32> {
        let found_declarations = self.find_declarations_with_files(composer_projects, project_id, declared_name);
        found_declarations
            .into_iter()
            .map(|(_, item_index)| item_index)
            .collect()
    }

    /// Lists the same declarations, each with its file.
    pub fn find_declarations_with_files(
        &self,
        composer_projects: &ComposerProjects,
        project_id: u32,
        declared_name: FactId,
    ) -> Vec<(FileId, u32)> {
        let own_file_declarations =
            list_declarations_by_file(self.list_declarations(declared_name, Some(project_id)).iter());
        if !own_file_declarations.is_empty() {
            return own_file_declarations;
        }

        // look in the required projects. they are in rising order, and so are their declarations
        let seen_projects = composer_projects.list_seen_projects(project_id).iter();
        let seen_declarations =
            seen_projects.flat_map(|seen_project| self.list_declarations(declared_name, Some(*seen_project)));
        let seen_file_declarations = list_declarations_by_file(seen_declarations);

        // list the declarations of every other project last
        if !seen_file_declarations.is_empty() {
            return seen_file_declarations;
        }
        list_declarations_by_file(self.list_declarations(declared_name, None).iter())
    }

    /// Lists the declarations of a name in one project or in every project.
    fn list_declarations(&self, declared_name: FactId, project_id: Option<u32>) -> &[NameDeclaration] {
        let first_project = project_id.unwrap_or(0);
        let last_project = project_id.unwrap_or(u32::MAX);
        let first_index = self.name_declarations.partition_point(|name_declaration| {
            (name_declaration.name, name_declaration.project_id) < (declared_name, first_project)
        });

        // take the declarations of the name, which follow each other
        let later_declarations = &self.name_declarations[first_index..];
        let declaration_count = later_declarations.partition_point(|name_declaration| {
            (name_declaration.name, name_declaration.project_id) <= (declared_name, last_project)
        });
        &later_declarations[..declaration_count]
    }
}

/// Lists the declaration of each file, up to the limit of files.
fn list_declarations_by_file<'names>(
    name_declarations: impl Iterator<Item = &'names NameDeclaration>,
) -> Vec<(FileId, u32)> {
    name_declarations
        .take(MAXIMUM_CLASS_FILES)
        .map(|name_declaration| (name_declaration.file_id, name_declaration.item_index))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_nearest_declarations_of_a_name() {
        // let `app` require `acme/kit`, and let `other` stand alone
        let composer_projects = ComposerProjects::read(&[
            (
                "app/composer.json".to_owned(),
                r#"{ "require": { "acme/kit": "*" } }"#.to_owned(),
            ),
            ("kit/composer.json".to_owned(), r#"{ "name": "acme/kit" }"#.to_owned()),
            ("other/composer.json".to_owned(), "{}".to_owned()),
        ]);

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
        let find_name = |declared_name| declared_names.find_declarations(&composer_projects, 0, declared_name);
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
        let item_indexes = declared_names.find_declarations(&ComposerProjects::default(), 0, 7);
        assert_eq!(item_indexes.len(), MAXIMUM_CLASS_FILES);
    }
}
