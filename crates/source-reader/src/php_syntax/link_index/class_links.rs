//! Finds what a class name stands for: a declared type of the read, an alias, a facade or a class outside the
//! selection.

use std::collections::HashMap;
use std::rc::Rc;

use super::LinkIndex;
use crate::name_table::FactId;
use crate::php_syntax::declared_names::FileId;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::type_ref::TypeRef;

/// Starts the name of a facade that Laravel makes from any class while the program runs.
const REAL_TIME_FACADE_START: &str = "Facades\\";

/// Ends the name of a factory of Magento. The class of the created objects has the rest of the name.
const FACTORY_CLASS_END: &str = "Factory";

/// Limits the names that one lookup follows: each alias, and the class behind a facade that Laravel makes.
const MAXIMUM_FOLLOWED_NAMES: usize = 16;

/// Says what a class name stands for in one project.
#[derive(Clone, Debug)]
pub struct ClassLink<'read> {
    /// Names the class, or none if the name leads to several files, to a file outside the read or to a missing one.
    pub class: TypeRef,
    /// Lists the selected files that the name leads to.
    pub paths: Vec<&'read str>,
    /// Says whether the paths are those of the files that declare the name as an alias of the class.
    pub is_alias: bool,
    /// Says whether a selected project covers the name and no selected file holds the class.
    pub is_missing: bool,
}

/// Keeps what the class names of one project stand for. The files of one project follow each other.
#[derive(Debug, Default)]
pub(super) struct ClassLinkCache<'read> {
    /// Marks the project.
    project_id: u32,
    /// Finds what a full name stands for.
    class_links: HashMap<FactId, Rc<ClassLink<'read>>>,
}

impl<'read> ClassLinkCache<'read> {
    /// Finds what an earlier use of a name found in the same project.
    fn find(&mut self, project_id: u32, class_name: FactId) -> Option<Rc<ClassLink<'read>>> {
        // start again for the next project
        if self.project_id != project_id {
            self.project_id = project_id;
            self.class_links.clear();
        }
        self.class_links.get(&class_name).cloned()
    }
}

impl<'read> ClassLink<'read> {
    /// Starts a link with no class to some selected files.
    fn new(class_paths: Vec<&'read str>) -> Self {
        Self {
            class: TypeRef::NONE,
            paths: class_paths,
            is_alias: false,
            is_missing: false,
        }
    }

    /// Says whether nothing in the selection explains the name.
    fn is_outside(&self) -> bool {
        self.class.is_none() && self.paths.is_empty() && !self.is_missing
    }
}

impl<'read> LinkIndex<'read> {
    /// Finds what a class name stands for in a project.
    pub fn find_class(&self, project_id: u32, class_name: FactId) -> Rc<ClassLink<'read>> {
        let known_link = self.class_links.borrow_mut().find(project_id, class_name);
        if let Some(known_link) = known_link {
            return known_link;
        }

        // keep the name that the code writes for a class outside the selection and for a factory of Magento
        let mut class_link = self.resolve_class(project_id, self.name_table.text(class_name), &mut 0);
        let is_factory = class_link.is_missing && self.find_created_class(project_id, class_name).is_some();
        if class_link.is_outside() || is_factory {
            class_link.class = TypeRef::outside(class_name);
        }

        // keep the result for every other file of the project
        let class_link = Rc::new(class_link);
        let mut link_cache = self.class_links.borrow_mut();
        link_cache.class_links.insert(class_name, Rc::clone(&class_link));
        class_link
    }

    /// Finds the class of the objects that a factory of Magento creates. Magento writes the class `OrderFactory`
    /// itself, so the read has only the class `Order`.
    pub fn find_created_class(&self, project_id: u32, factory_name: FactId) -> Option<TypeRef> {
        let class_text = self.name_table.text(factory_name).strip_suffix(FACTORY_CLASS_END)?;
        let created_class = self.resolve_class(project_id, class_text, &mut 0).class;
        created_class.to_project().map(|_| created_class)
    }

    /// Lists the selected files that a class name leads to.
    pub fn find_class_paths(&self, project_id: u32, class_text: &str) -> Vec<&'read str> {
        self.resolve_class(project_id, class_text, &mut 0).paths
    }

    /// Resolves a class name and counts the names that it follows. A name that nothing in the selection explains gets
    /// no class and no path.
    fn resolve_class(&self, project_id: u32, class_text: &str, followed_count: &mut usize) -> ClassLink<'read> {
        if class_text.is_empty() {
            return ClassLink::new(Vec::new());
        }

        // look for the file by Composer's rules first
        let lower_name = self.find_lower_name(class_text);
        let class_paths = self.composer_projects.find_class(project_id, class_text, |class_path| {
            self.find_path(class_path).is_some()
        });

        // keep the selected files
        let selected_paths: Vec<&str> = class_paths
            .file_paths
            .iter()
            .filter_map(|class_path| self.find_path(class_path))
            .collect();
        if selected_paths.len() > 1 {
            return ClassLink::new(selected_paths);
        }

        // return the type that the file declares, or the path alone if the file is outside the read
        if let [only_path] = selected_paths[..] {
            let Some(file_id) = self.find_file(only_path) else {
                return ClassLink::new(selected_paths);
            };
            if let Some(type_id) = self.find_type(file_id, lower_name) {
                return self.to_class_link(type_id);
            }
        }

        // find any other class by its declaration
        let declared_types = self
            .declared_types
            .find_declarations(self.composer_projects, project_id, lower_name);
        match declared_types[..] {
            [] => {}
            [type_id] => return self.to_class_link(type_id),
            _ => {
                let type_paths = declared_types.iter().filter_map(|type_id| self.type_path(*type_id));
                return ClassLink::new(type_paths.collect());
            }
        }

        // look for an alias of a class, a facade or a class that a tool generates
        let alias_link = self.find_alias(project_id, lower_name, followed_count);
        if let Some(alias_link) = alias_link.or_else(|| self.find_facade(project_id, class_text, followed_count)) {
            return alias_link;
        }
        ClassLink {
            is_missing: class_paths.has_project_prefix && selected_paths.is_empty(),
            ..ClassLink::new(selected_paths)
        }
    }

    /// Finds the first type of a file with a name in lower case.
    fn find_type(&self, file_id: FileId, lower_name: FactId) -> Option<u32> {
        let first_type_id = self.linked_file(file_id)?.first_type_id;
        let next_file = self.linked_file(file_id + 1);
        let end_type_id = next_file.map_or(self.linked_types.len(), |next_file| next_file.first_type_id as usize);
        let file_types = &self.linked_types[first_type_id as usize..end_type_id];

        // find the type by its name
        let type_index = file_types
            .iter()
            .position(|linked_type| self.lower_name(linked_type.name) == lower_name)?;
        Some(first_type_id + type_index as u32)
    }

    /// Returns the link to a declared type of the read.
    fn to_class_link(&self, type_id: u32) -> ClassLink<'read> {
        ClassLink {
            class: TypeRef::project(type_id),
            ..ClassLink::new(self.type_path(type_id).into_iter().collect())
        }
    }

    /// Finds the class that a name is an alias of. Aliases of different classes leave the name with no class, and so
    /// does an alias past the limit.
    fn find_alias(&self, project_id: u32, alias_name: FactId, followed_count: &mut usize) -> Option<ClassLink<'read>> {
        let aliased_names =
            self.declared_aliases
                .find_declarations_with_files(self.composer_projects, project_id, alias_name);

        // resolve each class in the project of the file with the alias
        let mut alias_link: Option<ClassLink<'read>> = None;
        for (file_id, class_name) in aliased_names {
            let Some(alias_file) = self.linked_file(file_id) else {
                continue;
            };

            // keep the class that every alias agrees on
            let alias_class = self.follow_alias(alias_file.project_id, class_name, followed_count);
            let known_link = alias_link.get_or_insert_with(|| ClassLink {
                class: alias_class,
                is_alias: true,
                ..ClassLink::new(Vec::new())
            });
            known_link.paths.push(alias_file.path);

            // drop the class if two aliases of one name stand for different ones
            if known_link.class != alias_class {
                known_link.class = TypeRef::NONE;
            }
        }
        alias_link
    }

    /// Returns the class that an alias stands for, or none past the limit.
    fn follow_alias(&self, project_id: u32, class_name: FactId, followed_count: &mut usize) -> TypeRef {
        if *followed_count == MAXIMUM_FOLLOWED_NAMES {
            return TypeRef::NONE;
        }
        *followed_count += 1;

        // keep the name that an alias gives a class outside the selection
        let class_link = self.resolve_class(project_id, self.name_table.text(class_name), followed_count);
        if class_link.is_outside() {
            return TypeRef::outside(class_name);
        }
        class_link.class
    }

    /// Finds the class behind the facade that Laravel makes from a class name, or a facade of the framework by its
    /// global name.
    fn find_facade(&self, project_id: u32, class_text: &str, followed_count: &mut usize) -> Option<ClassLink<'read>> {
        if let Some(facade_class_text) = class_text.strip_prefix(REAL_TIME_FACADE_START) {
            if *followed_count == MAXIMUM_FOLLOWED_NAMES {
                return None;
            }
            *followed_count += 1;

            // resolve the class behind the facade, because it can have an alias too
            let class_link = self.resolve_class(project_id, facade_class_text, followed_count);
            return (!class_link.paths.is_empty()).then_some(class_link);
        }

        // leave out a name with a namespace, which is no global name
        if class_text.contains(NAME_SEPARATOR) {
            return None;
        }
        let facade_name = self.linked_rules.facade_name(self.find_lower_name(class_text))?;
        Some(ClassLink {
            class: TypeRef::outside(facade_name),
            ..ClassLink::new(Vec::new())
        })
    }
}
