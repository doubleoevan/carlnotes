//! Holds the rule file of the code that handles requests as its lists of names.

use serde::Deserialize;

use crate::linked_checks::TypeOperations;

/// Names the routes, the controllers, the hooks that a page view runs and the types that hold what a visitor sent.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct RequestRule {
    /// Lists the calls that register a route.
    pub route_operations: Vec<TypeOperations>,
    /// Lists the functions that register a route.
    pub route_functions: Vec<String>,
    /// Lists the attributes that register a route.
    pub route_attributes: Vec<String>,
    /// Lists the functions that add code to a hook of a framework.
    pub hook_functions: Vec<String>,
    /// Lists the hooks that a page view or another request runs. One that ends in `*` is the start of a hook's name.
    pub page_hooks: Vec<String>,
    /// Lists the classes that handle requests or run while one waits, besides those that are named a controller.
    pub controller_types: Vec<String>,
    /// Lists the controllers whose public properties a browser can set.
    pub browser_component_types: Vec<String>,
    /// Lists the parts of a namespace whose classes do the same.
    pub request_namespaces: Vec<String>,
    /// Lists the controllers of a command line, which handle no request.
    pub console_controller_types: Vec<String>,
    /// Holds the namespace of the controllers that a route names by a short name.
    pub controller_namespace: String,
    /// Lists the types and the functions that hold what a visitor sent.
    pub request_types: Vec<String>,
}
