//! Lists what one file references and calls in the other selected files, and the lines that handle a request or run a
//! query.

use std::collections::BTreeSet;

use crate::name_table::FactId;
use crate::repository_map::file_imports::MAXIMUM_CALLS;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_types::{ValueKind, ValueType};
use crate::untyped_languages::value_typing::FileTyping;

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

/// Holds a template that a file renders.
#[derive(Debug)]
pub struct RenderedTemplate<'link> {
    /// Holds the template's path.
    pub path: &'link str,
    /// Lists the name and the type of each variable that the file passes to the template.
    pub variables: Vec<(FactId, ValueType)>,
    /// Marks the function that renders the template by its index in the file, or none for code outside every function.
    pub rendering_function: FactId,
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

    // read each operation once for the calls and the queries
    for used_operation in used_operations {
        add_use_links(file_typing, used_operation, &mut file_links);
        if used_operation.runs_query(file_typing) {
            file_links.query_lines.push(used_operation.operation_fact.line);
        }
    }

    // let the language add its imports, its routes and the templates that the file renders
    let linked_language = &file_typing.link_index.linked_language;
    linked_language.add_file_links(file_typing, used_operations, &mut file_links);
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
        line: used_operation.operation_fact.line,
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
    let project_id = file_typing.linked_file.project_id;
    let named_class = match file_typing.file_facts.expression(used_operation.object_value) {
        Expression::ClassName(class_name) => Some(link_index.find_class(project_id, class_name)),
        Expression::ConstantName {
            constant_name,
            namespace_name,
        } => Some(link_index.find_scoped_class(project_id, constant_name, namespace_name)),
        _ => None,
    };
    if let Some(class_link) = named_class.filter(|class_link| class_link.is_alias) {
        let alias_path = class_link.paths.first().copied()?;
        return object_class.map(|_| (link_index.own_class_name(object_type.class), alias_path));
    }

    // count the creation of an object as a call of its class
    if used_operation.operation_kind == OperationKind::Creation {
        let class_path = object_class.and_then(|type_id| link_index.type_path(type_id))?;
        let class_name = link_index.own_class_name(object_type.class);
        return (!class_name.is_empty()).then_some((class_name, class_path));
    }

    // find the function that any other operation calls
    let function_id = file_typing.called_function(used_operation.operation_fact.expression)?;
    let function_name = link_index.own_name(link_index.linked_function(function_id)?.name);

    // record a call that a facade passes on with the file of the facade, because it does not declare the method itself
    let is_facade =
        object_type.kind == ValueKind::ClassName && link_index.class_roles(object_type.class).has(ClassRoles::FACADE);
    if is_facade && let Some(facade_id) = object_class {
        let own_method = link_index.find_method(facade_id, link_index.name_key(used_operation.operation_name));
        if own_method.is_none() {
            return Some((function_name, link_index.type_path(facade_id)?));
        }
    }

    // record every other call with the file of its declaration
    Some((function_name, link_index.function_path(function_id)?))
}
