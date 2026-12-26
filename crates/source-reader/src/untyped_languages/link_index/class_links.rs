//! Keeps what the class names of a project stand for, and lists the types that a name declares.

use std::collections::HashMap;
use std::rc::Rc;

use super::{LinkIndex, LinkedItems};
use crate::name_table::{FactId, NO_FACT};
use crate::type_ref::TypeRef;
use crate::untyped_languages::declared_names::FileId;

/// Says what a class name stands for in one project.
#[derive(Clone, Debug)]
pub struct ClassLink<'read> {
    /// Names the class, or none if the name leads to several files, to a file outside the read or to a missing one.
    pub class: TypeRef,
    /// Lists the selected files that the name leads to.
    pub paths: Vec<&'read str>,
    /// Marks the constant with a value that the name leads to, in a language whose classes are constants.
    pub constant_id: Option<u32>,
    /// Says whether the paths are those of the files that declare the name as an alias of the class.
    pub is_alias: bool,
    /// Says whether a selected project covers the name and no selected file holds the class.
    pub is_missing: bool,
}

/// Limits the names that the cache keeps. The cache keeps a Ruby name once for each namespace that uses it.
const MAXIMUM_CACHED_NAMES: usize = 65_536;

/// Holds a class name with the namespace around the code. A language with full names leaves the namespace out.
type ScopedName = (FactId, FactId);

/// Keeps what the class names of one project stand for. The files of one project follow each other.
#[derive(Debug, Default)]
pub(super) struct ClassLinkCache<'read> {
    /// Marks the project.
    project_id: u32,
    /// Finds what a name stands for.
    class_links: HashMap<ScopedName, Rc<ClassLink<'read>>>,
}

impl<'read> ClassLinkCache<'read> {
    /// Finds what an earlier use of a name found in the same project.
    fn find_class_link(&mut self, project_id: u32, scoped_name: ScopedName) -> Option<Rc<ClassLink<'read>>> {
        // start again for the next project and at the limit
        if self.project_id != project_id || self.class_links.len() >= MAXIMUM_CACHED_NAMES {
            self.project_id = project_id;
            self.class_links.clear();
        }
        self.class_links.get(&scoped_name).cloned()
    }

    /// Keeps what a name stands for, unless the cache has moved on to another project.
    fn add_class_link(&mut self, project_id: u32, scoped_name: ScopedName, class_link: Rc<ClassLink<'read>>) {
        if self.project_id == project_id {
            self.class_links.insert(scoped_name, class_link);
        }
    }
}

impl<'read> ClassLink<'read> {
    /// Starts a link with no class to some selected files.
    pub fn new(class_paths: Vec<&'read str>) -> Self {
        Self {
            class: TypeRef::NONE,
            paths: class_paths,
            constant_id: None,
            is_alias: false,
            is_missing: false,
        }
    }

    /// Says whether nothing in the selection explains the name.
    pub fn is_outside(&self) -> bool {
        self.class.is_none() && self.paths.is_empty() && !self.is_missing
    }
}

impl<'read> LinkIndex<'read> {
    /// Finds what a class name stands for in a project.
    pub fn find_class(&self, project_id: u32, class_name: FactId) -> Rc<ClassLink<'read>> {
        self.find_scoped_class(project_id, class_name, NO_FACT)
    }

    /// Finds what a class name stands for in a project from the namespace around the code.
    pub fn find_scoped_class(
        &self,
        project_id: u32,
        class_name: FactId,
        namespace_name: FactId,
    ) -> Rc<ClassLink<'read>> {
        let scoped_name = (class_name, namespace_name);
        let known_link = self.class_links.borrow_mut().find_class_link(project_id, scoped_name);
        if let Some(known_link) = known_link {
            return known_link;
        }

        // keep the result for every other file of the project
        let linked_language = &self.linked_language;
        let class_link = Rc::new(linked_language.find_class(self, project_id, class_name, namespace_name));
        let mut class_links = self.class_links.borrow_mut();
        class_links.add_class_link(project_id, scoped_name, Rc::clone(&class_link));
        class_link
    }
}

impl<'read> LinkedItems<'read> {
    /// Lists the types that a full name declares, at most one for each file. The files of the project itself come first.
    pub fn list_declared_types(&self, project_id: u32, type_name: FactId) -> Vec<u32> {
        self.declared_types
            .find_declarations(self.linked_projects, project_id, type_name)
    }

    /// Lists the types that a full name declares in the project, or else in the projects that it requires.
    pub fn list_seen_types(&self, project_id: u32, type_name: FactId) -> Vec<u32> {
        self.declared_types
            .find_seen_declarations(self.linked_projects, project_id, type_name)
    }

    /// Lists the types that a full name declares in every project, at most one for each file.
    pub fn list_every_type(&self, type_name: FactId) -> Vec<u32> {
        self.declared_types.find_every_declaration(type_name)
    }

    /// Lists the types that a full name declares in the project alone.
    pub fn list_project_types(&self, project_id: u32, type_name: FactId) -> Vec<u32> {
        self.declared_types.find_own_declarations(project_id, type_name)
    }

    /// Finds the first type of a file by the key of its name.
    pub fn find_type(&self, file_id: FileId, name_key: FactId) -> Option<u32> {
        let first_type_id = self.linked_file(file_id)?.first_type_id;
        let next_file = self.linked_file(file_id + 1);
        let end_type_id = next_file.map_or(self.linked_types.len(), |next_file| next_file.first_type_id as usize);
        let file_types = &self.linked_types[first_type_id as usize..end_type_id];

        // find the type by its name
        let type_index = file_types
            .iter()
            .position(|linked_type| self.name_key(linked_type.name) == name_key)?;
        Some(first_type_id + type_index as u32)
    }

    /// Returns the link to a declared type of the read.
    pub fn to_class_link(&self, type_id: u32) -> ClassLink<'read> {
        ClassLink {
            class: TypeRef::project(type_id),
            ..ClassLink::new(self.type_path(type_id).into_iter().collect())
        }
    }
}
