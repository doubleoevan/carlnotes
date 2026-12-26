//! Returns the class, the value and the files that a constant leads to.

use super::RubyLanguage;
use super::constant_keys::MODULE_SEPARATOR;
use super::constant_search::{ConstantPlace, ConstantSearch, FoundConstant};
use super::written_constants::WrittenConstant;
use crate::name_table::FactId;
use crate::ruby_syntax::ruby_reader::declared_types::PARENT_CLASS_SIGN;
use crate::type_ref::TypeRef;
use crate::untyped_languages::link_index::{ClassLink, LinkIndex};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

impl RubyLanguage<'_> {
    /// Finds the class and the files of a constant from the modules around the code.
    pub(super) fn find_constant_link<'index>(
        &self,
        link_index: &LinkIndex<'index>,
        project_id: u32,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> ClassLink<'index> {
        let ruby_declarations = self.ruby_declarations.borrow();
        let constant_search = ConstantSearch::new(link_index, &ruby_declarations);
        let written_constant = WrittenConstant::new(link_index, constant_name, namespace_name);

        // keep the name of a constant that belongs to a gem or to Ruby
        let outside_class = to_outside_class(link_index, written_constant);
        let Some(found_constant) = constant_search.find_constant(project_id, written_constant) else {
            return ClassLink {
                class: outside_class,
                ..ClassLink::new(Vec::new())
            };
        };

        // keep the files of the found part of a constant with a missing one
        let class_link = to_found_link(&constant_search, link_index, &found_constant);
        match &found_constant.missing_part {
            Some(missing_part) => ClassLink {
                class: outside_class,
                is_missing: self.should_hold_constant(link_index, project_id, &found_constant, missing_part),
                ..ClassLink::new(class_link.paths)
            },
            None => class_link,
        }
    }

    /// Says whether the project itself has to hold a part of a constant that no selected file declares or names. A gem
    /// or Ruby can declare the part too if the class before it extends a class outside the read or if a gem has the
    /// name of the first part.
    fn should_hold_constant(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        found_constant: &FoundConstant<'_>,
        missing_part: &str,
    ) -> bool {
        let first_part = found_constant
            .full_name
            .split(MODULE_SEPARATOR)
            .next()
            .unwrap_or_default();

        // leave out a class of the platform, a constant with no lower-case letter and a read of only some files
        let is_known_name = link_index
            .linked_rules
            .platform_classes
            .contains(&link_index.find_name_key(first_part));
        let is_class_name = missing_part.contains(|part_letter: char| part_letter.is_ascii_lowercase());
        if !is_class_name || is_known_name || !self.ruby_declarations.borrow().has_every_file {
            return false;
        }

        // look for a class outside the read that the found part extends
        let has_outside_ancestor = match &found_constant.constant_place {
            ConstantPlace::Types(type_ids) => type_ids.iter().any(|type_id| {
                let outside_ancestor = link_index.visit_type_and_ancestors(*type_id, |_, linked_type| {
                    let mut type_ancestors = link_index.list_ancestors(linked_type).iter();
                    type_ancestors.find(|type_ancestor| type_ancestor.to_project().is_none())
                });
                outside_ancestor.is_some()
            }),
            ConstantPlace::Module => false,
            _ => true,
        };
        !has_outside_ancestor && !self.ruby_projects.has_gem_named_like(project_id, first_part)
    }

    /// Finds the class or the module that a type extends or includes.
    pub(super) fn find_ancestor_type(
        &self,
        link_index: &LinkIndex<'_>,
        type_id: u32,
        ancestor_name: FactId,
    ) -> TypeRef {
        let ancestor_text = link_index.name_table.text(ancestor_name);
        let scoped_text = ancestor_text.strip_prefix(PARENT_CLASS_SIGN).unwrap_or(ancestor_text);
        let written_constant = WrittenConstant::from_scoped_text(scoped_text);
        let linked_type = link_index.linked_type(type_id);
        let Some(linked_file) = linked_type.and_then(|linked_type| link_index.linked_file(linked_type.file_id)) else {
            return TypeRef::NONE;
        };

        // pass over the type itself. `class Error < Error` in a module extends the outer one
        let ruby_declarations = self.ruby_declarations.borrow();
        let constant_search =
            ConstantSearch::new(link_index, &ruby_declarations).ignore_type(link_index.main_type(type_id));
        let outside_class = to_outside_class(link_index, written_constant);
        let Some(found_constant) = constant_search.find_constant(linked_file.project_id, written_constant) else {
            return outside_class;
        };

        // keep the name of a class that the read does not hold, because a rule list can still name it
        let found_class = to_found_link(&constant_search, link_index, &found_constant).class;
        match found_constant.constant_place {
            _ if found_constant.missing_part.is_some() => outside_class,
            ConstantPlace::Module => TypeRef::NONE,
            _ if found_class.is_none() => outside_class,
            _ => found_class,
        }
    }

    /// Types a constant: the class that it names, or the object that it holds.
    pub(super) fn type_named_constant(
        &self,
        file_typing: &FileTyping<'_, '_>,
        constant_name: FactId,
        namespace_name: FactId,
    ) -> ValueType {
        let link_index = file_typing.link_index;
        let project_id = file_typing.linked_file.project_id;
        let class_link = link_index.find_scoped_class(project_id, constant_name, namespace_name);
        if !class_link.class.is_none() {
            return ValueType::new(ValueKind::ClassName, class_link.class);
        }

        // read the object of `CLIENT = Faraday.new(url: RATES_URL)`
        let ruby_declarations = self.ruby_declarations.borrow();
        let object_function = class_link
            .constant_id
            .and_then(|constant_id| ruby_declarations.object_functions.get(&constant_id))
            .and_then(|function_id| link_index.linked_function(*function_id));
        object_function.map_or(ValueType::UNKNOWN, |object_function| object_function.result_type)
    }
}

/// Returns the class of a constant that no file of the read declares.
fn to_outside_class(link_index: &LinkIndex<'_>, written_constant: WrittenConstant<'_>) -> TypeRef {
    let constant_name = link_index.name_table.find(written_constant.constant_name);
    constant_name.map_or(TypeRef::NONE, TypeRef::outside)
}

/// Returns the class and the files of a found constant.
fn to_found_link<'index>(
    constant_search: &ConstantSearch<'_, 'index>,
    link_index: &LinkIndex<'index>,
    found_constant: &FoundConstant<'index>,
) -> ClassLink<'index> {
    match &found_constant.constant_place {
        ConstantPlace::Types(type_ids) => match type_ids[..] {
            [type_id] => link_index.to_class_link(type_id),
            _ => {
                let type_paths = type_ids.iter().filter_map(|type_id| link_index.type_path(*type_id));
                ClassLink::new(type_paths.collect())
            }
        },
        ConstantPlace::Files(file_paths) => ClassLink::new(file_paths.clone()),
        ConstantPlace::Module => ClassLink::new(Vec::new()),

        // take the class behind a second name with the file that gives it
        ConstantPlace::Value(constant_id) => {
            let constant_file = link_index.constant_file(*constant_id);
            let renamed_constant = constant_search.find_renamed_constant(*constant_id);
            let renamed_link = renamed_constant
                .filter(|renamed_constant| !matches!(renamed_constant.constant_place, ConstantPlace::Value(_)))
                .map(|renamed_constant| to_found_link(constant_search, link_index, &renamed_constant));
            let renamed_class = renamed_link.map_or(TypeRef::NONE, |renamed_link| renamed_link.class);
            ClassLink {
                class: renamed_class,
                is_alias: !renamed_class.is_none(),
                constant_id: Some(*constant_id),
                ..ClassLink::new(
                    constant_file
                        .map(|constant_file| constant_file.path)
                        .into_iter()
                        .collect(),
                )
            }
        }
    }
}
