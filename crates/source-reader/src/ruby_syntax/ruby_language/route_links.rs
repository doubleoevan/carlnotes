//! Links the routes of a Ruby project to the controllers that handle them, and lists the lines that handle a request.

use super::RubyLanguage;
use super::declared_relations::find_option_value;
use super::page_outputs::requires_any_gem;
use super::project_paths::ProjectPaths;
use crate::name_table::{FactId, NO_FACT};
use crate::repository_path::strip_folder;
use crate::ruby_syntax::relation_names::to_plural;
use crate::ruby_syntax::ruby_reader::declared_methods::REQUEST_HANDLER_MARK;
use crate::type_ref::TypeRef;
use crate::untyped_languages::facts::{AttributeTarget, Expression, TypeKind};
use crate::untyped_languages::file_links::FileLinks;
use crate::untyped_languages::name_roles::ClassRoles;
use crate::untyped_languages::used_operations::{OperationKind, UsedOperation};
use crate::untyped_languages::value_typing::FileTyping;

/// Names the file of a project that declares its routes.
const ROUTE_FILE: &str = "config/routes.rb";

/// Names the folder of the route files that `draw :api` reads.
const ROUTE_FOLDER: &str = "config/routes";

/// Names the function that reads another route file.
const DRAW_FUNCTION: &str = "draw";

/// Names the gem whose scripts register a route by a function.
const SCRIPT_ROUTE_GEM: &str = "sinatra";

/// Limits the closures around one route.
const MAXIMUM_OUTER_CLOSURES: usize = 16;

/// Holds what the closures around a route say about its controller.
#[derive(Debug, Default)]
struct RouteScope<'link> {
    /// Lists the modules of the controller from the outside in.
    module_names: Vec<&'link str>,
    /// Names the controller that the innermost closure gives its routes.
    controller_name: Option<&'link str>,
    /// Names the slice of a Hanami app.
    slice_name: Option<&'link str>,
}

impl RubyLanguage<'_> {
    /// Adds the lines of a file's routes and the controllers behind them. A file with no route lists the classes that
    /// handle a request.
    pub(super) fn add_routes<'link>(
        &self,
        file_typing: &FileTyping<'link, '_>,
        used_operations: &[UsedOperation],
        file_links: &mut FileLinks<'link>,
    ) {
        let link_index = file_typing.link_index;
        let file_path = file_typing.linked_file.path;
        let (project_folder, project_id) = link_index.linked_projects.find_project_folder(file_path);
        let is_route_file = strip_folder(file_path, project_folder).is_some_and(|project_path| {
            project_path == ROUTE_FILE || strip_folder(project_path, ROUTE_FOLDER).is_some()
        });

        // read the functions of the route file of Rails and Hanami, and those of a script that uses Sinatra
        let is_script = !is_route_file
            && (self.ruby_projects.declares_gem(project_id, SCRIPT_ROUTE_GEM)
                || requires_any_gem(file_typing, &[SCRIPT_ROUTE_GEM]));
        let project_paths = &self.ruby_declarations.borrow().project_paths;
        for used_operation in used_operations {
            // tell a route by its function or by the class that it is called on
            let has_route_name = link_index
                .find_function_roles(used_operation.operation_name)
                .is_some_and(|function_roles| function_roles.is_route_function);

            // ask for a call with no object in a route file, and for a call on a library's class or a script's function
            // elsewhere
            let is_route = if is_route_file {
                has_route_name && used_operation.is_function_call(file_typing)
            } else {
                used_operation.is_listed(file_typing, &link_index.linked_rules.route_operations)
                    || is_script && has_route_name && is_script_route(file_typing, used_operation)
            };

            // keep the line, and the files that handle the route
            if is_route {
                file_links.route_lines.push(used_operation.operation_fact.line);
            }
            if is_route_file {
                add_handling_files(project_paths, file_typing, used_operation, file_links);
            }
        }

        // look for the classes that handle requests if no route names a line
        if file_links.route_lines.is_empty() && !is_route_file {
            file_links.route_lines.extend(list_request_lines(file_typing));
        }
    }
}

/// Says whether a script registers a route: `get "/rentals" do`.
fn is_script_route(file_typing: &FileTyping<'_, '_>, used_operation: &UsedOperation) -> bool {
    let argument_values = file_typing.file_facts.list_values(used_operation.argument_list);
    used_operation.operation_kind == OperationKind::Function
        && used_operation.has_block(file_typing)
        && argument_values.len() > 1
}

/// Adds the controllers of a route and the route file that `draw` names.
fn add_handling_files<'link>(
    project_paths: &ProjectPaths,
    file_typing: &FileTyping<'link, '_>,
    used_operation: &UsedOperation,
    file_links: &mut FileLinks<'link>,
) {
    if !used_operation.is_function_call(file_typing) {
        return;
    }

    // read the names before the options
    let link_index = file_typing.link_index;
    let argument_list = used_operation.argument_list;
    let file_facts = file_typing.file_facts;
    let route_names: Vec<&str> = file_facts
        .list_values(argument_list)
        .iter()
        .filter_map(|argument_value| read_text_or_symbol(file_typing, *argument_value))
        .collect();

    // name the controllers by the kind of the route
    let route_scope = read_route_scope(file_typing, used_operation.operation_fact.context);
    let controller_option = find_call_option(file_typing, argument_list, "controller")
        .and_then(|controller_value| read_text_or_symbol(file_typing, controller_value));
    let mut handling_paths = Vec::new();
    match link_index.name_table.text(used_operation.operation_name) {
        DRAW_FUNCTION => handling_paths.extend(
            route_names
                .iter()
                .map(|route_name| format!("{ROUTE_FOLDER}/{route_name}.rb")),
        ),
        "resources" | "resource" if controller_option.is_some() => {
            handling_paths
                .extend(controller_option.map(|controller_name| route_scope.to_controller_path(controller_name)));
        }
        "resources" => handling_paths.extend(
            route_names
                .iter()
                .map(|route_name| route_scope.to_controller_path(route_name)),
        ),
        "resource" => {
            handling_paths.extend(
                route_names
                    .iter()
                    .map(|route_name| route_scope.to_controller_path(&to_plural(route_name))),
            );
        }

        // read the controllers that the application gives to Devise
        "devise_for" => {
            let controller_names = find_call_option(file_typing, argument_list, "controllers")
                .map(|controller_values| list_hash_names(file_typing, controller_values));
            let controller_names = controller_names.unwrap_or_default().into_iter();
            handling_paths
                .extend(controller_names.map(|controller_name| route_scope.to_controller_path(controller_name)));
        }

        // read the action that a single route names
        _ => {
            let target_value = find_call_option(file_typing, argument_list, "to")
                .or_else(|| find_route_target(file_typing, argument_list));
            let target_text = target_value.and_then(|target_value| read_text_or_symbol(file_typing, target_value));
            let controller_name = controller_option.or(route_scope.controller_name);
            let handling_path = match (target_text, controller_name) {
                (Some(target_text), _) => route_scope.to_handling_path(target_text),
                (None, Some(controller_name)) => Some(route_scope.to_controller_path(controller_name)),
                (None, None) => route_names
                    .first()
                    .and_then(|route_path| route_scope.to_handling_path(route_path)),
            };
            handling_paths.extend(handling_path);
        }
    }

    // take the file of the project itself before the ones of its engines
    let project_id = file_typing.linked_file.project_id;
    let selected_paths = handling_paths
        .iter()
        .filter_map(|handling_path| project_paths.find_file(link_index, project_id, handling_path));
    file_links.referenced_paths.extend(selected_paths);
}

impl RouteScope<'_> {
    /// Returns the path of a controller below its project: `app/controllers/admin/rentals_controller.rb`.
    fn to_controller_path(&self, controller_name: &str) -> String {
        let mut folder_names: Vec<&str> = vec!["app/controllers"];
        match controller_name.strip_prefix('/') {
            Some(absolute_name) => folder_names.push(absolute_name),
            None => {
                folder_names.extend(&self.module_names);
                folder_names.push(controller_name);
            }
        }
        format!("{}_controller.rb", folder_names.join("/"))
    }

    /// Returns the path behind a target: `rentals#index` of Rails, or `rentals.index` of Hanami, whose action has a
    /// file of its own. A path such as `rentals/index` names a controller and an action too.
    fn to_handling_path(&self, target_text: &str) -> Option<String> {
        if let Some((controller_name, _)) = target_text.split_once('#') {
            return Some(self.to_controller_path(controller_name));
        }

        // lead to the file of the action
        if let Some((action_folder, action_name)) = target_text.rsplit_once('.') {
            let app_folder = self
                .slice_name
                .map_or_else(|| "app".to_owned(), |slice_name| format!("slices/{slice_name}"));
            let action_folder = action_folder.replace('.', "/");
            return Some(format!("{app_folder}/actions/{action_folder}/{action_name}.rb"));
        }

        // lead to the controller of a path
        let (controller_name, _) = target_text.trim_start_matches('/').split_once('/')?;
        Some(self.to_controller_path(controller_name))
    }
}

/// Reads the closures around a route from the inside out.
fn read_route_scope<'link>(file_typing: &FileTyping<'link, '_>, innermost_context: FactId) -> RouteScope<'link> {
    let link_index = file_typing.link_index;
    let mut route_scope = RouteScope::default();
    let mut next_context = innermost_context;
    for _ in 0..MAXIMUM_OUTER_CLOSURES {
        let Some(outer_context) = file_typing.file_facts.contexts.get(next_context as usize) else {
            break;
        };

        // go on with the closure around this one
        next_context = outer_context.parent;
        let Some(outer_call) = UsedOperation::read_call(file_typing, outer_context.list_or_call) else {
            continue;
        };

        // read the name before the options, and the options themselves
        let argument_list = outer_call.argument_list;
        let first_argument = file_typing.file_facts.list_values(argument_list).first();
        let first_name = first_argument.and_then(|first_argument| read_text_or_symbol(file_typing, *first_argument));
        let read_scope_option = |option_name| {
            find_call_option(file_typing, argument_list, option_name)
                .and_then(|option_value| read_text_or_symbol(file_typing, option_value))
        };
        let module_name = read_scope_option("module");

        // keep what the call around the route says
        match link_index.name_table.text(outer_call.operation_name) {
            "namespace" => route_scope.module_names.extend(module_name.or(first_name)),
            "slice" => route_scope.slice_name = route_scope.slice_name.or(first_name),
            "controller" => route_scope.controller_name = route_scope.controller_name.or(first_name),

            // read the options of `scope`, `resources` and any other call
            _ => {
                route_scope.module_names.extend(module_name);
                route_scope.controller_name = route_scope.controller_name.or_else(|| read_scope_option("controller"));
            }
        }
    }

    // put the outermost module first
    route_scope.module_names.reverse();
    route_scope
}

/// Returns a text or a symbol.
pub(super) fn read_text_or_symbol<'link>(
    file_typing: &FileTyping<'link, '_>,
    name_value: FactId,
) -> Option<&'link str> {
    match file_typing.file_facts.expression(name_value) {
        Expression::Text(text_id) => Some(file_typing.link_index.name_table.text(text_id)),
        _ => None,
    }
}

/// Finds the value of an option among the arguments of a call.
pub(super) fn find_call_option(
    file_typing: &FileTyping<'_, '_>,
    argument_list: FactId,
    option_name: &str,
) -> Option<FactId> {
    let file_facts = file_typing.file_facts;
    let argument_values = file_facts.list_values(argument_list);
    find_option_value(file_typing.link_index, file_facts, argument_values, option_name)
}

/// Finds the target of `get "/rates" => "rates#show"`.
fn find_route_target(file_typing: &FileTyping<'_, '_>, argument_list: FactId) -> Option<FactId> {
    let mut argument_values = file_typing.file_facts.list_values(argument_list).iter();
    argument_values.find_map(
        |argument_value| match file_typing.file_facts.expression(*argument_value) {
            Expression::NamedArgument { argument_value, .. } => read_text_or_symbol(file_typing, argument_value)
                .and_then(|target_text| target_text.contains('#').then_some(argument_value)),
            _ => None,
        },
    )
}

/// Lists the texts that a hash holds, such as the controllers of `controllers: { sessions: "users/sessions" }`.
fn list_hash_names<'link>(file_typing: &FileTyping<'link, '_>, hash_value: FactId) -> Vec<&'link str> {
    let Expression::Array(value_list) = file_typing.file_facts.expression(hash_value) else {
        return Vec::new();
    };

    // read the items of the hash
    let (item_pairs, _) = file_typing.file_facts.list_values(value_list).as_chunks::<2>();
    item_pairs
        .iter()
        .filter_map(|[_, item_value]| read_text_or_symbol(file_typing, *item_value))
        .collect()
}

/// Lists the lines of the classes that handle a request with no route beside them: controllers, channels, actions and
/// the middleware of Rack.
fn list_request_lines(file_typing: &FileTyping<'_, '_>) -> Vec<u32> {
    let (link_index, file_facts) = (file_typing.link_index, file_typing.file_facts);
    let request_attributes = file_facts.attributes.iter().filter(|attribute_fact| {
        let attribute_name = link_index.name_table.text(attribute_fact.class_name);
        attribute_name == REQUEST_HANDLER_MARK
    });
    let rack_types: Vec<AttributeTarget> = request_attributes.map(|attribute_fact| attribute_fact.target).collect();

    // leave out a class whose code runs on a queue
    let no_request_roles = ClassRoles::BACKGROUND.join(ClassRoles::WORKER);

    // look at each class that the file declares
    let types_in_order = (0..NO_FACT).zip(&file_facts.types);
    let request_types = types_in_order.filter(|(type_index, type_fact)| {
        let type_id = file_typing.linked_file.first_type_id + type_index;
        let class_roles = link_index.class_roles(TypeRef::project(type_id));

        // accept a controller and a class that Rack calls
        let handles_requests =
            class_roles.has(ClassRoles::CONTROLLER) || rack_types.contains(&AttributeTarget::Type(*type_index));
        type_fact.kind == TypeKind::Class && !class_roles.has(no_request_roles) && handles_requests
    });
    request_types.map(|(_, type_fact)| type_fact.line).collect()
}
