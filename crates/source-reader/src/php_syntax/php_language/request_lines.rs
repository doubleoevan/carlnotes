//! Finds the lines where a PHP file handles requests: its routes, its controllers and the hooks that a page view runs.

use std::collections::HashSet;

use crate::name_table::{FactId, NO_FACT};
use crate::php_syntax::php_language::PhpLanguage;
use crate::php_syntax::written_names::NAME_SEPARATOR;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{Expression, TypeFact, TypeKind};
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::name_roles::{AttributeRole, ClassRoles};
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_typing::FileTyping;

/// Stands between a controller and its method in a route's text.
const METHOD_MARK: char = '@';

/// Ends the name of a class that handles requests.
const CONTROLLER_END: &str = "controller";

/// Marks a listed name that is only the start of a hook's name.
const HOOK_START_MARK: char = '*';

impl PhpLanguage<'_> {
    /// Adds the line of a call that registers a route and the controllers that its texts name. Many routes can share one
    /// list, so each value of the file is read once.
    pub(super) fn add_route<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operation: &UsedOperation,
        seen_route_values: &mut HashSet<FactId>,
        file_links: &mut FileLinks<'link>,
    ) {
        let link_index = file_typing.link_index;
        let linked_rules = &link_index.linked_rules;

        // look for the operation among the listed functions and hooks, or among the listed operations
        let is_route = match used_operation.operation_kind {
            OperationKind::Function => {
                let function_roles = link_index.find_function_roles(used_operation.operation_name);
                function_roles.is_some_and(|function_roles| function_roles.is_route_function)
                    || is_page_hook(file_typing, used_operation)
            }
            _ => used_operation.is_listed(file_typing, &linked_rules.route_operations),
        };
        if !is_route {
            return;
        }
        file_links.route_lines.push(used_operation.operation_fact.line);

        // read `'OrderController@index'` as an argument itself or as a value in an array
        let file_facts = file_typing.file_facts;
        for route_argument in file_facts.list_values(used_operation.argument_list) {
            if !seen_route_values.insert(*route_argument) {
                continue;
            }
            let array_items = match file_facts.expression(*route_argument) {
                Expression::Array(value_list) => file_facts.list_values(value_list),
                _ => &[],
            };

            // leave out the items that are read already
            let new_items = array_items
                .iter()
                .filter(|item_value| seen_route_values.insert(**item_value));

            // find the controller of each text such as `OrderController@index`
            for text_value in [route_argument].into_iter().chain(new_items) {
                let route_text = file_typing.read_text(*text_value);
                let Some((controller_name, _)) = route_text.and_then(|route_text| route_text.split_once(METHOD_MARK))
                else {
                    continue;
                };

                // add the file of the controller that stands before the mark
                let controller_paths = self.find_controller_paths(file_typing, controller_name);
                file_links.referenced_paths.extend(controller_paths);
            }
        }
    }

    /// Finds the files of a controller that a route names by its full name or by its name below the controllers'
    /// namespace.
    fn find_controller_paths<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        controller_name: &str,
    ) -> Vec<&'link str> {
        let link_index = file_typing.link_index;
        let project_id = file_typing.linked_file.project_id;
        let full_name = controller_name.trim_start_matches(NAME_SEPARATOR);
        let controller_namespace = &link_index.linked_rules.controller_namespace;
        let namespaced_name = format!("{controller_namespace}{NAME_SEPARATOR}{full_name}");

        // try the full name first
        let mut controller_paths = [full_name, namespaced_name.as_str()]
            .into_iter()
            .map(|class_text| self.find_class_paths(link_index, project_id, class_text));
        controller_paths
            .find(|class_paths| !class_paths.is_empty())
            .unwrap_or_default()
    }
}

/// Adds the lines of the attributes that register a route.
pub(super) fn add_attribute_routes(file_typing: &FileTyping<'_, '_>, file_links: &mut FileLinks<'_>) {
    let link_index = file_typing.link_index;

    // keep the attributes whose class registers a route
    let route_attributes = file_typing.file_facts.attributes.iter().filter(|attribute_fact| {
        let attribute_name = link_index.name_key(attribute_fact.class_name);
        link_index.linked_rules.attribute_role(attribute_name) == Some(AttributeRole::Route)
    });
    file_links
        .route_lines
        .extend(route_attributes.map(|route_attribute| route_attribute.line));
}

/// Says whether a call adds code to a hook that a page view or another request runs, as
/// `add_action('template_redirect', ...)` does.
fn is_page_hook(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> bool {
    let linked_rules = &file_typing.link_index.linked_rules;
    let function_name = file_typing.link_index.name_key(used_operation.operation_name);
    if !linked_rules.hook_functions.contains(&function_name) {
        return false;
    }

    // read the name of the hook
    let first_argument = file_typing.file_facts.list_values(used_operation.argument_list).first();
    let Some(hook_name) = first_argument.and_then(|hook_name| file_typing.read_text(*hook_name)) else {
        return false;
    };

    // compare the hook with each listed name. one that ends in `*` is the start of a hook's name
    let mut page_hooks = linked_rules.page_hooks.iter();
    page_hooks.any(|page_hook| match page_hook.strip_suffix(HOOK_START_MARK) {
        Some(hook_start) => hook_name.starts_with(hook_start),
        None => hook_name == page_hook,
    })
}

/// Lists the lines of the classes that handle requests, or run while one waits, with no route in the code. A class
/// whose code runs on a queue or on a command line does neither.
pub(super) fn list_controller_lines(file_typing: &FileTyping<'_, '_>) -> Vec<u32> {
    let link_index = file_typing.link_index;
    let types_in_order = (file_typing.linked_file.first_type_id..).zip(&file_typing.file_facts.types);
    let no_request_roles = ClassRoles::CONSOLE_CONTROLLER
        .join(ClassRoles::BACKGROUND)
        .join(ClassRoles::WORKER);

    // keep each class that is listed or named as one that handles requests
    let controller_types = types_in_order.filter(|(type_id, type_fact)| {
        let class_roles = link_index.class_roles(TypeRef::project(*type_id));
        type_fact.kind == TypeKind::Class
            && !class_roles.has(no_request_roles)
            && (class_roles.has(ClassRoles::CONTROLLER) || is_named_controller(file_typing, type_fact))
    });
    controller_types.map(|(_, type_fact)| type_fact.line).collect()
}

/// Says whether a class handles requests by its own name, by the name of a parent or by its namespace, such as
/// `App\Listeners`.
fn is_named_controller(file_typing: &FileTyping<'_, '_>, type_fact: &TypeFact) -> bool {
    let (name_table, linked_rules) = (&file_typing.link_index.name_table, &file_typing.link_index.linked_rules);
    let class_name = name_table.text(type_fact.name);

    // look for a listed part before the class's own name
    let mut namespace_parts = class_name.split(NAME_SEPARATOR).rev().skip(1);
    let is_in_namespace = namespace_parts.any(|namespace_part| {
        let mut request_namespaces = linked_rules.request_namespaces.iter();
        request_namespaces.any(|request_namespace| namespace_part.eq_ignore_ascii_case(request_namespace))
    });

    // look at the names of the parents too, because one outside the selection still shows its name
    let is_controller_name = |type_name: &FactId| {
        let lower_name = name_table.text(*type_name).to_ascii_lowercase();
        lower_name.ends_with(CONTROLLER_END)
    };
    is_in_namespace || is_controller_name(&type_fact.name) || type_fact.ancestor_names.iter().any(is_controller_name)
}

/// Finds the line where the code outside every function first reads what a visitor sent. The web server runs such a
/// file itself.
pub(super) fn find_request_line(file_typing: &FileTyping<'_, '_>, used_operations: &[UsedOperation]) -> Option<u32> {
    let is_request = |class_type: TypeRef| file_typing.link_index.class_roles(class_type).has(ClassRoles::REQUEST);
    let request_operations = used_operations.iter().filter(|used_operation| {
        let used_type = file_typing.value_type(used_operation.operation_fact.expression);
        used_operation.operation_fact.function == NO_FACT
            && (is_request(used_type.class) || is_request(used_operation.root_type.class))
    });

    // add the line of the first superglobal such as `$_GET`, which the list of operations leaves out
    let operation_lines = request_operations.map(|used_operation| used_operation.operation_fact.line);
    operation_lines.chain(file_typing.file_facts.request_line).min()
}
