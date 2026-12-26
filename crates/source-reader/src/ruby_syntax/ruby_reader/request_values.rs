//! Tells which values of a Ruby file a visitor sent.

use super::{ChildReading, RubyReader};
use crate::ruby_syntax::node_kinds::RubyKind;
use crate::ruby_syntax::ruby_text::to_unquoted_text;
use crate::untyped_languages::facts::{EMPTY_LIST, Expression, FactId};

/// Lists the methods of a controller that return its request or a part of it.
const REQUEST_METHODS: [&str; 3] = ["cookies", "params", "request"];

/// Starts the keys of a Rack request with a dot in them that still name what the visitor sent.
const REQUEST_KEY_STARTS: [&str; 2] = ["rack.input", "rack.request."];

/// Limits the calls and the items that the search for the start of a value goes back over.
const MAXIMUM_CHAIN_VALUES: usize = 16;

impl<'tree> RubyReader<'_, 'tree> {
    /// Says whether a value is a part of the request, as `params[:columns]` and `params[:columns].split(",")` are.
    pub(super) fn starts_at_request(&self, given_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let mut next_value = given_value;
        for _ in 0..MAXIMUM_CHAIN_VALUES {
            if self.is_request(next_value) {
                return true;
            }
            next_value = match file_facts.expression(next_value) {
                Expression::Element(object_value) | Expression::Call { object_value, .. } => object_value,

                // look at the first value of `params[:columns] || []`
                Expression::Choice(choice_list) => match file_facts.list_values(choice_list) {
                    [first_value, ..] => *first_value,
                    [] => return false,
                },
                _ => return false,
            };
        }
        false
    }

    /// Says whether a value is an item of the request, such as `params[:name]`, which can be a text.
    pub(super) fn is_request_item(&self, given_value: FactId) -> bool {
        match self.fact_builder.file_facts.expression(given_value) {
            Expression::Element(list_value) => self.is_request(list_value),
            _ => false,
        }
    }

    /// Says whether a value is the request of a Rack app, or what a controller returns for `params`, `cookies` or
    /// `request`.
    fn is_request(&self, given_value: FactId) -> bool {
        let called_name = match self.fact_builder.file_facts.expression(given_value) {
            Expression::RequestValue { .. } => return true,
            Expression::Call {
                method_name: called_name,
                argument_list: EMPTY_LIST,
                ..
            }
            | Expression::FunctionCall {
                function_name: called_name,
                argument_list: EMPTY_LIST,
                ..
            } => called_name,
            _ => return false,
        };
        REQUEST_METHODS.contains(&self.fact_builder.name_text(called_name))
    }

    /// Says whether a key of a Rack request names a value of the server or the app, as `rack.session` does. A key such as
    /// `HTTP_HOST` and `QUERY_STRING` names what the visitor sent.
    pub(super) fn is_server_key(&self, key_child: &ChildReading<'tree>) -> bool {
        let key_text = to_unquoted_text(self.node_text(key_child.node));
        let mut request_starts = REQUEST_KEY_STARTS.iter();
        key_child.kind == RubyKind::Text
            && key_text.contains('.')
            && !request_starts.any(|request_start| key_text.starts_with(request_start))
    }
}
