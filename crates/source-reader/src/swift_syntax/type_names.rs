//! Finds the type that a name of a Swift file stands for, in the compiler's order: a type of the file, a type inside one
//! of the types around the code, a type of the file's own modules and then one of an imported module.

use crate::name_table::NameTable;
use crate::swift_syntax::VALUE_PATH_MARK;
use crate::swift_syntax::swift_names::{VisibleNames, is_type_name, without_module};
use crate::typed_languages::declared_names::{DeclaredKind, FileId, list_declaring_files};
use crate::typed_languages::facts::{FactId, NO_FACT};
use crate::typed_languages::file_scope::{FileScope, ResolvedType};
use crate::typed_languages::link_index::LinkIndex;
use crate::typed_languages::value_types::{TypeRef, ValueType};

/// Lists the names that stand for a value of any type.
const OPEN_TYPE_NAMES: [&str; 4] = ["", "Any", "AnyObject", "Self"];

impl<'paths> FileScope<'_, 'paths> {
    /// Finds the type that a written name stands for. The name can be dotted.
    pub(crate) fn find_swift_type(&mut self, written_name: FactId) -> ResolvedType<'paths> {
        let link_index = self.link_index;
        let written_text = link_index.name_table.text(written_name);
        if is_open_name(written_text) {
            return ResolvedType::none();
        }

        // 1. a type of the file itself, or one inside a type of the file or inside a type that it extends
        let (first_text, rest_text) = written_text.split_once('.').unwrap_or((written_text, ""));
        let first_name = link_index.name_table.find(first_text).unwrap_or(NO_FACT);
        if let Some(type_id) = self.find_near_type(first_name) {
            return self.find_inner_type(type_id, rest_text);
        }

        // 2. a type or another name for one of the file's own modules or of an imported one
        let swift_names = &link_index.swift_names;
        let mut named_types =
            swift_names.find_visible_names(&link_index.declared_names, self.file_id, first_name, is_type_name);
        let mut inner_text = rest_text;
        if named_types.declared_names.is_empty() && !rest_text.is_empty() {
            // 3. a type behind the name of its module
            (named_types, inner_text) = find_module_type(link_index, self.path(), written_text);
        }

        // 4. a type inside an extension of a type outside the repository, as in `UserDefaults.Key`
        if named_types.declared_names.is_empty()
            && let Some((extension_type, inner_text)) = find_type_in_extension(link_index, self.file_id, written_text)
        {
            return self.find_inner_type(extension_type, inner_text);
        }

        // the declaration of the most targets settles the type. the file references each file of several ones
        let declaring_files = list_declaring_files(&named_types.declared_names);
        let mut resolved_type = match named_types.settled_names.first() {
            Some(type_name) if type_name.kind == DeclaredKind::Type => {
                self.find_inner_type(type_name.type_id, inner_text)
            }
            Some(alias_name) if inner_text.is_empty() => ResolvedType {
                value_type: self.find_aliased_type(alias_name.file_id, self.to_last_name(written_name)),
                file_ids: vec![alias_name.file_id],
                alias_file: alias_name.file_id,
                ..ResolvedType::none()
            },
            _ => ResolvedType::none(),
        };
        if resolved_type.file_ids.is_empty() || declaring_files.len() > 1 {
            let is_new = |file_id: &u32| !resolved_type.file_ids.contains(file_id);
            let other_files: Vec<u32> = declaring_files.into_iter().filter(is_new).collect();
            resolved_type.file_ids.extend(other_files);
        }
        resolved_type
    }

    /// Returns the last name of a dotted one.
    fn to_last_name(&self, written_name: FactId) -> FactId {
        let name_table = &self.link_index.name_table;
        let written_text = name_table.text(written_name);
        let last_text = written_text.rsplit('.').next().unwrap_or(written_text);
        name_table.find(last_text).unwrap_or(written_name)
    }

    /// Finds a top-level type of the file, or a type inside one of the types that the file declares or extends. The
    /// walk has written the full name of each type inside another one that the file itself declares.
    fn find_near_type(&mut self, own_name: FactId) -> Option<u32> {
        let project_types = &self.link_index.project_types;
        if let Some(own_type) = self.local_types.get(&own_name) {
            return Some(project_types.to_first_type_part(*own_type));
        }
        let types_in_scope = self.list_types_in_scope().to_vec();
        // Look up nested types from the enclosing scope.
        let mut inner_types = types_in_scope.iter();
        let inner_type =
            inner_types.find_map(|type_in_scope| project_types.find_nested_in_part(*type_in_scope, own_name));

        // another file can declare the type in its own extension of the same outside type
        let outside_extensions = &self.link_index.swift_names.outside_extensions;
        let mut extended_types = types_in_scope
            .iter()
            .flat_map(|type_in_scope| outside_extensions.find_extension(*type_in_scope));
        inner_type.or_else(|| {
            extended_types.find_map(|outside_extension| {
                // Resolve members against the extended type.
                find_extension_type(self.link_index, self.file_id, outside_extension.extended_name, own_name)
            })
        })
    }

    /// Follows the names after a type into the types inside it.
    fn find_inner_type(&self, outer_type: u32, inner_text: &str) -> ResolvedType<'paths> {
        let link_index = self.link_index;
        let mut current_type = outer_type;
        for inner_name in inner_text.split('.').filter(|inner_name| !inner_name.is_empty()) {
            let inner_name = link_index.name_table.find(inner_name).unwrap_or(NO_FACT);
            let inner_type = self.find_nested_swift_type(current_type, inner_name);
            let Some(inner_type) = inner_type.base_type.to_project() else {
                // the type before the name is known, so its file counts
                return ResolvedType {
                    value_type: inner_type,
                    file_ids: list_type_file(link_index, current_type),
                    ..ResolvedType::none()
                };
            };
            current_type = inner_type;
        }
        ResolvedType {
            value_type: ValueType::of(TypeRef::project(current_type)),
            file_ids: list_type_file(link_index, current_type),
            ..ResolvedType::none()
        }
    }

    /// Finds the type that a type of the read or a type above it has inside, or the one that a type alias inside it
    /// stands for.
    pub(super) fn find_nested_swift_type(&self, outer_type: u32, inner_name: FactId) -> ValueType {
        let link_index = self.link_index;
        let project_types = &link_index.project_types;
        if let Some(inner_type) = project_types.find_nested(outer_type, inner_name) {
            return ValueType::of(TypeRef::project(inner_type));
        }

        // a class has the types inside the class above it, and a type those inside its protocols
        let outer_types = if self.should_follow_supertypes {
            project_types.list_lineage(outer_type)
        } else {
            project_types.list_type_parts(outer_type)
        };

        // take the type of the nearest one
        let mut inner_types = outer_types.iter();
        let inherited_type =
            inner_types.find_map(|outer_type| project_types.find_nested_in_part(*outer_type, inner_name));
        if let Some(inherited_type) = inherited_type {
            return ValueType::of(TypeRef::project(inherited_type));
        }

        // an alias counts if none of them has a type of the name
        let nested_aliases = &link_index.swift_names.nested_aliases;
        let mut found_aliases = outer_types
            .iter()
            .filter_map(|outer_type| nested_aliases.get(&(project_types.to_first_type_part(*outer_type), inner_name)));

        // follow the alias from the file that declares it
        found_aliases
            .next()
            .map_or(ValueType::NONE, |(alias_file, alias_name)| {
                self.find_aliased_type(*alias_file, *alias_name)
            })
    }

    /// Returns a type outside the repository by its written name if no file declares a type of the name.
    pub(crate) fn find_outside_swift_type(&mut self, written_name: FactId) -> TypeRef {
        let written_text = self.link_index.name_table.text(written_name);
        if is_open_name(written_text) || !self.resolve_type(written_name).file_ids.is_empty() {
            return TypeRef::NONE;
        }

        // the same type can stand behind its module's name
        let name_table = &self.link_index.name_table;
        let plain_name = name_table.find(without_module(name_table, self.file_facts, written_name));
        let value_lists = &self.link_index.linked_rules.swift_value_lists;
        TypeRef::outside(value_lists.to_platform_type(plain_name.unwrap_or(written_name)))
    }
}

/// Finds the declarations of a type that a file names behind its module, as in `Shop.Order.Line`. Returns the names after
/// the type too.
pub(super) fn find_module_type<'text>(
    link_index: &LinkIndex<'_>,
    file_path: &str,
    written_text: &'text str,
) -> (VisibleNames, &'text str) {
    let (module_text, type_text) = written_text.split_once('.').unwrap_or((written_text, ""));
    let (first_text, inner_text) = type_text.split_once('.').unwrap_or((type_text, ""));
    let type_name = link_index.name_table.find(first_text).unwrap_or(NO_FACT);

    // take each module of that name that the project has
    let swift_names = &link_index.swift_names;
    let named_modules = swift_names.find_named_modules(&link_index.name_table, file_path, module_text);

    // list the types of the name that they declare
    let find_module_types = |module_names: &[FactId]| {
        let module_types = module_names
            .iter()
            .flat_map(|module_name| link_index.declared_names.find(*module_name, type_name))
            .filter(|declared_name| is_type_name(declared_name));
        VisibleNames::of_imported(module_types.copied())
    };
    // Prefer the visible type in this module.
    let own_types = find_module_types(&named_modules);
    if !own_types.declared_names.is_empty() {
        return (own_types, inner_text);
    }

    // the name of a module also leads to the types of the modules that it hands on
    (
        find_module_types(&swift_names.list_with_exports(named_modules)),
        inner_text,
    )
}

/// Finds the type of a name that an extension declares inside a type outside the repository.
fn find_extension_type(
    link_index: &LinkIndex<'_>,
    file_id: FileId,
    outer_name: FactId,
    inner_name: FactId,
) -> Option<u32> {
    let mut type_extensions = link_index.swift_names.list_type_extensions(file_id, outer_name);
    type_extensions.find_map(|outside_extension| {
        let project_types = &link_index.project_types;
        project_types.find_nested_in_part(outside_extension.type_id, inner_name)
    })
}

/// Finds a type that an extension declares inside a type outside the repository, as in `Application.Services.Key`.
/// Returns the names after the type too.
pub(super) fn find_type_in_extension<'text>(
    link_index: &LinkIndex<'_>,
    file_id: FileId,
    written_text: &'text str,
) -> Option<(u32, &'text str)> {
    let name_table = &link_index.name_table;
    // Bound repeated prefix searches to the nesting supported by the type reader.
    if written_text.len() > 4096 || written_text.split('.').take(34).count() > 33 {
        return None;
    }
    let mut outer_text = written_text;
    while let Some((shorter_text, _)) = outer_text.rsplit_once('.') {
        // the name after the outer type is the type inside it
        outer_text = shorter_text;
        let inner_text = written_text.strip_prefix(outer_text).unwrap_or_default();
        let inner_text = inner_text.trim_start_matches('.');
        let (first_text, rest_text) = inner_text.split_once('.').unwrap_or((inner_text, ""));
        let extension_type = name_table
            .find(outer_text)
            .zip(name_table.find(first_text))
            .and_then(|(outer_name, inner_name)| find_extension_type(link_index, file_id, outer_name, inner_name));
        // Prefer the extension whose enclosing type matches.
        if let Some(extension_type) = extension_type {
            return Some((extension_type, rest_text));
        }
    }
    None
}

/// Lists the file of a type's own declaration.
fn list_type_file(link_index: &LinkIndex<'_>, type_id: u32) -> Vec<u32> {
    let project_type = link_index.project_types.get(type_id);
    project_type
        .map(|project_type| project_type.file_id)
        .into_iter()
        .collect()
}

/// Says whether a name stands for no single type: one of any type, a list, or a path to a member.
fn is_open_name(written_text: &str) -> bool {
    OPEN_TYPE_NAMES.contains(&written_text)
        || written_text.starts_with(VALUE_PATH_MARK)
        || written_text.starts_with('[')
}

/// Splits the name of a type inside another one into the name of the outer type and its own one.
pub(super) fn split_outer_name(name_table: &NameTable, full_name: FactId) -> Option<(FactId, FactId)> {
    let (outer_text, own_text) = name_table.text(full_name).rsplit_once('.')?;
    Some((name_table.find(outer_text)?, name_table.find(own_text)?))
}
