//! Finds what a class name of PHP stands for: a declared type of the read, an alias, a facade or a class outside the
//! selection.

use crate::name_table::FactId;
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::type_ref::TypeRef;
use crate::untyped_languages::link_index::{ClassLink, LinkIndex};

/// Starts the name of a facade that Laravel makes from any class while the program runs.
const REAL_TIME_FACADE_START: &str = "Facades\\";

/// Ends the name of a factory of Magento. The class of the created objects has the rest of the name.
const FACTORY_CLASS_END: &str = "Factory";

/// Limits the names that one lookup follows: each alias, and the class behind a facade that Laravel makes.
const MAXIMUM_FOLLOWED_NAMES: usize = 16;

impl PhpLanguage<'_> {
    /// Finds the class of the objects that a factory of Magento creates. Magento writes the class `OrderFactory`
    /// itself, so the read has only the class `Order`.
    pub(super) fn find_created_class(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        factory_name: FactId,
    ) -> Option<TypeRef> {
        let class_text = link_index
            .name_table
            .text(factory_name)
            .strip_suffix(FACTORY_CLASS_END)?;
        let created_class = self.resolve_class(link_index, project_id, class_text, &mut 0).class;
        created_class.to_project().map(|_| created_class)
    }

    /// Lists the selected files that a class name leads to.
    pub(super) fn find_class_paths<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        class_text: &str,
    ) -> Vec<&'read str> {
        self.resolve_class(link_index, project_id, class_text, &mut 0).paths
    }

    /// Resolves a class name and counts the names that it follows. A name that nothing in the selection explains gets
    /// no class and no path.
    pub(super) fn resolve_class<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        class_text: &str,
        followed_count: &mut usize,
    ) -> ClassLink<'read> {
        if class_text.is_empty() {
            return ClassLink::new(Vec::new());
        }

        // look for the file by Composer's rules first
        let name_key = link_index.find_name_key(class_text);
        let class_paths = self.composer_projects.find_class(project_id, class_text, |class_path| {
            link_index.find_path(class_path).is_some()
        });

        // keep the selected files
        let selected_paths: Vec<&str> = class_paths
            .file_paths
            .iter()
            .filter_map(|class_path| link_index.find_path(class_path))
            .collect();
        if selected_paths.len() > 1 {
            return ClassLink::new(selected_paths);
        }

        // return the type that the file declares, or the path alone if the file is outside the read
        if let [only_path] = selected_paths[..] {
            let Some(file_id) = link_index.find_file(only_path) else {
                return ClassLink::new(selected_paths);
            };
            if let Some(type_id) = link_index.find_type(file_id, name_key) {
                return link_index.to_class_link(type_id);
            }
        }

        // find any other class by its declaration
        let declared_types = link_index.list_declared_types(project_id, name_key);
        match declared_types[..] {
            [] => {}
            [type_id] => return link_index.to_class_link(type_id),
            _ => {
                let type_paths = declared_types
                    .iter()
                    .filter_map(|type_id| link_index.type_path(*type_id));
                return ClassLink::new(type_paths.collect());
            }
        }

        // look for an alias of a class, a facade or a class that a tool generates
        let alias_link = self.find_alias(link_index, project_id, name_key, followed_count);
        if let Some(alias_link) =
            alias_link.or_else(|| self.find_facade(link_index, project_id, class_text, followed_count))
        {
            return alias_link;
        }
        ClassLink {
            is_missing: class_paths.has_project_prefix && selected_paths.is_empty(),
            ..ClassLink::new(selected_paths)
        }
    }

    /// Finds the class that a name is an alias of. Aliases of different classes leave the name with no class, and so
    /// does an alias past the limit.
    fn find_alias<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        alias_name: FactId,
        followed_count: &mut usize,
    ) -> Option<ClassLink<'read>> {
        let aliased_names = self
            .php_declarations
            .borrow()
            .declared_aliases
            .find_declarations_with_files(link_index.linked_projects, project_id, alias_name);

        // resolve each class in the project of the file with the alias
        let mut alias_link: Option<ClassLink<'read>> = None;
        for (file_id, class_name) in aliased_names {
            let Some(alias_file) = link_index.linked_file(file_id) else {
                continue;
            };

            // keep the class that every alias agrees on
            let alias_class = self.follow_alias(link_index, alias_file.project_id, class_name, followed_count);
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
    fn follow_alias(
        &self,
        link_index: &LinkIndex<'_>,
        project_id: u32,
        class_name: FactId,
        followed_count: &mut usize,
    ) -> TypeRef {
        if *followed_count == MAXIMUM_FOLLOWED_NAMES {
            return TypeRef::NONE;
        }
        *followed_count += 1;

        // keep the name that an alias gives a class outside the selection
        let class_link = self.resolve_class(
            link_index,
            project_id,
            link_index.name_table.text(class_name),
            followed_count,
        );
        if class_link.is_outside() {
            return TypeRef::outside(class_name);
        }
        class_link.class
    }

    /// Finds the class behind the facade that Laravel makes from a class name, or a facade of the framework by its
    /// global name.
    fn find_facade<'read>(
        &self,
        link_index: &LinkIndex<'read>,
        project_id: u32,
        class_text: &str,
        followed_count: &mut usize,
    ) -> Option<ClassLink<'read>> {
        if let Some(facade_class_text) = class_text.strip_prefix(REAL_TIME_FACADE_START) {
            if *followed_count == MAXIMUM_FOLLOWED_NAMES {
                return None;
            }
            *followed_count += 1;

            // resolve the class behind the facade, because it can have an alias too
            let class_link = self.resolve_class(link_index, project_id, facade_class_text, followed_count);
            return (!class_link.paths.is_empty()).then_some(class_link);
        }

        // leave out a name with a namespace, which is no global name
        if class_text.contains(NAME_SEPARATOR) {
            return None;
        }
        let facade_name = link_index
            .linked_rules
            .facade_name(link_index.find_name_key(class_text))?;
        Some(ClassLink {
            class: TypeRef::outside(facade_name),
            ..ClassLink::new(Vec::new())
        })
    }
}
