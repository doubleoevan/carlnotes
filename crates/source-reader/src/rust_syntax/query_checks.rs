//! Checks a database query: whether a value of unknown type runs it, whether a loop runs it for each turn and whether
//! it limits its rows.

use tree_sitter::Node;

use super::Reader;
use super::expressions::{to_called_node, to_method_chain, unwrap_value};
use super::operation_rules::RustRule;
use super::operations::Operation;
use super::query_text::{is_query_text, is_unlimited_select, to_bare_query};
use super::values::{PASS_THROUGH_METHODS, has_limit_word, has_row_limit};
use crate::syntax_tree::{to_syntax_child, to_text};

/// Lists the last word in the name of a connection or of what holds connections.
const CONNECTION_WORDS: [&str; 9] = [
    "db",
    "conn",
    "connection",
    "pool",
    "tx",
    "txn",
    "transaction",
    "executor",
    "database",
];

/// Lists the last word in the name of what else a driver's query runs on.
const DRIVER_WORDS: [&str; 4] = ["client", "session", "statement", "stmt"];

/// Lists the methods of a pool that return one of its connections.
const POOL_METHODS: [&str; 3] = ["get", "acquire", "begin"];

/// Lists what makes a query chain return one row.
const SINGLE_ROW_METHODS: [&str; 2] = [".first(", ".find("];

/// Lists what makes a query chain a write.
const WRITE_STARTS: [&str; 3] = ["insert_into(", "update(", "delete("];

impl Reader<'_> {
    /// Says whether a method on a value of unknown type is a query: the file names the crate, and the call passes a
    /// connection or runs on one.
    pub(super) fn is_query_on_unknown_type(&self, rule: &RustRule, operation: &Operation<'_, '_>) -> bool {
        let (Some(receiver_node), Some(arguments_node)) = (operation.receiver_node, operation.arguments_node) else {
            return false;
        };

        // the file has to name one of the rule's crates
        let is_rule_crate_named = rule.crate_paths.iter().any(|crate_path| {
            let crate_name = crate_path.split("::").next().unwrap_or(crate_path);
            self.named_crates.contains(crate_name)
        });
        if !is_rule_crate_named {
            return false;
        }

        // a driver's query runs on the connection, which is one name or one field
        let receiver_node = unwrap_value(receiver_node);
        let is_named_receiver = matches!(receiver_node.kind(), "identifier" | "field_expression");
        if rule.is_called_on_connection && is_named_receiver {
            let is_driver_name = DRIVER_WORDS.contains(&self.to_last_word(receiver_node).as_str());
            if is_driver_name || self.is_connection(rule, receiver_node) {
                return true;
            }
        }

        // any other query passes the connection and nothing else
        let first_arguments = (to_syntax_child(arguments_node, 0), to_syntax_child(arguments_node, 1));
        let (Some(connection_node), None) = first_arguments else {
            return false;
        };
        rule.subject == "databaseQueries" && self.is_connection(rule, connection_node)
    }

    /// Says whether a value is a connection: a value of one of the rule's crates or a name that says so.
    fn is_connection(&self, rule: &RustRule, value_node: Node<'_>) -> bool {
        let is_crate_value = self
            .to_value_origin(value_node)
            .is_some_and(|value_origin| rule.names_crate(&value_origin.qualified_path));
        is_crate_value || CONNECTION_WORDS.contains(&self.to_last_word(value_node).as_str())
    }

    /// Returns the last word of a value's name, which says what the value is: `pool` for `&state.db_pool` and for
    /// `pool.get().await?`, and `id` for `client_id`. A closure or an operation has no name.
    fn to_last_word(&self, value_node: Node<'_>) -> String {
        let method_chain = to_method_chain(value_node, self.source_text);

        // a method names its value, unless it returns what its receiver is or holds
        let named_method = method_chain
            .method_names
            .iter()
            .find(|method_name| !PASS_THROUGH_METHODS.contains(method_name) && !POOL_METHODS.contains(method_name));

        // a value with no such method has the name of its variable, its field or the function that returned it
        let first_value_node = method_chain.first_value_node;
        let name_node = to_called_node(first_value_node).unwrap_or(first_value_node);
        let is_name = matches!(
            name_node.kind(),
            "identifier" | "field_expression" | "scoped_identifier"
        );
        let value_name = match named_method {
            Some(method_name) => method_name,
            None if is_name => to_text(name_node, self.source_text),
            None => "",
        };

        // skip a number at the end, as in `db.0` and `conn2`
        let mut name_words = value_name.rsplit(|character: char| !character.is_ascii_alphabetic());
        name_words
            .find(|word| !word.is_empty())
            .unwrap_or_default()
            .to_ascii_lowercase()
    }

    /// Says whether a query runs once for each turn of a loop. A `while` or a `loop` that reads one page a turn is no
    /// candidate.
    pub(super) fn is_loop_query(&self, operation: &Operation<'_, '_>) -> bool {
        let current_scope = self.current_scope();
        if current_scope.loop_depth == 0 {
            return false;
        }

        // a query with a row limit reads one page
        let has_text_limit = self.to_query_text(operation).as_deref().is_some_and(has_limit_word);
        let is_page_read = has_row_limit(to_text(operation.node, self.source_text))
            || has_text_limit
            || self.is_bounded_receiver(operation);

        // a loop over items runs the query once for each item, no matter what the query's limit is
        current_scope.item_loop_depth > 0 || !is_page_read
    }

    /// Says whether a read returns every row: a query text with no limit or a query chain with none.
    pub(super) fn is_unbounded_query(&self, operation: &Operation<'_, '_>) -> bool {
        if let Some(query_text) = self.to_query_text(operation) {
            return is_unlimited_select(&query_text);
        }

        // a text query that is built at run time says nothing. a query chain has to limit its rows itself
        let is_chain_read =
            matches!(operation.name, "load" | "get_results" | "all") && operation.receiver_node.is_some();

        // a chain that ends in one row, in a limit or in a write returns no unlimited list
        let chain_text = to_text(operation.node, self.source_text);
        let is_single_row = SINGLE_ROW_METHODS
            .iter()
            .any(|method_name| chain_text.contains(method_name));
        let is_limited = has_row_limit(chain_text) || is_single_row;
        let is_write = WRITE_STARTS.iter().any(|write_start| chain_text.contains(write_start));
        is_chain_read && !is_limited && !is_write && !self.is_bounded_receiver(operation)
    }

    /// Returns a query's text without its quoted values and comments: the one that the receiver holds, as in
    /// `sqlx::query("...").fetch_all(pool)`, or the one that a connection is passed, as in `client.query("...", &[])`.
    fn to_query_text(&self, operation: &Operation<'_, '_>) -> Option<String> {
        let first_argument = operation
            .arguments_node
            .and_then(|arguments_node| to_syntax_child(arguments_node, 0));

        // skip a text that starts no query, such as the address that a connection was opened with
        [operation.receiver_node, first_argument]
            .into_iter()
            .flatten()
            .filter_map(|value_node| self.to_text_value(value_node))
            .map(|query_text| to_bare_query(&query_text))
            .find(|query_text| is_query_text(query_text))
    }

    /// Says whether a method's receiver starts from a name that holds a limited query.
    fn is_bounded_receiver(&self, operation: &Operation<'_, '_>) -> bool {
        let first_value_node = operation
            .receiver_node
            .map(|receiver_node| to_method_chain(receiver_node, self.source_text).first_value_node);

        // read what the name's binding says about its query
        first_value_node
            .and_then(|first_value_node| self.lookup_node(first_value_node))
            .is_some_and(|name_binding| name_binding.is_bounded)
    }
}
