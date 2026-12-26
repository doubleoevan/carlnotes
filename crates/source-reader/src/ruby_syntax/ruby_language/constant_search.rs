//! Finds what a Ruby constant stands for, in the order in which Ruby looks for it: from the innermost module around the
//! code to the outermost one, then in what the innermost class extends, and then at the top level.

use std::cell::Cell;

use super::constant_keys::{PathKey, join_constant};
use super::paths_by_name::PathMatch;
use super::ruby_declarations::RubyDeclarations;
use super::type_groups::has_content;
use super::written_constants::{WrittenConstant, list_module_names, split_first_part};
use crate::untyped_languages::link_index::LinkIndex;

/// Limits the constants with a second name that one search follows.
const MAXIMUM_FOLLOWED_NAMES: usize = 8;

/// Limits the modules around the code that a search over every project looks in.
const MAXIMUM_SHARED_MODULES: usize = 8;

/// Says what a constant leads to.
#[derive(Clone, Debug)]
pub(super) enum ConstantPlace<'read> {
    /// Lists the types of the read with the name. Several projects can each declare one.
    Types(Vec<u32>),
    /// Marks a constant of the read that holds a value.
    Value(u32),
    /// Lists the selected files that hold the constant, if the read says no more about it.
    Files(Vec<&'read str>),
    /// Marks a module that only a folder or the names below it stand for.
    Module,
}

/// Holds what the parts of a constant lead to.
#[derive(Clone, Debug)]
pub(super) struct FoundConstant<'read> {
    /// Says what the last found part is.
    pub constant_place: ConstantPlace<'read>,
    /// Holds the full name of the last found part.
    pub full_name: String,
    /// Marks the project that the search goes on in.
    pub project_id: u32,
    /// Names the part after the found one that nothing declares.
    pub missing_part: Option<String>,
}

/// Holds one search for a constant.
#[derive(Debug)]
pub(super) struct ConstantSearch<'search, 'read> {
    /// Holds the read's files.
    link_index: &'search LinkIndex<'read>,
    /// Holds what the Ruby files declare beside their types.
    ruby_declarations: &'search RubyDeclarations,
    /// Marks a class that the search passes over, because it looks for what this class extends.
    ignored_type: Option<u32>,
    /// Counts the constants with a second name that the search has followed.
    followed_name_count: Cell<usize>,
}

impl<'search, 'read> ConstantSearch<'search, 'read> {
    /// Starts a search.
    pub(super) fn new(link_index: &'search LinkIndex<'read>, ruby_declarations: &'search RubyDeclarations) -> Self {
        Self {
            link_index,
            ruby_declarations,
            ignored_type: None,
            followed_name_count: Cell::new(0),
        }
    }

    /// Passes over a class.
    pub(super) fn ignore_type(mut self, type_id: u32) -> Self {
        self.ignored_type = Some(type_id);
        self
    }

    /// Finds what a constant leads to. Finds nothing for a constant that belongs to a gem or to Ruby.
    pub(super) fn find_constant(
        &self,
        project_id: u32,
        written_constant: WrittenConstant<'_>,
    ) -> Option<FoundConstant<'read>> {
        let (first_part, mut later_parts) = split_first_part(written_constant.constant_name);
        if !self.ruby_declarations.is_known_constant_part(first_part) {
            return None;
        }

        // look for the first part in the project itself, and for the whole name in the other ones
        let module_names = list_module_names(written_constant.scopes_text);
        let mut found_constant = match self.find_first_constant_part(project_id, &module_names, first_part) {
            Some(first_constant) => first_constant,
            None => {
                let whole_constant = self.find_constant_from_modules(&module_names, written_constant.constant_name);
                if whole_constant.is_some() || later_parts.is_none() {
                    return whole_constant;
                }
                self.find_constant_from_modules(&module_names, first_part)?
            }
        };

        // find each later part inside the one before it
        while let Some(remaining_parts) = later_parts {
            let (constant_part, next_parts) = split_first_part(remaining_parts);
            let inner_constant = self.find_inner_constant(&found_constant, constant_part);
            let Some(inner_constant) =
                inner_constant.or_else(|| self.find_shared_constant(&found_constant, constant_part))
            else {
                // look for the whole name in the other projects before the part counts as missing
                let whole_constant_name = join_constant(&found_constant.full_name, remaining_parts);
                found_constant.missing_part = Some(constant_part.to_owned());
                return self
                    .find_constant_in_any_project(&whole_constant_name)
                    .or(Some(found_constant));
            };

            // go on inside the part
            found_constant = inner_constant;
            later_parts = next_parts;
        }

        // take the type of another project if the project itself only opens it
        let declared_constant = if self.has_no_content(&found_constant.constant_place) {
            self.find_constant_in_any_project(&found_constant.full_name)
        } else {
            None
        };
        declared_constant.or(Some(found_constant))
    }

    /// Says whether the read declares nothing of a constant's own at the found place.
    fn has_no_content(&self, constant_place: &ConstantPlace<'read>) -> bool {
        match constant_place {
            ConstantPlace::Types(type_ids) => !type_ids
                .iter()
                .any(|type_id| has_content(self.link_index, self.ruby_declarations, *type_id)),
            ConstantPlace::Module => true,
            ConstantPlace::Value(_) | ConstantPlace::Files(_) => false,
        }
    }

    /// Finds the constant behind a second name, such as `Invoice` behind `Bill = Invoice`.
    pub(super) fn find_renamed_constant(&self, constant_id: u32) -> Option<FoundConstant<'read>> {
        let (constant_name, namespace_name) = *self.ruby_declarations.renamed_constants.get(&constant_id)?;
        let followed_name_count = self.followed_name_count.get();
        self.followed_name_count.set(followed_name_count + 1);
        if followed_name_count >= MAXIMUM_FOLLOWED_NAMES {
            return None;
        }

        // look for it from the place of its own file, and go on if it is a second name too
        let project_id = self.link_index.constant_file(constant_id)?.project_id;
        let written_constant = WrittenConstant::new(self.link_index, constant_name, namespace_name);
        let found_constant = self.find_constant(project_id, written_constant)?;
        match found_constant.constant_place {
            ConstantPlace::Value(inner_constant_id) if found_constant.missing_part.is_none() => {
                self.find_renamed_constant(inner_constant_id).or(Some(found_constant))
            }
            _ => Some(found_constant),
        }
    }

    /// Finds the first part of a constant in the project itself from the modules around the code.
    fn find_first_constant_part(
        &self,
        project_id: u32,
        module_names: &[String],
        constant_part: &str,
    ) -> Option<FoundConstant<'read>> {
        // look in the innermost module first
        let mut inner_modules = module_names.iter().rev();
        let module_constant =
            inner_modules.find_map(|module_name| self.find_constant_in_module(project_id, module_name, constant_part));
        if module_constant.is_some() {
            return module_constant;
        }

        // look in what the innermost class extends, and then at the top level
        let innermost_type = module_names
            .last()
            .and_then(|module_name| self.find_type(project_id, module_name));
        innermost_type
            .and_then(|type_id| self.find_inherited_constant(type_id, constant_part))
            .or_else(|| self.find_constant_in_module(project_id, "", constant_part))
    }

    /// Finds a constant in every project from the modules around the code. An engine shares the modules of its app.
    fn find_constant_from_modules(&self, module_names: &[String], constant_name: &str) -> Option<FoundConstant<'read>> {
        let inner_modules = module_names.iter().rev().take(MAXIMUM_SHARED_MODULES);
        inner_modules
            .map(|module_name| join_constant(module_name, constant_name))
            .find_map(|full_name| self.find_constant_in_any_project(&full_name))
            .or_else(|| self.find_constant_in_any_project(constant_name))
    }

    /// Finds a later part of a constant in the project that declares the module around it, if the project itself only
    /// opens the module.
    fn find_shared_constant(
        &self,
        outer_constant: &FoundConstant<'read>,
        constant_part: &str,
    ) -> Option<FoundConstant<'read>> {
        let shared_constant = self
            .find_constant_in_any_project(&outer_constant.full_name)
            .filter(|shared_constant| shared_constant.project_id != outer_constant.project_id)?;
        self.find_inner_constant(&shared_constant, constant_part)
    }

    /// Finds a later part of a constant inside what the parts before it lead to.
    fn find_inner_constant(
        &self,
        outer_constant: &FoundConstant<'read>,
        constant_part: &str,
    ) -> Option<FoundConstant<'read>> {
        let project_id = outer_constant.project_id;
        let find_inside_module = || self.find_constant_in_module(project_id, &outer_constant.full_name, constant_part);
        match &outer_constant.constant_place {
            ConstantPlace::Types(type_ids) => {
                find_inside_module().or_else(|| self.find_inherited_constant(*type_ids.first()?, constant_part))
            }
            ConstantPlace::Module => find_inside_module(),

            // keep the file, because it can declare the part where the read doesn't see it
            ConstantPlace::Files(file_paths) => {
                let inner_constant = find_inside_module();
                inner_constant.or_else(|| Some(outer_constant.to_unread_constant(file_paths.clone(), constant_part)))
            }
            ConstantPlace::Value(constant_id) => match self.find_renamed_constant(*constant_id) {
                Some(renamed_constant) => match renamed_constant.constant_place {
                    ConstantPlace::Value(_) => None,
                    _ => self.find_inner_constant(&renamed_constant, constant_part),
                },
                None => {
                    let declaring_file = self.link_index.constant_file(*constant_id)?;
                    Some(outer_constant.to_unread_constant(vec![declaring_file.path], constant_part))
                }
            },
        }
    }

    /// Finds a constant that a module declares itself or that a path below the module's folder names. The empty module
    /// stands for the top level.
    fn find_constant_in_module(
        &self,
        project_id: u32,
        module_name: &str,
        constant_part: &str,
    ) -> Option<FoundConstant<'read>> {
        let full_name = join_constant(module_name, constant_part);
        let constant_place = self
            .find_constant_types(project_id, &full_name)
            .or_else(|| self.find_constant_value(project_id, module_name, constant_part))
            .or_else(|| self.find_constant_paths(project_id, module_name, constant_part))
            .or_else(|| self.find_known_module(project_id, &full_name))?;
        Some(FoundConstant {
            constant_place,
            full_name,
            project_id,
            missing_part: None,
        })
    }

    /// Finds a constant that the ancestors of a class declare.
    fn find_inherited_constant(&self, type_id: u32, constant_part: &str) -> Option<FoundConstant<'read>> {
        self.link_index
            .visit_type_and_ancestors(type_id, |visited_type_id, linked_type| {
                if visited_type_id == type_id {
                    return None;
                }

                // look in the module of the ancestor
                let declaring_file = self.link_index.linked_file(linked_type.file_id)?;
                let module_name = self.link_index.name_table.text(linked_type.name);
                self.find_constant_in_module(declaring_file.project_id, module_name, constant_part)
            })
    }

    /// Finds a constant by its full name in every project. A project counts only if no second one has the name.
    fn find_constant_in_any_project(&self, full_name: &str) -> Option<FoundConstant<'read>> {
        let constant_name = self.link_index.find_name_key(full_name);
        let mut type_ids = self.list_main_types(self.link_index.list_every_type(constant_name));

        // leave out the projects that only open the type
        if type_ids.len() > 1 {
            type_ids.retain(|type_id| self.link_index.type_path(*type_id).is_some());
        }

        // take the one type that is left
        let (constant_place, project_id) = match type_ids[..] {
            [type_id] => {
                let linked_type = self.link_index.linked_type(type_id)?;
                let declaring_file = self.link_index.linked_file(linked_type.file_id)?;
                (ConstantPlace::Types(type_ids), declaring_file.project_id)
            }

            // look for a file only if no type has the name
            [] => {
                let constant_key = PathKey::new(full_name).to_key();
                let (path_index, project_id) = self.ruby_declarations.constant_paths.find_single_file(constant_key)?;
                (
                    ConstantPlace::Files(self.list_constant_paths(&[path_index])),
                    project_id,
                )
            }
            _ => return None,
        };
        Some(FoundConstant {
            constant_place,
            full_name: full_name.to_owned(),
            project_id,
            missing_part: None,
        })
    }

    /// Finds the first type of a full name.
    fn find_type(&self, project_id: u32, full_name: &str) -> Option<u32> {
        let type_name = self.link_index.name_table.find(full_name)?;
        let type_id = *self.link_index.list_seen_types(project_id, type_name).first()?;
        Some(self.link_index.main_type(type_id))
    }

    /// Finds the types of a full name.
    fn find_constant_types(&self, project_id: u32, full_name: &str) -> Option<ConstantPlace<'read>> {
        let type_name = self.link_index.name_table.find(full_name)?;
        let type_ids = self.list_main_types(self.link_index.list_seen_types(project_id, type_name));
        (!type_ids.is_empty()).then_some(ConstantPlace::Types(type_ids))
    }

    /// Lists the main part of each type once, without the one that the search passes over.
    fn list_main_types(&self, type_ids: Vec<u32>) -> Vec<u32> {
        let mut main_types: Vec<u32> = type_ids
            .into_iter()
            .map(|type_id| self.link_index.main_type(type_id))
            .filter(|type_id| Some(*type_id) != self.ignored_type)
            .collect();

        // keep each type once
        main_types.sort_unstable();
        main_types.dedup();
        main_types
    }

    /// Finds a constant with a value.
    fn find_constant_value(
        &self,
        project_id: u32,
        module_name: &str,
        constant_part: &str,
    ) -> Option<ConstantPlace<'read>> {
        let find_seen_constant = |full_name: &str| {
            let constant_name = self.link_index.name_table.find(full_name)?;
            let constant_ids = self.link_index.list_seen_constants(project_id, constant_name);
            constant_ids.first().copied().map(ConstantPlace::Value)
        };

        // look at the top level for a constant without a module
        if module_name.is_empty() {
            return find_seen_constant(constant_part);
        }

        // look in the type that the module name stands for
        let own_constant = self.find_type(project_id, module_name).and_then(|type_id| {
            let linked_type = self.link_index.linked_type(type_id)?;
            let constant_name = self.link_index.name_table.find(constant_part)?;
            self.link_index.find_own_constant(type_id, linked_type, constant_name)
        });

        // look for `Fleet::Config = Settings.new`, which can stand in the file of another type
        own_constant
            .map(ConstantPlace::Value)
            .or_else(|| find_seen_constant(&join_constant(module_name, constant_part)))
    }

    /// Finds the files or the folder whose paths name a constant.
    fn find_constant_paths(
        &self,
        project_id: u32,
        module_name: &str,
        constant_part: &str,
    ) -> Option<ConstantPlace<'read>> {
        let mut path_key = PathKey::new(module_name);
        path_key.add_name_part(constant_part);
        let constant_paths = &self.ruby_declarations.constant_paths;
        let linked_projects = self.link_index.linked_projects;
        match constant_paths.find_seen_paths(linked_projects, project_id, path_key.to_key())? {
            PathMatch::Files(path_indexes) => Some(ConstantPlace::Files(self.list_constant_paths(&path_indexes))),
            PathMatch::Folder => Some(ConstantPlace::Module),
        }
    }

    /// Finds a module that the project names only in front of another constant.
    fn find_known_module(&self, project_id: u32, full_name: &str) -> Option<ConstantPlace<'read>> {
        let module_id = self.link_index.name_table.find(full_name)?;
        let is_known_module = self
            .ruby_declarations
            .is_known_module(self.link_index, project_id, module_id);
        is_known_module.then_some(ConstantPlace::Module)
    }

    /// Returns selected paths by their indexes.
    fn list_constant_paths(&self, path_indexes: &[u32]) -> Vec<&'read str> {
        let selected_paths = self.link_index.list_selected_paths();
        path_indexes
            .iter()
            .filter_map(|path_index| selected_paths.get(*path_index as usize).copied())
            .collect()
    }
}

impl<'read> FoundConstant<'read> {
    /// Returns a part inside the constant that only its files can explain.
    fn to_unread_constant(&self, file_paths: Vec<&'read str>, constant_part: &str) -> Self {
        Self {
            constant_place: ConstantPlace::Files(file_paths),
            full_name: join_constant(&self.full_name, constant_part),
            project_id: self.project_id,
            missing_part: None,
        }
    }
}
