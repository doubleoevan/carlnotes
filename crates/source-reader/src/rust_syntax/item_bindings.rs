//! Binds the names that the items of a module or a block declare and finds the file of a `mod` declaration.
//! Remembers where the value of each field of a struct comes from.

use std::collections::hash_map::Entry;

use tree_sitter::Node;

use super::Reader;
use super::file_links::ItemPath;
use super::items::LeadingAttributes;
use super::names::{Binding, BindingKind};
use super::path_resolution::PathPosition;
use crate::import_resolver::rust_modules::RustModule;
use crate::repository_path::{join_path, to_folder};
use crate::syntax_tree::{to_line, to_text};

impl<'file> Reader<'file> {
    /// Binds a module's name to its file or, for an inline module, to its folder below this file's module.
    pub(super) fn bind_module(&mut self, item_node: Node<'_>, leading_attributes: &LeadingAttributes<'_>) {
        let Some(name_node) = item_node.child_by_field_name("name") else {
            return;
        };

        // a module with no body keeps its items in another file
        let module_name = to_text(name_node, self.source_text);
        let path_attribute = leading_attributes.path_attribute.as_deref();
        if item_node.child_by_field_name("body").is_none() {
            self.declare_module_file(module_name, path_attribute, &leading_attributes.conditional_paths);
            return;
        }

        // an inline module keeps its items in this file
        let module_binding = Binding {
            binding_kind: BindingKind::Module(self.to_inline_module(module_name, path_attribute)),
            ..Binding::default()
        };
        self.scoped_names.bind_name(module_name, module_binding);
    }

    /// Binds `mod name;` to its file and lists the file as an import. A module with no file is unresolved.
    /// A condition can give the module another file, so each file that a conditional path names is listed too.
    pub(super) fn declare_module_file(
        &mut self,
        module_name: &'file str,
        path_attribute: Option<&str>,
        conditional_paths: &[String],
    ) {
        let conditional_modules = conditional_paths
            .iter()
            .filter_map(|conditional_path| self.find_module_file(module_name, Some(conditional_path)));

        // the file with no condition comes first
        let declared_modules: Vec<RustModule> = self
            .find_module_file(module_name, path_attribute)
            .into_iter()
            .chain(conditional_modules)
            .collect();

        // the name stands for the first file. a path through the name reaches no file of another condition
        let module_binding = Binding {
            binding_kind: declared_modules
                .first()
                .cloned()
                .map_or(BindingKind::LocalItem, BindingKind::Module),
            ..Binding::default()
        };
        self.scoped_names.bind_name(module_name, module_binding);

        // a module with no file is an import that resolves to nothing
        if declared_modules.is_empty() && !self.is_in_skipped_test() {
            self.file_reading.source_file.unresolved.push(module_name.into());
        }

        // a module that only tests declare is test code once every file of the batch is read
        for module_file in declared_modules.into_iter().filter_map(|module| module.file_path) {
            if self.is_in_skipped_test() {
                self.rust_links.test_module_files.push(module_file);
            } else {
                // any other module is an import, and another file can reach the module by its name
                self.add_reference(&module_file);
                self.link_name(module_name, ItemPath::new(&module_file, ""));
                self.rust_links.module_files.push(module_file);
            }
        }
    }

    /// Finds the file of `mod name;`: the file that a `path` attribute names or the module file convention.
    fn find_module_file(&self, module_name: &str, path_attribute: Option<&str>) -> Option<RustModule> {
        let parent_module = self.open_modules.last()?;
        let Some(path_attribute) = path_attribute else {
            return self.import_resolver.rust_child_module(parent_module, module_name);
        };

        // the compiler reads a file that a `path` attribute names as it reads a `mod.rs`
        let file_path = join_path(self.to_path_base(parent_module), path_attribute)?;
        self.import_resolver.is_selected(&file_path).then(|| RustModule {
            folder: to_folder(&file_path).to_owned(),
            file_path: Some(file_path),
        })
    }

    /// Returns the module of an inline `mod name { ... }`: this file with a folder one name deeper.
    pub(super) fn to_inline_module(&self, module_name: &str, path_attribute: Option<&str>) -> RustModule {
        let parent_module = self.open_modules.last().cloned().unwrap_or_default();
        let module_folder = match path_attribute {
            Some(path_attribute) => join_path(self.to_path_base(&parent_module), path_attribute).unwrap_or_default(),
            None => parent_module.to_child_folder(module_name),
        };
        RustModule {
            file_path: Some(self.file_path.clone()),
            folder: module_folder,
        }
    }

    /// Returns the folder that a `path` attribute starts at: an inline module's folder or the file's own folder.
    fn to_path_base<'module>(&'module self, parent_module: &'module RustModule) -> &'module str {
        if self.open_modules.len() > 1 {
            &parent_module.folder
        } else {
            to_folder(&self.file_path)
        }
    }

    /// Binds `extern crate name;` or its alias to the crate.
    pub(super) fn bind_extern_crate(&mut self, item_node: Node<'_>) {
        let Some(name_node) = item_node.child_by_field_name("name") else {
            return;
        };
        let crate_name = to_text(name_node, self.source_text);
        let alias_node = item_node.child_by_field_name("alias");
        let bound_name = alias_node.map_or(crate_name, |alias_node| to_text(alias_node, self.source_text));

        // list the crate as an import and bind the name that the declaration gives it
        let resolved_path = self.resolve_extern_crate(crate_name);
        self.note_use(&resolved_path, &[crate_name], to_line(item_node), PathPosition::Import);
        if bound_name != "_" {
            let crate_binding = Self::to_use_binding(&resolved_path);
            self.scoped_names.bind_name(bound_name, crate_binding);
        }
    }

    /// Binds the functions and the statics that an `extern` block declares.
    pub(super) fn bind_foreign_items(&mut self, item_node: Node<'_>) {
        let Some(body_node) = item_node.child_by_field_name("body") else {
            return;
        };

        // bind each function and each static of the block
        let mut cursor = body_node.walk();
        for declaration_node in body_node.named_children(&mut cursor) {
            self.bind_local_item(declaration_node);
        }
    }

    /// Binds an item or a type parameter of this file. A path that starts with the name of a type is no import.
    pub(super) fn bind_local_item(&mut self, item_node: Node<'_>) {
        let Some(name_node) = item_node.child_by_field_name("name") else {
            return;
        };

        // no path starts at a function, a constant or a macro. a path with its name starts at a module or a crate
        let binding_kind = match item_node.kind() {
            "function_item" | "function_signature_item" | "const_item" | "static_item" | "const_parameter" => {
                BindingKind::LocalValue
            }
            "macro_definition" => BindingKind::LocalMacro,
            _ => BindingKind::LocalItem,
        };
        let item_binding = Binding {
            binding_kind,
            ..Binding::default()
        };
        self.scoped_names
            .bind_name(to_text(name_node, self.source_text), item_binding);
    }

    /// Binds a constant or a static to what its value and its type say.
    pub(super) fn bind_constant(&mut self, item_node: Node<'_>) {
        let Some(name_node) = item_node.child_by_field_name("name") else {
            return;
        };
        let constant_binding = Binding {
            binding_kind: BindingKind::LocalValue,
            ..self.describe_declared_value(item_node)
        };
        let constant_name = to_text(name_node, self.source_text);
        self.scoped_names.bind_name(constant_name, constant_binding);
    }

    /// Remembers where the value of each named field of a struct comes from.
    pub(super) fn read_fields(&mut self, item_node: Node<'_>) {
        let Some(body_node) = item_node.child_by_field_name("body") else {
            return;
        };
        let mut cursor = body_node.walk();
        for field_node in body_node.named_children(&mut cursor) {
            let (Some(name_node), Some(type_node)) = (
                field_node.child_by_field_name("name"),
                field_node.child_by_field_name("type"),
            ) else {
                continue;
            };

            // remember the type's origin under the field's name
            let field_origin = self.to_type_origin(type_node);
            match self
                .origins_by_field_name
                .entry(to_text(name_node, self.source_text).to_owned())
            {
                // no struct before this one has a field of the name
                Entry::Vacant(vacant_field) => {
                    vacant_field.insert(field_origin);
                }
                Entry::Occupied(mut known_field) => {
                    // two structs that give one field name different types say nothing about that name
                    if *known_field.get() != field_origin {
                        known_field.insert(None);
                    }
                }
            }
        }
    }
}
