//! Lists what one PHP file imports, references and calls in the other selected files, and the lines that handle a
//! request or run a query.

mod request_lines;

use std::collections::{BTreeSet, HashSet};

use crate::php_syntax::facts::PhpExpression;
use crate::php_syntax::known_values::{KnownValue, KnownValueReader};
use crate::php_syntax::name_roles::ClassRoles;
use crate::php_syntax::rendered_templates::{RenderedTemplate, list_rendered_templates};
use crate::php_syntax::used_operations::{OperationKind, UsedOperation};
use crate::php_syntax::value_types::ValueKind;
use crate::php_syntax::value_typing::FileTyping;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::repository_map::file_imports::{MAXIMUM_CALLS, MISSING_TYPE_REASON};
use crate::repository_path::{join_path, to_folder};
use request_lines::{add_attribute_routes, add_route, find_request_line, list_controller_lines};

/// Names the operation of a `require` and an `include`.
const INCLUDE_NAME: &str = "include";

/// Limits the missing imports that a file lists. One `use` can give thousands of names the same long start.
const MAXIMUM_MISSING_IMPORTS: usize = 256;

/// Holds one call to a symbol that another selected file declares.
#[derive(Clone, Copy, Debug)]
pub struct LinkedCall<'link> {
    /// Names the called symbol.
    pub symbol_name: &'link str,
    /// Holds the path that the map records for the call.
    pub symbol_path: &'link str,
    /// Holds the call's line.
    pub line: u32,
}

/// Holds what one file imports, references and calls.
#[derive(Debug, Default)]
pub struct FileLinks<'link> {
    /// Lists the other selected files that the file references, in path order.
    pub referenced_paths: BTreeSet<&'link str>,
    /// Lists the imports below a selected project's namespace that lead to no file, each with its reason.
    pub unresolved_names: BTreeSet<String>,
    /// Lists the calls in the order of the code.
    pub linked_calls: Vec<LinkedCall<'link>>,
    /// Lists the lines that register a route.
    pub route_lines: Vec<u32>,
    /// Lists the lines that run a database query.
    pub query_lines: Vec<u32>,
    /// Lists the templates that the file renders.
    pub rendered_templates: Vec<RenderedTemplate<'link>>,
}

/// Lists the links of one file from its declarations and its operations.
pub fn link_file<'link>(file_typing: &FileTyping<'link, '_>, used_operations: &[UsedOperation]) -> FileLinks<'link> {
    let mut file_links = FileLinks::default();
    add_class_links(file_typing, &mut file_links);
    add_import_links(file_typing, &mut file_links);
    add_facade_links(file_typing, &mut file_links);
    add_attribute_routes(file_typing, &mut file_links);

    // remember the route values that are read already, and set up the reader for the known values
    let mut seen_route_values = HashSet::new();
    let mut known_value_reader =
        KnownValueReader::new(file_typing.link_index, file_typing.linked_file, file_typing.file_facts);

    // read each operation once for the calls, the routes, the included files and the queries
    for used_operation in used_operations {
        add_use_links(file_typing, used_operation, &mut file_links);
        add_route(file_typing, used_operation, &mut seen_route_values, &mut file_links);
        add_included_file(&mut known_value_reader, used_operation, &mut file_links);
        if used_operation.runs_query(file_typing) {
            file_links.query_lines.push(used_operation.php_operation.line);
        }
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

    // add the templates that the file renders to its references
    file_links.rendered_templates = list_rendered_templates(file_typing, &mut known_value_reader, used_operations);
    let template_paths = file_links
        .rendered_templates
        .iter()
        .map(|rendered_template| rendered_template.path);
    file_links.referenced_paths.extend(template_paths);

    // sort the calls by line before the limit, because the operations follow the order of their values and the map
    // lists the first calls of the code
    file_links.linked_calls.sort_by_key(|linked_call| linked_call.line);
    file_links.linked_calls.truncate(MAXIMUM_CALLS);

    // leave out the file itself
    file_links.referenced_paths.remove(file_typing.linked_file.path);
    file_links
}

/// Adds the files of the classes that the code names, and of a called function that several files declare.
fn add_class_links<'link>(file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
    let project_id = file_typing.linked_file.project_id;
    for class_name in &file_typing.file_facts.class_names {
        let class_link = file_typing.link_index.find_class(project_id, *class_name);
        file_links.referenced_paths.extend(&class_link.paths);
    }

    // add every file that declares the function of a call with no single target
    for function_id in &file_typing.candidate_functions {
        let function_path = file_typing.link_index.function_path(*function_id);
        file_links.referenced_paths.extend(function_path);
    }
}

/// Adds the files of the imported classes and functions, and the imported classes that no selected file holds.
fn add_import_links<'link>(file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
    let link_index = file_typing.link_index;
    let project_id = file_typing.linked_file.project_id;
    let mut missing_names = Vec::new();
    for php_import in &file_typing.file_facts.imports {
        // add the files of an imported function
        if php_import.is_function_or_constant {
            let function_ids = link_index.list_functions(project_id, php_import.full_name);
            let function_paths = function_ids
                .iter()
                .filter_map(|function_id| link_index.function_path(*function_id));
            file_links.referenced_paths.extend(function_paths);
            continue;
        }

        // add the file of an imported class, or keep the name if no selected file holds the class
        let class_link = link_index.find_class(project_id, php_import.full_name);
        file_links.referenced_paths.extend(&class_link.paths);
        if class_link.is_missing {
            missing_names.push(link_index.name_table.text(php_import.full_name));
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

/// Adds the file of the class behind each facade that the file declares.
fn add_facade_links<'link>(file_typing: &FileTyping<'link, '_>, file_links: &mut FileLinks<'link>) {
    let link_index = file_typing.link_index;
    let first_type_id = file_typing.linked_file.first_type_id;

    // add the class behind each facade of the file. its types follow each other in the index
    for (type_id, _) in (first_type_id..).zip(&file_typing.file_facts.types) {
        let facade_class = link_index.find_facade_class(type_id).to_project();
        let class_path = facade_class.and_then(|class_id| link_index.type_path(class_id));
        file_links.referenced_paths.extend(class_path);
    }
}

/// Adds the file of the class that an operation is made on, and the call if another file declares the called symbol.
fn add_use_links<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operation: &UsedOperation,
    file_links: &mut FileLinks<'link>,
) {
    let link_index = file_typing.link_index;
    let object_class = used_operation.object_type.class.to_project();
    file_links
        .referenced_paths
        .extend(object_class.and_then(|type_id| link_index.type_path(type_id)));

    // record a call only if the reader found its declaration in another file
    let Some((symbol_name, symbol_path)) = find_called_symbol(file_typing, used_operation) else {
        return;
    };
    if symbol_path == file_typing.linked_file.path {
        return;
    }
    file_links.referenced_paths.insert(symbol_path);
    file_links.linked_calls.push(LinkedCall {
        symbol_name,
        symbol_path,
        line: used_operation.php_operation.line,
    });
}

/// Finds the symbol that an operation calls or creates and the path that the map records for the call.
fn find_called_symbol<'link>(
    file_typing: &FileTyping<'link, '_>,
    used_operation: &UsedOperation,
) -> Option<(&'link str, &'link str)> {
    let link_index = file_typing.link_index;
    let object_type = used_operation.object_type;
    let object_class = object_type.class.to_project();

    // record a class that the code names by an alias with the file of the alias
    if let PhpExpression::ClassName(class_name) = file_typing.file_facts.expression(used_operation.object_value) {
        let class_link = link_index.find_class(file_typing.linked_file.project_id, class_name);
        if class_link.is_alias {
            let alias_path = class_link.paths.first().copied()?;
            return object_class.map(|_| (link_index.own_class_name(object_type.class), alias_path));
        }
    }

    // count the creation of an object as a call of its class
    if used_operation.operation_kind == OperationKind::Creation {
        let class_path = object_class.and_then(|type_id| link_index.type_path(type_id))?;
        let class_name = link_index.own_class_name(object_type.class);
        return (!class_name.is_empty()).then_some((class_name, class_path));
    }

    // find the function that any other operation calls
    let function_id = file_typing.called_function(used_operation.php_operation.expression)?;
    let function_name = link_index.own_name(link_index.linked_function(function_id)?.name);

    // record a call that a facade passes on with the file of the facade, because it does not declare the method itself
    let is_facade =
        object_type.kind == ValueKind::ClassName && link_index.class_roles(object_type.class).has(ClassRoles::FACADE);
    if is_facade && let Some(facade_id) = object_class {
        let own_method = link_index.find_method(facade_id, link_index.lower_name(used_operation.operation_name));
        if own_method.is_none() {
            return Some((function_name, link_index.type_path(facade_id)?));
        }
    }

    // record every other call with the file of its declaration
    Some((function_name, link_index.function_path(function_id)?))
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
            let project_folder = link_index.composer_projects.project_folder(linked_file.project_id);
            let search_folders = [to_folder(linked_file.path), project_folder];
            search_folders
                .into_iter()
                .find_map(|search_folder| link_index.find_path(&join_path(search_folder, &included_path)?))
        }
        _ => None,
    };
    file_links.referenced_paths.extend(included_path);
}
