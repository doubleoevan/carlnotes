//! Finds the lists of a component that grow with the data: what a request returns and what loads page after page.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use tree_sitter::Node;

use crate::component_syntax::nested_walk::list_ancestors;
use crate::repository_map::script_symbols::list_pattern_names;
use crate::syntax_tree::{MAXIMUM_LINKS, to_text};

/// Holds the names that a component gives to the rows of its requests.
#[derive(Debug, Default)]
pub struct GrowingLists<'text> {
    /// Names each list that a request fills or that takes in whole pages.
    list_names: HashSet<&'text str>,
    /// Holds the function in which a name stands for a response.
    response_scopes: HashMap<&'text str, Range<usize>>,
}

impl<'text> GrowingLists<'text> {
    /// Notes where the result of a request goes: into a name, into a list or into the callback of its promise. The
    /// request is the last open node.
    pub fn read_request(&mut self, open_nodes: &[Node<'_>], code: &'text str) {
        let Some(request) = open_nodes.last() else {
            return;
        };
        // each request in `Promise.all([…])` fills its own name
        let mut item_index = None;
        let mut ancestors = list_ancestors(open_nodes);
        for ancestor in ancestors.by_ref().take(8) {
            match ancestor.kind() {
                "array" => item_index = Some(find_item_index(ancestor, request.start_byte())),
                // `const { orders } = await load()`
                "variable_declarator" => {
                    let binding = ancestor.child_by_field_name("name");
                    if let Some(binding) = binding.and_then(|binding| find_item_binding(binding, item_index)) {
                        self.add_response(binding, enclosing_function_range(ancestors), code);
                    }
                    return;
                }
                // `orders.value = await load()`
                "assignment_expression" => {
                    let target = ancestor.child_by_field_name("left");
                    if let Some(target) = target.and_then(|target| find_item_binding(target, item_index)) {
                        self.add_response(target, enclosing_function_range(ancestors), code);
                    }
                    return;
                }
                // `axios.get(url).then((response) => { … })`
                "call_expression" => {
                    let callback = ancestor
                        .child_by_field_name("arguments")
                        .and_then(|list| list.named_child(0));
                    let callee = ancestor.child_by_field_name("function");

                    // the callback's first parameter is the response
                    if let Some(callback) = callback
                        && callee.is_some_and(|callee| to_text(callee, code).ends_with(".then"))
                        && let Some(response) = find_first_parameter(callback)
                            .and_then(|binding_names| find_item_binding(binding_names, item_index))
                    {
                        self.add_response(response, callback.byte_range(), code);
                    }
                }
                // any other node only passes the result on
                _ => {}
            }
        }
    }

    /// Notes each name of a binding as a list and as a response whose rows a later line can take.
    fn add_response(&mut self, binding: Node<'_>, response_scope: Range<usize>, code: &'text str) {
        let mut binding_names: Vec<_> = list_pattern_names(binding)
            .into_iter()
            .map(|name| to_text(name, code))
            .collect();
        // a member such as `state.orders` is no pattern
        if binding_names.is_empty() {
            binding_names.push(to_text(binding, code));
        }
        for name in binding_names.into_iter().map(to_list_name) {
            self.list_names.insert(name);
            self.response_scopes.insert(name, response_scope.clone());
        }
    }

    /// Notes a list that takes rows from a response or that keeps its rows and adds every row of another list. The
    /// assignment is the last open node.
    pub fn read_assignment(&mut self, target: Node<'_>, value: Node<'_>, open_nodes: &[Node<'_>], code: &'text str) {
        let response_scope = find_source_name(value, code).and_then(|name| self.response_scopes.get(name));
        let is_response_value =
            response_scope.is_some_and(|response_scope| response_scope.contains(&value.start_byte()));

        // rows that a person adds one by one are no page of a response
        if is_response_value
            || (adds_all_rows(value, to_text(target, code), code)
                && is_in_async_function_or_then_callback(open_nodes, code))
        {
            let binding_names = list_pattern_names(target).into_iter().map(|name| to_text(name, code));
            self.list_names.extend(binding_names.map(to_list_name));
            // keep the name of a member too
            self.list_names.insert(to_list_name(to_text(target, code)));
        }
    }

    /// Notes a list that takes in every row of another one, as in `orders.push(...page.items)`. The call is the last
    /// open node.
    pub fn read_push(&mut self, list_name: &'text str, open_nodes: &[Node<'_>], code: &str) {
        let first_argument = open_nodes
            .last()
            .and_then(|call| call.child_by_field_name("arguments"))
            .and_then(|list| list.named_child(0));
        // a push of one row grows with what a person does
        if first_argument.is_some_and(is_spread_of_rows) && is_in_async_function_or_then_callback(open_nodes, code) {
            self.list_names.insert(to_list_name(list_name));
        }
    }

    /// Says whether a rendered loop reads one of the lists.
    pub fn contains(&self, loop_list: &str) -> bool {
        self.list_names.contains(to_list_name(loop_list))
    }
}

/// Limits the items of a list that the reader counts.
const MAXIMUM_BINDING_ITEMS: usize = 16;

/// Returns the place of the item that holds an offset, counted by the commas before it. An item behind the limit has no
/// place that a binding names.
fn find_item_index(list: Node<'_>, offset: usize) -> usize {
    let mut comma_count = 0;
    let mut cursor = list.walk();
    for item in list.children(&mut cursor).take(2 * MAXIMUM_BINDING_ITEMS) {
        // the offset lies in this item
        if item.end_byte() > offset {
            return comma_count;
        }
        comma_count += usize::from(item.kind() == ",");
    }
    usize::MAX
}

/// Finds the part of a binding that one item of a list fills. A request outside a list fills the whole binding.
fn find_item_binding(binding: Node<'_>, item_index: Option<usize>) -> Option<Node<'_>> {
    let Some(item_index) = item_index else {
        return Some(binding);
    };
    if binding.kind() != "array_pattern" {
        return None;
    }

    // `const [orders, , count]` leaves out a place
    let mut comma_count = 0;
    let mut cursor = binding.walk();
    let mut items = binding.children(&mut cursor).take(2 * MAXIMUM_BINDING_ITEMS);
    items.find(|item| {
        comma_count += usize::from(item.kind() == ",");
        item.is_named() && comma_count == item_index
    })
}

/// Says whether a node is a function.
fn is_function(node: Node<'_>) -> bool {
    matches!(
        node.kind(),
        "function_declaration" | "function_expression" | "arrow_function" | "method_definition"
    )
}

/// Returns the range of the first function in a list of nodes, or everything if none is a function.
fn enclosing_function_range<'tree>(mut ancestors: impl Iterator<Item = Node<'tree>>) -> Range<usize> {
    let function = ancestors.find(|ancestor| is_function(*ancestor));
    function.map_or(0..usize::MAX, |function| function.byte_range())
}

/// Finds the first parameter of a callback.
fn find_first_parameter(callback: Node<'_>) -> Option<Node<'_>> {
    let parameter = callback.child_by_field_name("parameter").or_else(|| {
        let parameters = callback.child_by_field_name("parameters")?;
        parameters.named_child(0)
    })?;
    // TypeScript puts the name of a parameter into a pattern
    Some(parameter.child_by_field_name("pattern").unwrap_or(parameter))
}

/// Takes away what a script or a template writes around a list's name, such as `this.orders`, `orders.value` or
/// `$orders.data ?? []`.
fn to_list_name(list_text: &str) -> &str {
    let list_text = list_text.split(['?', '|']).next().unwrap_or(list_text);
    let list_name = list_text.trim_matches(['(', ')', ' ']).trim_start_matches("this.");
    let list_name = list_name.trim_start_matches('$').trim_end_matches(".value");
    list_name.trim_end_matches(".data").trim_end_matches(".value")
}

/// Finds the name that a value starts with, as `response` in `(await response.json()).items`.
fn find_source_name<'text>(value: Node<'_>, code: &'text str) -> Option<&'text str> {
    let mut node = value;
    for _ in 0..MAXIMUM_LINKS {
        node = match node.kind() {
            "identifier" => return Some(to_text(node, code)),
            // step into the value that the marks stand around
            "await_expression" | "parenthesized_expression" | "as_expression" | "non_null_expression" => {
                node.named_child(0)?
            }
            // step to the first part of a chain
            "member_expression" | "subscript_expression" => node.child_by_field_name("object")?,
            "call_expression" => node.child_by_field_name("function")?,
            "binary_expression" => node.child_by_field_name("left")?,
            _ => return None,
        };
    }
    None
}

/// Says whether a value holds the old rows of a list and every row of another one.
fn adds_all_rows(value: Node<'_>, list_text: &str, code: &str) -> bool {
    let is_same_list = |text: &str| to_list_name(text) == to_list_name(list_text);
    match value.kind() {
        // `orders = [...orders, ...page.items]`
        "array" => {
            let mut cursor = value.walk();
            let array_items: Vec<_> = value.named_children(&mut cursor).take(3).collect();
            let [first_rows, last_rows] = array_items.as_slice() else {
                return false;
            };

            // the old rows stand before or behind the new ones
            let uses_same_list = |rows: Node<'_>| {
                rows.named_child(0)
                    .is_some_and(|name| is_same_list(to_text(name, code)))
            };
            (uses_same_list(*first_rows) && is_spread_of_rows(*last_rows))
                || (uses_same_list(*last_rows) && is_spread_of_rows(*first_rows))
        }
        // `orders = orders.concat(page.items)`
        "call_expression" => {
            let callee = value
                .child_by_field_name("function")
                .map(|callee| to_text(callee, code));
            let added_rows = value
                .child_by_field_name("arguments")
                .and_then(|list| list.named_child(0));
            // compare the list before `concat` with the one that is written
            let list_name = callee.and_then(|callee| callee.strip_suffix(".concat"));
            list_name.is_some_and(is_same_list) && added_rows.is_some_and(is_named_value)
        }
        _ => false,
    }
}

/// Says whether an argument or an item takes in every row of a named list.
fn is_spread_of_rows(node: Node<'_>) -> bool {
    node.kind() == "spread_element" && node.named_child(0).is_some_and(is_named_value)
}

/// Says whether a value is a name or a member. A call such as `slice` or `map` can return a few rows.
fn is_named_value(node: Node<'_>) -> bool {
    matches!(node.kind(), "identifier" | "member_expression" | "subscript_expression")
}

/// Says whether the last open node runs in an async function or in the callback of a promise. Rows that a person picks
/// need neither.
fn is_in_async_function_or_then_callback(open_nodes: &[Node<'_>], code: &str) -> bool {
    let mut ancestors = list_ancestors(open_nodes).peekable();
    while let Some(ancestor) = ancestors.next() {
        if !is_function(ancestor) {
            continue;
        }
        // `async function loadMore() { … }`
        if ancestor.child(0).is_some_and(|keyword| keyword.kind() == "async") {
            return true;
        }
        // `load().then((page) => { … })`
        let is_callback_argument = ancestors.next_if(|owner| owner.kind() == "arguments").is_some();
        let callee = ancestors.peek().and_then(|call| call.child_by_field_name("function"));
        if is_callback_argument && callee.is_some_and(|callee| to_text(callee, code).ends_with(".then")) {
            return true;
        }
    }
    false
}
