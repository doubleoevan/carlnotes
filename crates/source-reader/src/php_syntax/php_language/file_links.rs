//! Lists the links that only a PHP file has: its imports, the classes behind its facades, its routes, the files that it
//! includes and the templates that it renders.

use std::collections::HashSet;

use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::php_language::request_lines::{add_attribute_routes, find_request_line, list_controller_lines};
use crate::php_syntax::rendered_templates::list_rendered_templates;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::repository_map::file_imports::MISSING_TYPE_REASON;
use crate::repository_path::{join_path, to_folder};
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::known_values::{KnownValue, KnownValueReader};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the operation of a `require` and an `include`.
const INCLUDE_NAME: &str = "include";

/// Limits the missing imports that a file lists. One `use` can give thousands of names the same long start.
const MAXIMUM_MISSING_IMPORTS: usize = 256;

impl PhpLanguage<'_> {
    /// Adds the imports, the facades, the routes, the included files and the rendered templates of a file.
    pub(super) fn add_php_links<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        add_import_links(file_typing, file_links);
        self.add_facade_links(file_typing, file_links);
        add_attribute_routes(file_typing, file_links);

        // remember the route values that are read already, and set up the reader for the known values
        let mut seen_route_values = HashSet::new();
        let mut known_value_reader =
            KnownValueReader::new(file_typing.link_index, file_typing.linked_file, file_typing.file_facts);

        // read each operation once for the routes and the included files
        for used_operation in used_operations {
            self.add_route(file_typing, used_operation, &mut seen_route_values, file_links);
            add_included_file(&mut known_value_reader, used_operation, file_links);
        }

        // look for other code that handles requests if no route names a line
        if file_links.route_lines.is_empty() {
            file_links.route_lines.extend(list_controller_lines(file_typing));
        }
        if file_links.route_lines.is_empty() {
            file_links
                .route_lines
                .extend(find_request_line(file_typing, used_operations));
        }

        // list the templates with the values that the file passes to them
        file_links.rendered_templates = list_rendered_templates(file_typing, &mut known_value_reader, used_operations);
    }

    /// Adds the file of the class behind each facade that the file declares.
    fn add_facade_links<'link>(&self, file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
        let link_index = file_typing.link_index;
        let first_type_id = file_typing.linked_file.first_type_id;

        // add the class behind each facade of the file. its types follow each other in the index
        for (type_id, _) in (first_type_id..).zip(&file_typing.file_facts.types) {
            let facade_class = self.find_facade_class(link_index, type_id).to_project();
            let class_path = facade_class.and_then(|class_id| link_index.type_path(class_id));
            file_links.referenced_paths.extend(class_path);
        }
    }
}

/// Adds the files of the imported classes and functions, and the imported classes that no selected file holds.
fn add_import_links<'link>(file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
    let link_index = file_typing.link_index;
    let project_id = file_typing.linked_file.project_id;
    let mut missing_names = Vec::new();
    for import_fact in &file_typing.file_facts.imports {
        // add the files of an imported function
        if import_fact.is_function_or_constant {
            let function_ids = link_index.list_functions(project_id, import_fact.full_name);
            let function_paths = function_ids
                .iter()
                .filter_map(|function_id| link_index.function_path(*function_id));
            file_links.referenced_paths.extend(function_paths);
            continue;
        }

        // add the file of an imported class, or keep the name if no selected file holds the class
        let class_link = link_index.find_class(project_id, import_fact.full_name);
        file_links.referenced_paths.extend(&class_link.paths);
        if class_link.is_missing {
            missing_names.push(link_index.name_table.text(import_fact.full_name));
        }
    }

    // stop if nothing is missing, as in most files
    if missing_names.is_empty() {
        return;
    }

    // leave out a namespace, whose classes the code names below it
    let class_names = file_typing.file_facts.class_names.iter();
    let mut class_texts: Vec<&str> = class_names
        .map(|class_name| link_index.name_table.text(*class_name))
        .collect();
    class_texts.sort_unstable();
    missing_names.retain(|missing_name| !has_class_below_namespace(&class_texts, missing_name));

    // list the first of the names that are left, each with its reason
    let unresolved_names = missing_names
        .iter()
        .take(MAXIMUM_MISSING_IMPORTS)
        .map(|missing_name| format!("{missing_name}{MISSING_TYPE_REASON}"));
    file_links.unresolved_names.extend(unresolved_names);
}

/// Says whether one of the names, which are in order, is below a namespace.
fn has_class_below_namespace(class_texts: &[&str], namespace_text: &str) -> bool {
    let namespace_start = format!("{namespace_text}{NAME_SEPARATOR}");
    let first_index = class_texts.partition_point(|class_text| *class_text < namespace_start.as_str());
    let first_text = class_texts.get(first_index);
    first_text.is_some_and(|class_text| class_text.starts_with(&namespace_start))
}

/// Adds the selected file that a `require` or an `include` names.
fn add_included_file<'link>(
    known_value_reader: &mut KnownValueReader<'link, '_>,
    used_operation: &UsedOperation,
    file_links: &mut FileLinks<'link>,
) {
    let link_index = known_value_reader.link_index;
    let is_include = used_operation.operation_kind == OperationKind::Function
        && link_index.name_table.text(used_operation.operation_name) == INCLUDE_NAME;

    // leave out every other call, and an include with no path
    let path_value = known_value_reader
        .file_facts
        .list_values(used_operation.argument_list)
        .first();
    let Some(path_value) = path_value.filter(|_| is_include) else {
        return;
    };

    // find the file by a path from the root of the repository
    let linked_file = known_value_reader.linked_file;
    let included_path = match known_value_reader.read_known_value(*path_value) {
        KnownValue::Path(included_path) => {
            join_path("", &included_path).and_then(|file_path| link_index.find_path(&file_path))
        }

        // try the file's own folder and the root of its project for a relative path
        KnownValue::Text(included_path) if !included_path.starts_with('/') => {
            let project_folder = link_index.linked_projects.root_folder(linked_file.project_id);
            let search_folders = [to_folder(linked_file.path), project_folder];
            search_folders
                .into_iter()
                .find_map(|search_folder| link_index.find_path(&join_path(search_folder, &included_path)?))
        }
        _ => None,
    };
    file_links.referenced_paths.extend(included_path);
}
