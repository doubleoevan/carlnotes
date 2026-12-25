//! Reads a Vue or a Svelte component as one script. The markup becomes blank and each piece of code stays where it
//! stands, so every line and every offset is the component's own.

pub mod code_in_place;
pub mod component_script;
pub mod declared_names;
pub mod framework_links;
pub mod framework_projects;
pub mod imported_tags;
// Match dependency owners separately from tag parsing.
pub mod library_tags;
pub mod markup_scanner;
// Keep the nodes around each node for the checks that need them.
pub mod nested_walk;
pub mod page_requests;
pub mod reactive_symbols;
pub mod script_expression;
pub mod security_checks;
pub mod svelte_component;
pub mod vue_component;
