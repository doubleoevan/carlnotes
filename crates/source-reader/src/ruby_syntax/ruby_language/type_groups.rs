//! Joins the parts of the classes and the modules that several files open, and finds the file that stands for each one.

use super::RubyLanguage;
use super::constant_keys::{MODULE_SEPARATOR, PathKey};
use super::ruby_declarations::{RubyDeclarations, TypeWithoutContent};
use crate::ruby_syntax::ruby_reader::declared_types::PARENT_CLASS_SIGN;
use crate::untyped_languages::link_index::LinkIndex;

impl RubyLanguage<'_> {
    /// Joins the parts of each type, first within each project and then across the projects.
    pub(super) fn join_type_parts(&self, link_index: &mut LinkIndex<'_>) {
        let ruby_declarations = self.ruby_declarations.borrow();
        for type_ids in link_index.list_repeated_types() {
            let declaring_part = self.find_declaring_part(link_index, &ruby_declarations, &type_ids);

            // take the first part with a member if no file stands for the type
            let main_type_id = declaring_part
                .or_else(|| find_type_part(&type_ids, |type_id| link_index.has_own_members(type_id)))
                .unwrap_or(type_ids[0]);

            // join the other parts to it
            let other_type_ids: Vec<u32> = type_ids
                .into_iter()
                .filter(|type_id| *type_id != main_type_id)
                .collect();
            link_index.join_type_parts(main_type_id, &other_type_ids, declaring_part.is_none());
        }

        // let a type that a project opens again belong to the project that declares it
        for (reopened_type_id, declared_type_id) in list_reopened_types(link_index, &ruby_declarations) {
            let main_type_id = link_index.main_type(declared_type_id);

            // leave out a part that belongs to the type already
            if link_index.main_type(reopened_type_id) != main_type_id {
                let is_shared_type = link_index.type_path(main_type_id).is_none();
                link_index.join_type_parts(main_type_id, &[reopened_type_id], is_shared_type);
            }
        }

        // give no file to a type that its one file only opens
        let opened_types: Vec<u32> = link_index
            .list_main_types()
            .map(|(type_id, _)| type_id)
            .filter(|type_id| self.is_only_opened(link_index, &ruby_declarations, *type_id))
            .collect();

        // mark each one as shared, so that no reference leads to its file
        for opened_type in opened_types {
            link_index.join_type_parts(opened_type, &[], true);
        }
    }

    /// Finds the part whose file stands for a type: the one that the path of its file names, or else the one with a
    /// parent class, or else the only one that has something of its own.
    fn find_declaring_part(
        &self,
        link_index: &LinkIndex<'_>,
        ruby_declarations: &RubyDeclarations,
        type_ids: &[u32],
    ) -> Option<u32> {
        let named_part = find_type_part(type_ids, |type_id| {
            is_named_by_path(link_index, ruby_declarations, type_id)
        });

        // then look for the only part with a parent class
        let declaring_part =
            named_part.or_else(|| find_type_part(type_ids, |type_id| has_parent_class(link_index, type_id)));
        if declaring_part.is_some() {
            return declaring_part;
        }

        // choose none if a second part has content too, because a file can mean either one
        let is_part_with_content = |type_id: &u32| has_content(link_index, ruby_declarations, *type_id);
        let mut parts_with_content = type_ids.iter().copied().filter(is_part_with_content);
        let part_with_content = parts_with_content.next()?;
        let has_single_part =
            parts_with_content.next().is_none() && !self.is_outside_type(link_index, part_with_content);
        has_single_part.then_some(part_with_content)
    }

    /// Says whether the file of a type only opens it: for the types in it, or to change a class of Ruby or a gem.
    fn is_only_opened(&self, link_index: &LinkIndex<'_>, ruby_declarations: &RubyDeclarations, type_id: u32) -> bool {
        let is_name_space = ruby_declarations.types_without_content.get(&type_id)
            == Some(&TypeWithoutContent::NameSpace)
            && !has_content(link_index, ruby_declarations, type_id);
        (is_name_space || self.is_outside_type(link_index, type_id))
            && !is_named_by_path(link_index, ruby_declarations, type_id)
            && !has_parent_class(link_index, type_id)
    }

    /// Says whether a class or a module belongs to Ruby or to a gem of the project by its name.
    fn is_outside_type(&self, link_index: &LinkIndex<'_>, type_id: u32) -> bool {
        let Some(linked_type) = link_index.linked_type(type_id) else {
            return false;
        };
        let type_name = link_index.name_table.text(linked_type.name);
        if type_name.contains(MODULE_SEPARATOR) {
            return false;
        }

        // compare the name with the classes of Ruby
        let type_key = link_index.name_key(linked_type.name);
        if link_index.linked_rules.platform_classes.contains(&type_key) {
            return true;
        }

        // look for a gem of the project
        let Some(linked_file) = link_index.linked_file(linked_type.file_id) else {
            return false;
        };
        let own_project_id = linked_file.project_id;
        let has_gem_module = |project_id: u32| self.ruby_projects.has_gem_module(project_id, type_name);
        if has_gem_module(own_project_id) {
            return true;
        }

        // look at the projects that it requires too
        let seen_projects = link_index.linked_projects.list_seen_projects(own_project_id);
        seen_projects.iter().copied().any(has_gem_module)
    }
}

/// Lists each type that a project only opens again, with the type of the same name in another project.
fn list_reopened_types(link_index: &LinkIndex<'_>, ruby_declarations: &RubyDeclarations) -> Vec<(u32, u32)> {
    let mut reopened_types = Vec::new();
    for (type_id, linked_type) in link_index.list_types() {
        let Some(linked_file) = link_index.linked_file(linked_type.file_id) else {
            continue;
        };
        let seen_projects = link_index.linked_projects.list_seen_projects(linked_file.project_id);

        // leave out a part that has a main one, and a type that the project declares itself
        let is_declaring_part =
            |type_id| is_named_by_path(link_index, ruby_declarations, type_id) || has_parent_class(link_index, type_id);
        if seen_projects.is_empty() || link_index.main_type(type_id) != type_id || is_declaring_part(type_id) {
            continue;
        }

        // take the one that its own project declares before one that is only opened there too
        let list_project_types = |seen_project: &u32| link_index.list_project_types(*seen_project, linked_type.name);
        let seen_types = seen_projects.iter().flat_map(list_project_types);
        let seen_types: Vec<u32> = seen_types.map(|seen_type| link_index.main_type(seen_type)).collect();
        let declared_type = find_type_part(&seen_types, is_declaring_part).or_else(|| seen_types.first().copied());
        reopened_types.extend(declared_type.map(|declared_type| (type_id, declared_type)));
    }
    reopened_types
}

/// Finds the first part that fits.
fn find_type_part(type_ids: &[u32], is_searched_part: impl Fn(u32) -> bool) -> Option<u32> {
    type_ids.iter().copied().find(|type_id| is_searched_part(*type_id))
}

/// Says whether the path of a type's file names the type.
fn is_named_by_path(link_index: &LinkIndex<'_>, ruby_declarations: &RubyDeclarations, type_id: u32) -> bool {
    link_index.linked_type(type_id).is_some_and(|linked_type| {
        let path_constant_key = ruby_declarations.constant_keys_by_file.get(&linked_type.file_id);
        path_constant_key == Some(&PathKey::new(link_index.name_table.text(linked_type.name)).to_key())
    })
}

/// Says whether a part of a class names the parent class.
fn has_parent_class(link_index: &LinkIndex<'_>, type_id: u32) -> bool {
    let ancestor_names = link_index.list_ancestor_names(type_id).iter();
    let mut ancestor_texts = ancestor_names.map(|ancestor_name| link_index.name_table.text(*ancestor_name));
    ancestor_texts.any(|ancestor_text| ancestor_text.starts_with(PARENT_CLASS_SIGN))
}

/// Says whether a part of a type has something of its own. A file can open a type twice, and then its members count.
pub(super) fn has_content(link_index: &LinkIndex<'_>, ruby_declarations: &RubyDeclarations, type_id: u32) -> bool {
    !ruby_declarations.types_without_content.contains_key(&type_id)
        || link_index.has_own_members(type_id)
        || !link_index.list_ancestor_names(type_id).is_empty()
}
