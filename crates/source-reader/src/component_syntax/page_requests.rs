//! Trace requests that a component starts, repeating rows and serial page reads.
use super::component_script::ComponentScript;
use crate::file_reading::FileReading;
use crate::read_result::SourceCandidate;
mod growing_lists;
mod request_waits;
mod row_requests;
use super::nested_walk::{NestedWalk, list_ancestors};
use crate::syntax_tree::{MAXIMUM_LINKS, to_line, to_text};
use growing_lists::GrowingLists;
use request_waits::check_request_order;
pub use row_requests::link_requests;
use std::collections::{HashMap, HashSet};
use tree_sitter::Node;

/// Keep the bounded work needed to join a row to its caller.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PageRequests {
    /// First request that runs for each component instance.
    startup_request_line: Option<usize>,
    /// Requests reached through a named helper.
    helpers: HashMap<String, usize>,
    /// Lines where an element is rendered repeatedly.
    repeated: HashMap<String, Vec<usize>>,
    /// A call at startup may use another file's helper.
    startup_call_lines: Vec<usize>,
}

/// A method or bare request name understood by the framework.
fn is_request(name: &str) -> bool {
    let name = name.trim_start_matches("await ").trim_start_matches("this.");
    matches!(
        name,
        "fetch"
            | "$fetch"
            | "ofetch"
            | "useFetch"
            | "useLazyFetch"
            | "useAsyncData"
            | "useQuery"
            | "createQuery"
            | "axios"
            | "ky"
            | "got"
            | "event.fetch"
    ) || name.split_once('.').is_some_and(|(object, method)| {
        matches!(
            object,
            "axios" | "ky" | "got" | "$http" | "$axios" | "$api" | "supabase" | "trpc"
        ) && !matches!(method, "create" | "defaults")
    })
}

/// Find which page operation runs a piece of code, from the nodes around it. An event callback is deferred.
fn execution_scope<'text>(mut ancestors: impl Iterator<Item = Node<'text>>, code: &'text str) -> Option<&'text str> {
    while let Some(ancestor) = ancestors.next() {
        match ancestor.kind() {
            "function_declaration" | "method_definition" => {
                return ancestor.child_by_field_name("name").map(|name| to_text(name, code));
            }
            "function_expression" | "arrow_function" => {
                let owner = ancestors.next()?;
                if owner.kind() == "arguments" {
                    let call = ancestors.next()?;
                    return call.child_by_field_name("function").map(|callee| to_text(callee, code));
                }
                // Identify the hook that receives this callback.
                return owner
                    .child_by_field_name("name")
                    .or_else(|| owner.child_by_field_name("key"))
                    .map(|name| to_text(name, code));
            }
            "program" => return Some("module"),
            _ => {}
        }
    }
    None
}

/// The component runs this scope as it starts.
fn is_startup(scope: &str) -> bool {
    matches!(
        scope,
        "setup"
            | "mounted"
            | "created"
            | "onMount"
            | "onMounted"
            | "asyncData"
            | "useAsyncData"
            | "$effect"
            | "$effect.pre"
            | "watchEffect"
            | "load"
    )
}

/// Create the same candidate shape as the existing script checks.
fn page_candidate(path: &str, line: usize, check: &str, observation: &str) -> SourceCandidate {
    SourceCandidate {
        path: path.into(),
        line,
        check_name: check.into(),
        subject: "frontendRenderingAndBundle".into(),
        check_observation: Some(observation.into()),
        query_location: None,
        has_request_data: false,
    }
}

/// Read only the startup and loop operations of this file.
pub fn read_requests(root: Node<'_>, code: &str, component: Option<&ComponentScript>, reading: &mut FileReading) {
    let mut page_requests = PageRequests::default();
    let mut request_lines = HashSet::new();
    let mut mount_callback_names = Vec::new();
    let mut startup_helper_names = HashSet::new();
    let mut reactive_lists = HashSet::new();
    // Track every list that grows for the watcher, and what requests load for the rendered loops.
    let mut lists_with_added_rows = HashSet::new();
    let mut growing_lists = GrowingLists::default();
    let mut deep_watchers = Vec::new();
    let mut rendered_lists = Vec::new();
    let path = &reading.source_file.path;
    let mut repeated_calls = Vec::new();
    // Prepare the original template loop boundaries.
    let mut repeated_ranges = component
        .map(|script| script.repeated_elements.clone())
        .unwrap_or_default();
    repeated_ranges.sort_by_key(|span| span.start);
    // Carry the outer boundary through nested loops.
    let mut outer_loop_end = 0;
    for span in &mut repeated_ranges {
        outer_loop_end = outer_loop_end.max(span.end);
        span.end = outer_loop_end;
    }
    // Scan loop boundaries in template order.
    let mut remaining_bytes = code.len().saturating_mul(4);
    let mut loop_ranges = repeated_ranges.iter().peekable();
    let mut current_loop_end = 0;
    let mut next_line = 1;

    // Match the tags' original positions, including nested loops.
    if let Some(script) = component {
        let mut offset = 0;
        for tag in &script.template_tags {
            while loop_ranges.peek().is_some_and(|span| span.start <= tag.offset) {
                // Extend the active loop through nested lists.
                if let Some(span) = loop_ranges.next() {
                    current_loop_end = current_loop_end.max(span.end);
                }
            }
            // Count newlines only since the last tag.
            next_line += code.as_bytes()[offset..tag.offset]
                .iter()
                .filter(|byte| **byte == b'\n')
                .count();
            offset = tag.offset;
            if tag.offset < current_loop_end {
                // Remember only the tags inside the rendered loop.
                let tag_name = super::imported_tags::to_component_name(&tag.name);
                page_requests.repeated.entry(tag_name).or_default().push(next_line);
            }
        }
    }

    // Track genuine list declarations and requests in the enclosing scope.
    let mut tree_walk = NestedWalk::new(root);
    while let Some(node) = tree_walk.next_node() {
        // Check explicit list initializers.
        if node.kind() == "variable_declarator"
            && let Some(binding) = node.child_by_field_name("name")
            && let Some(value) = node.child_by_field_name("value")
        {
            growing_lists.read_assignment(binding, value, tree_walk.open_nodes(), code);
            let text = to_text(value, code);
            // Recognize reactive arrays near the start of the value.
            if (text.starts_with("ref") || text.starts_with("$state"))
                && text
                    .get(..text.len().min(100))
                    .is_some_and(|prefix| prefix.contains("[]"))
            {
                // Keep the binding for a later watcher.
                reactive_lists.insert(to_text(binding, code));
            }
        }
        // Follow a response or a new page into a list.
        if node.kind() == "assignment_expression"
            && let Some(target) = node.child_by_field_name("left")
            && let Some(value) = node.child_by_field_name("right")
        {
            growing_lists.read_assignment(target, value, tree_walk.open_nodes(), code);
        }

        // A loop of the script renders nothing. Keep only the loops that stand for a part of the template.
        if matches!(node.kind(), "for_in_statement" | "while_statement")
            && let Some(list) = node
                .child_by_field_name("right")
                .or_else(|| node.child_by_field_name("condition"))
            && component.is_some_and(|script| {
                // The template's code lies outside every script block.
                !script
                    .script_blocks
                    .iter()
                    .any(|block| block.contains(&node.start_byte()))
            })
        {
            // Remember the list expression at its original line.
            rendered_lists.push((to_text(list, code), to_line(list)));
        }
        if node.kind() != "call_expression" {
            continue;
        }
        // Read the actual callee without evaluating it.
        let Some(function) = node.child_by_field_name("function") else {
            continue;
        };
        let callee = to_text(function, code);
        let line = to_line(function);
        // Count the full argument text before a request or watcher can scan a nested call again.
        let is_request_call = is_request(callee);
        let inspected_bytes = if is_request_call || callee == "watch" {
            node.byte_range().len()
        } else {
            callee.len()
        };
        // Keep earlier facts when a dense expression exhausts this file's allowance.
        let Some(remaining) = remaining_bytes.checked_sub(inspected_bytes) else {
            break;
        };
        remaining_bytes = remaining;
        // An array declaration alone says nothing about how large it can grow.
        if let Some(target) = callee.strip_suffix(".push").or_else(|| callee.strip_suffix(".unshift")) {
            lists_with_added_rows.insert(target.trim_end_matches(".value"));
            growing_lists.read_push(target, tree_walk.open_nodes(), code);
        }
        if is_request_call && let Some(arguments) = node.child_by_field_name("arguments") {
            // Ignore explicit paging and mutation options.
            let request_arguments = to_text(arguments, code);
            if !["limit", "cursor", "page", "offset", "perPage", "take", "method"]
                .iter()
                .any(|bound| request_arguments.contains(bound))
            {
                growing_lists.read_request(tree_walk.open_nodes(), code);
            }
        }
        // Look for a watcher on a named collection.
        if callee == "watch"
            && let Some(args) = node.child_by_field_name("arguments")
            && let Some(input) = args.named_child(0)
            && input.kind() == "identifier"
        {
            let body = to_text(args, code);
            // Require both a deep subscription and a full write.
            if body.contains("deep: true")
                && body.contains("JSON.stringify(")
                && (body.contains(".setItem(") || body.contains("fetch(") || body.contains(".send("))
            {
                deep_watchers.push((to_text(input, code), line));
            }
        }
        // Separate immediately executed work from callbacks.
        let Some(scope) = execution_scope(list_ancestors(tree_walk.open_nodes()), code) else {
            continue;
        };
        // A module-level initializer runs once, even when the template creates many rows.
        let offset = node.start_byte();
        if scope == "module"
            && component.is_some_and(|script| {
                // Exclude initialization outside the component lifetime.
                script.script_blocks.iter().any(|span| span.contains(&offset))
                    && !script.instance_blocks.iter().any(|span| span.contains(&offset))
            })
        {
            continue;
        }
        // Treat remaining top-level calls as instance work.
        let scope = if scope == "module" {
            "setup"
        } else {
            scope
        };
        // Retain the original request location.
        if is_request_call {
            request_lines.insert(line);
        }
        // Record helper requests for a later startup call.
        if !is_startup(scope) {
            if is_request_call {
                page_requests.helpers.entry(scope.to_owned()).or_insert(line);
            }
            continue;
        }

        // Calls in a transformed loop run while rendering, never at the click of a button.
        let next_loop_index = repeated_ranges.partition_point(|span| span.start <= offset);
        if next_loop_index > 0 && repeated_ranges[next_loop_index - 1].contains(&offset) {
            repeated_calls.push((line, callee, is_request_call));
        } else if is_request_call {
            // Keep the first request executed for the component.
            page_requests.startup_request_line.get_or_insert(line);
        } else {
            startup_helper_names.insert(callee.trim_start_matches("this."));
            page_requests.startup_call_lines.push(line);
        }
        // Check hooks passed a named function.
        if matches!(callee, "onMount" | "onMounted")
            && let Some(callback) = node
                .child_by_field_name("arguments")
                .and_then(|args| args.named_child(0))
            && callback.kind() == "identifier"
        {
            // Remember the callback until all helpers are known.
            mount_callback_names.push(to_text(callback, code));
        }
    }
    for (name, line) in deep_watchers {
        if (lists_with_added_rows.contains(name) || growing_lists.contains(name)) && reactive_lists.contains(name) {
            reading.candidates.push(page_candidate(
                path,
                line,
                "unboundedRead",
                "Deep watcher writes the full list on each change",
            ));
        }
    }
    // Check for virtual windows once across all growing lists in this component.
    let has_virtual_list = component.is_some_and(|script| {
        script
            .template_tags
            .iter()
            .any(|tag| tag.name.to_lowercase().contains("virtual"))
    });
    for (name, line) in rendered_lists {
        if growing_lists.contains(name) && !has_virtual_list {
            // Report the list at its rendering loop.
            reading.candidates.push(page_candidate(
                path,
                line,
                "unboundedRead",
                "A growing list reaches the rendering loop without a window",
            ));
        }
    }
    // Choose a stable helper line when several hooks can initiate the request.
    if page_requests.startup_request_line.is_none() {
        page_requests.startup_request_line = startup_helper_names
            .into_iter()
            .chain(mount_callback_names)
            .filter_map(|name| page_requests.helpers.get(name).copied())
            .min();
    }
    // Report a helper only when the loop calls it during rendering.
    for (line, callee, is_request_call) in repeated_calls {
        if is_request_call || page_requests.helpers.contains_key(callee) {
            reading.candidates.push(page_candidate(
                path,
                line,
                "loopQuery",
                "A rendered loop starts one request per item",
            ));
        }
    }
    if request_lines.len() >= 2 {
        check_request_order(root, code, reading, &request_lines, component.is_some());
    }
    // A known direct request takes precedence over calls through imported helpers.
    if page_requests.startup_request_line.is_some() {
        page_requests.startup_call_lines = Vec::new();
    } else {
        page_requests.startup_call_lines.sort_unstable();
        page_requests.startup_call_lines.dedup();
    }
    // Keep only facts another component can use.
    if !page_requests.repeated.is_empty()
        || page_requests.startup_request_line.is_some()
        || !page_requests.helpers.is_empty()
        || !page_requests.startup_call_lines.is_empty()
    {
        reading.page_requests = Some(std::sync::Arc::new(page_requests));
    }
}
