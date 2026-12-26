//! Check executable template values and the server calls made by framework routes.
use super::component_script::ComponentScript;
use super::nested_walk::{NestedWalk, list_ancestors};
use crate::file_reading::FileReading;
use crate::import_resolver::ImportResolver;
use crate::read_result::SourceCandidate;
use crate::script_syntax::script_scopes::ScriptScopes;
use crate::static_checks::changing_value::{is_built_text, is_changing_value};
use crate::syntax_tree::to_text;
use std::collections::{BTreeMap, HashSet};
use tree_sitter::Node;

/// Says what a template does with `v-html`, `{@html}` or an `innerHTML` binding.
const RAW_HTML_OUTPUT: &str = "template output that is not escaped";

/// Limit framework rules to the code of the matching project.
pub fn path_is_framework_script(path: &str, resolver: &ImportResolver) -> bool {
    // Include the companion modules that use component syntax.
    path.ends_with(".svelte.ts")
        || path.ends_with(".svelte.js")
        || ((path.ends_with(".ts") || path.ends_with(".js"))
            && resolver
                .framework_projects
                .find(path)
                .is_some_and(|(_, project)| project.is_sveltekit || project.is_nuxt))
}

/// Recognize framework server modules separately from browser components.
pub fn is_server_path(path: &str) -> bool {
    path.split('/').any(|part| part == "server")
        || ["+server.", "+layout.server.", "+page.server.", "hooks.server."]
            .iter()
            .any(|prefix| crate::repository_path::to_file_name(path).starts_with(prefix))
}

/// Classify only the outer value. A sanitized substring cannot protect the rest of a concatenation.
fn is_safe_html(node: Node<'_>, code: &str) -> bool {
    let mut value = node;
    for _ in 0..8 {
        if !is_changing_value(value) {
            return true;
        }
        // Inspect only the expression that reaches the sink.
        match value.kind() {
            "call_expression" => {
                let Some(function) = value.child_by_field_name("function") else {
                    return false;
                };
                match to_text(function, code) {
                    "DOMPurify.sanitize" | "sanitizeHtml" => return true,
                    "computed" | "$derived" => {
                        let Some(inner) = value
                            .child_by_field_name("arguments")
                            .and_then(|args| args.named_child(0))
                        else {
                            return false;
                        };
                        value = inner;
                    }
                    _ => return false,
                }
            }
            "arrow_function" => {
                let Some(body) = value.child_by_field_name("body") else {
                    return false;
                };
                value = body;
            }
            "parenthesized_expression" | "as_expression" => {
                let Some(inner) = value.named_child(0) else {
                    return false;
                };
                value = inner;
            }
            _ => return false,
        }
    }
    false
}

/// Find the changing part of a browser URL before deciding it has a fixed origin.
fn has_known_origin(argument: Node<'_>, code: &str) -> bool {
    let mut prefix = argument;
    // Require the first literal to establish both the host and the path separator.
    for _ in 0..8 {
        if prefix.kind() != "binary_expression" {
            break;
        }
        let Some(left) = prefix.child_by_field_name("left") else {
            return false;
        };
        prefix = left;
        // Inspect only literal URL prefixes.
    }
    if !matches!(prefix.kind(), "string" | "template_string") {
        return false;
    }
    let text = to_text(prefix, code);
    let address = text.get(1..text.len().saturating_sub(1)).unwrap_or_default();
    // Exclude origins supplied by template values.
    if address.len() > 1
        && address.starts_with('/')
        && !address.starts_with("//")
        && !address.starts_with("/\\")
        && !address.starts_with("/${")
    {
        // Keep relative destinations on this origin.
        return true;
    }
    let Some((scheme, rest)) = address.split_once("://") else {
        // Leave unknown expressions untrusted.
        return false;
    };
    matches!(scheme, "https" | "http")
        && rest
            .split_once('/')
            .is_some_and(|(host, _)| !host.contains('$') && !host.is_empty())
}

/// Keep the rules' check names and original locations.
pub fn check_security(reading: &mut FileReading, component: Option<&ComponentScript>, code: &str, root: Node<'_>) {
    let path = &reading.source_file.path;
    let is_server = is_server_path(path);
    // Resolve raw values by binding, including shadowing in template loops.
    let scopes = component
        .filter(|script| !script.raw_html_values.is_empty())
        .map(|_| ScriptScopes::read(root, code, path.ends_with(".svelte")));
    let mut safe_bindings = HashSet::new();
    let mut known_sql_choices = HashSet::new();
    let mut suppressed_checks = HashSet::new();
    let mut additional_checks = BTreeMap::new();
    let mut unsafe_checks = HashSet::new();

    // Inspect calls and assignments by their parsed operands.
    let mut tree_walk = NestedWalk::new(root);
    while let Some(node) = tree_walk.next_node() {
        let line = node.start_position().row + 1;
        // Track declared values before examining their uses.
        if node.kind() == "variable_declarator"
            && let Some(value) = node.child_by_field_name("value")
            && let Some(name) = node.child_by_field_name("name")
            && let Some(scopes) = &scopes
            // Require an immutable declaration.
            && let Some(binding) = scopes.to_binding(name)
            && scopes.is_constant(binding)
            && is_safe_html(value, code)
        {
            safe_bindings.insert(binding);
        }
        // A choice between two literal field names introduces no arbitrary SQL.
        if node.kind() == "variable_declarator"
            && tree_walk
                .find_ancestor(1)
                .is_some_and(|parent| parent.child(0).is_some_and(|kind| kind.kind() == "const"))
            && let Some(value) = node.child_by_field_name("value")
            && value.kind() == "ternary_expression"
            && ["consequence", "alternative"].iter().all(|field| {
                // Check the initializer for a recognized safe source.
                value
                    .child_by_field_name(field)
                    .is_some_and(|part| !is_changing_value(part))
            })
            && let Some(name) = node.child_by_field_name("name")
        {
            // Remember the block that declares the choice.
            known_sql_choices.insert((tree_walk.find_ancestor(2), to_text(name, code)));
        }
        if matches!(node.kind(), "assignment_expression" | "augmented_assignment_expression")
            && let (Some(left), Some(right)) = (node.child_by_field_name("left"), node.child_by_field_name("right"))
            && (to_text(left, code).ends_with(".innerHTML") || to_text(left, code).ends_with(".outerHTML"))
        {
            // Exclude a known safe assignment.
            if is_safe_html(right, code) {
                suppressed_checks.insert((line, "rawHtml"));
            } else {
                unsafe_checks.insert((line, "rawHtml"));
            }
        }
        // Check calls separately from assignment sinks.
        if node.kind() != "call_expression" {
            continue;
        }
        let (Some(callee), Some(arguments)) = (
            node.child_by_field_name("function"),
            node.child_by_field_name("arguments"),
        ) else {
            continue;
        };
        let Some(first) = arguments.named_child(0) else {
            continue;
        };
        // Read the callee at its original position.
        let name = to_text(callee, code).trim_start_matches("await ");
        let method = name.rsplit('.').next().unwrap_or_default();
        match method {
            "raw" if name == "$state.raw" => {
                suppressed_checks.insert((line, "rawQuery"));
            }
            "raw" | "unsafe" | "$executeRawUnsafe" | "$queryRawUnsafe" | "query" | "execute" => {
                unsafe_checks.insert((line, "rawQuery"));
            }
            "insertAdjacentHTML" if arguments.named_child(1).is_some_and(|value| !is_safe_html(value, code)) => {
                // Keep one raw HTML observation per line.
                additional_checks.insert((line, "rawHtml"), method);
            }
            "prepare" | "exec" if is_server && is_built_text(first) && is_changing_value(first) => {
                let container = list_ancestors(tree_walk.open_nodes())
                    .take(32)
                    .find(|parent| matches!(parent.kind(), "statement_block" | "program"));
                if first.kind() == "template_string"
                    && first
                        .named_children(&mut first.walk())
                        .filter(|piece| piece.kind() == "template_substitution")
                        .all(|part| {
                            // Inspect the expression inside an interpolation.
                            part.named_child(0)
                                .is_some_and(|key| known_sql_choices.contains(&(container, to_text(key, code))))
                        })
                {
                    continue;
                }
                // Distinguish query text from bound values.
                let query = to_text(first, code).trim_start_matches(['\'', '"', '`', ' ']);
                if query.split_whitespace().next().is_some_and(|word| {
                    matches!(
                        word.to_ascii_lowercase().as_str(),
                        "select" | "insert" | "delete" | "update" | "with" | "alter" | "create"
                    )
                }) {
                    additional_checks.insert((line, "rawQuery"), method);
                }
            }
            "fetch" | "$fetch" if is_changing_value(first) => {
                if !is_server && has_known_origin(first, code) {
                    suppressed_checks.insert((line, "requestUrl"));
                } else if method == "$fetch" && is_server {
                    additional_checks.insert((line, "requestUrl"), method);
                } else {
                    // Preserve the request destination as evidence.
                    unsafe_checks.insert((line, "requestUrl"));
                }
            }
            _ => {}
        }
    }

    // Map raw values to their expression nodes without treating literal HTML as code.
    if let Some(component) = component {
        for span in &component.raw_html_values {
            let Some(value) = code.get(span.clone()) else {
                continue;
            };
            let offset = span.start + value.len() - value.trim_start().len();
            // Trim the expression without shifting its location.
            let end = span.start + value.trim_end().len();
            if offset >= end {
                continue;
            }
            // Look up this occurrence in its own scope.
            if let Some(expression) = root.named_descendant_for_byte_range(offset, end)
                && (component.loop_html_offsets.binary_search(&span.start).is_ok()
                    || !scopes
                        .as_ref()
                        .and_then(|names| names.to_binding(expression))
                        .is_some_and(|binding| safe_bindings.contains(&binding)))
                && !is_safe_html(expression, code)
            {
                // Point raw HTML findings to the expression line.
                additional_checks.insert((expression.start_position().row + 1, "rawHtml"), RAW_HTML_OUTPUT);
            }
        }
    }
    reading.candidates.retain(|candidate| {
        // Keep a separate unsafe operation on the same line.
        let key = (candidate.line, &*candidate.check_name);
        !suppressed_checks.contains(&key) || unsafe_checks.contains(&key)
    });
    for ((line, check), operation_text) in additional_checks {
        // Route the operation to its existing Security subject.
        let subject = if check == "requestUrl" {
            "inputHandling"
        } else {
            "injection"
        };
        reading.candidates.push(SourceCandidate {
            path: path.as_str().into(),
            line,
            check_name: check.into(),
            subject: subject.into(),
            check_observation: Some(operation_text.into()),
            query_location: None,
            has_request_data: false,
        });
    }
}
