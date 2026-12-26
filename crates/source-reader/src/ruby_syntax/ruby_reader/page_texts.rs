//! Reads what a page shows: the values that a template prints, the texts that a route or a Rack app returns, and the
//! texts that Rails has already escaped.

use tree_sitter::Node;

use super::blocks::BlockCall;
use super::calls::CalledMethod;
use super::open_nodes::RoutePart;
use super::{ChildReading, RubyReader, RubySource, find_child, list_argument_children};
use crate::read_result::to_line_number;
use crate::ruby_syntax::node_kinds::{RUBY_FIELDS, RubyKind, to_field, to_ruby_kind};
use crate::syntax_tree::{list_syntax_children, to_line};
use crate::untyped_languages::facts::{
    CONSTANT_EXPRESSION, EMPTY_LIST, Expression, FactId, NO_FACT, TRUE_TEXT, UNKNOWN_EXPRESSION,
};

/// Names the operation that prints a value of a template.
const TEMPLATE_OUTPUT: &str = "template output";

/// Names the operation that prints a value with a sign of its own, as `<%==` does. Rails prints it as it is, and
/// Sinatra escapes it.
const MARKED_TEMPLATE_OUTPUT: &str = "marked template output";

/// Names the operation that returns a text as the page of a route.
const ROUTE_TEXT: &str = "route text";

/// Names the operation that returns the status, the headers and the page of a Rack app.
const RACK_RESPONSE: &str = "Rack response";

/// Lists the calls inside the block of a Roda route whose own block handles a request too.
const INNER_ROUTE_METHODS: [&str; 9] = ["delete", "get", "is", "on", "patch", "post", "put", "root", "route"];

/// Lists the calls that send a text as the page of the request around them.
const RESPONSE_METHODS: [&str; 2] = ["body", "halt"];

/// Names the call that says which type a response has.
const TYPE_METHOD: &str = "content_type";

/// Lists the settings that let the templates of Sinatra and of Roda escape what they print: the call, its first
/// argument and the option.
pub(crate) const ESCAPING_SETTINGS: [(&str, &str, &str); 2] =
    [("set", "erb", "escape_html"), ("plugin", "render", "escape")];

/// Lists the helpers of Rails whose text a page shows as it is, beside those whose name ends with `_tag`.
const PAGE_TEXT_HELPERS: [&str; 14] = [
    "button_to",
    "capture",
    "content_tag",
    "h",
    "html_escape",
    "link_to",
    "mail_to",
    "raw",
    "render",
    "safe_join",
    "sanitize",
    "simple_format",
    "strip_tags",
    "truncate",
];

/// Ends the name of a helper that writes an element.
const ELEMENT_HELPER_END: &str = "_tag";

/// Lists the methods that return an escaped text of any object.
const ESCAPED_TEXT_METHODS: [&str; 2] = [HTML_SAFE_METHOD, "safe_concat"];

/// Names the method that marks a text as escaped.
pub(super) const HTML_SAFE_METHOD: &str = "html_safe";

/// Lists the classes that turn Markdown into a page, with the method that does it. Both leave html out of the page
/// unless the code allows it.
const MARKDOWN_CLASSES: [(&str, &str); 2] = [("Commonmarker", "to_html"), ("CommonMarker", "render_html")];

/// Lists the spellings of the option that allows html in a text of Markdown.
const UNSAFE_OPTIONS: [&str; 2] = ["unsafe", "UNSAFE"];

/// Names the class that turns Markdown into a page with a renderer.
const MARKDOWN_CLASS: &str = "Redcarpet::Markdown";

/// Names the renderer that takes html out.
const SAFE_RENDERER: &str = "Redcarpet::Render::Safe";

/// Lists the options with which any other renderer does the same.
const SAFE_RENDERER_OPTIONS: [&str; 2] = ["escape_html", "filter_html"];

/// Lists the ends of the key of a translation whose values Rails escapes.
const PAGE_TEXT_KEY_ENDS: [&str; 2] = ["_html", ".html"];

impl<'source, 'tree> RubyReader<'source, 'tree> {
    /// Writes down that a template prints the value of a statement.
    pub(super) fn keep_printed_value(&mut self, read_node: &ChildReading<'tree>) {
        let RubySource::Template { printed_values } = self.ruby_source else {
            return;
        };
        if printed_values.is_empty() || !matches!(self.outer_kind(), RubyKind::Body | RubyKind::Else) {
            return;
        }

        // find the mark right before the statement
        let statement_start = read_node.node.start_byte();
        let mark_count = printed_values.partition_point(|printed_value| printed_value.byte_offset <= statement_start);
        let Some(printed_value) = printed_values[..mark_count].last() else {
            return;
        };
        let text_between = &self.source_text[printed_value.byte_offset..statement_start];
        if text_between.trim().is_empty() {
            let operation_name = match printed_value.is_raw {
                true => MARKED_TEMPLATE_OUTPUT,
                false => TEMPLATE_OUTPUT,
            };
            let read_value = self.child_value(read_node);
            self.add_printed_text(operation_name, read_value, read_node.node);
        }
    }

    /// Writes down the text that the block of a route returns as a page.
    pub(super) fn keep_route_text(&mut self, child_readings: &[ChildReading<'tree>], returned_value: FactId) {
        let returns_page = self
            .open_code
            .last()
            .is_some_and(|open_code| matches!(open_code.route_part, RoutePart::Route | RoutePart::InnerRoute));
        let is_text = matches!(
            self.fact_builder.file_facts.expression(returned_value),
            Expression::Joined(_) | Expression::Choice(_) | Expression::Element(_) | Expression::ItemOf(_)
        );
        if !returns_page || !is_text || self.other_format_depth.is_some() {
            return;
        }

        // take the line of the last statement
        let block_body = find_child(child_readings, RUBY_FIELDS.body);
        let last_statement = block_body.and_then(|block_body| list_syntax_children(block_body.node).last().copied());
        if let Some(last_statement) = last_statement {
            self.add_printed_text(ROUTE_TEXT, returned_value, last_statement);
        }
    }

    /// Writes down the page of `[200, { "content-type" => "text/html" }, [page]]`.
    pub(super) fn keep_rack_response(&mut self, child_readings: &[ChildReading<'tree>]) {
        let [_, header_child, page_child] = child_readings else {
            return;
        };
        if header_child.kind != RubyKind::Hash {
            return;
        }

        // look for the type of a page
        let header_code = self.node_text(header_child.node).to_ascii_lowercase();
        if header_code.contains("content-type") && header_code.contains("text/html") {
            let page_parts = self.child_value(page_child);
            let page_value = self.join_page_parts(page_parts);
            self.add_printed_text(RACK_RESPONSE, page_value, page_child.node);
        }
    }

    /// Joins the parts of a page that a list holds.
    fn join_page_parts(&mut self, page_value: FactId) -> FactId {
        let Expression::Array(item_list) = self.fact_builder.file_facts.expression(page_value) else {
            return page_value;
        };
        let (item_pairs, _) = self.fact_builder.file_facts.list_values(item_list).as_chunks::<2>();
        let page_parts: Vec<FactId> = item_pairs.iter().map(|[_, page_part]| *page_part).collect();
        match page_parts[..] {
            [page_part] => page_part,
            _ => self.fact_builder.join_values(&page_parts),
        }
    }

    /// Says whether the block of a call handles a request inside the route of Roda around it.
    pub(super) fn is_inner_route(&self, block_call: &BlockCall<'source, 'tree>) -> bool {
        let receiver_value = block_call
            .receiver
            .map_or(UNKNOWN_EXPRESSION, |call_receiver| call_receiver.value);
        let mut outer_code = self.open_code.iter();
        INNER_ROUTE_METHODS.contains(&block_call.method_name)
            && outer_code.any(|open_code| open_code.route_part == RoutePart::Route)
            && matches!(
                self.fact_builder.file_facts.expression(receiver_value),
                Expression::ClosureParameter { .. }
            )
    }

    /// Reads a call that says what the response of a route is. Says whether the rest of the reader can leave it out.
    pub(super) fn read_response_call(&mut self, method_name: &str, call_node: Node<'tree>) -> bool {
        let has_other_format = self.other_format_depth.is_some();
        if method_name != TYPE_METHOD {
            return has_other_format && RESPONSE_METHODS.contains(&method_name);
        }

        // look for the route or the filter around the call
        let mut outer_code = self.open_code.iter().rev();
        let Some(route_code) = outer_code.find(|open_code| open_code.route_part != RoutePart::None) else {
            return false;
        };

        // keep the type for the rest of the route. one in a filter goes for every later route
        self.other_format_depth = match route_code.route_part {
            _ if self.node_text(call_node).contains("html") => None,
            RoutePart::Filter => Some(0),
            _ => Some(self.open_code.len()),
        };
        true
    }

    /// Forgets the type of a response at the end of its route.
    pub(super) fn close_response(&mut self) {
        let open_code_count = self.open_code.len();
        self.other_format_depth = self
            .other_format_depth
            .filter(|format_depth| *format_depth <= open_code_count);
    }

    /// Keeps a setting that lets the templates of Sinatra or Roda escape what they print.
    pub(super) fn keep_escaping_setting(&mut self, called_method: &CalledMethod<'source, 'tree>, call_value: FactId) {
        let mut escaping_settings = ESCAPING_SETTINGS.iter();
        let escaping_setting =
            escaping_settings.find(|(setting_method, ..)| *setting_method == called_method.method_name);
        let Some((_, setting_name, option_name)) = escaping_setting else {
            return;
        };

        // compare the first argument and the option
        let argument_values = self.fact_builder.file_facts.list_values(called_method.argument_list);
        let names_setting = argument_values
            .first()
            .is_some_and(|first_argument| self.is_wanted_text(*first_argument, setting_name));
        if names_setting && self.is_option_true(argument_values, option_name) {
            self.fact_builder.file_facts.declaring_calls.push(call_value);
        }
    }

    /// Says whether a value is a text that a page of Rails shows as it is, because every part of it is escaped. What
    /// the code adds to such a text is escaped too.
    pub(super) fn is_escaped_text(&self, given_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let (object_value, method_name) = match file_facts.expression(given_value) {
            Expression::FunctionCall { function_name, .. } => (self.code_context.own_value, function_name),
            Expression::Call {
                object_value,
                method_name,
                ..
            } => (object_value, method_name),
            _ => return false,
        };

        // look for a helper of the page, and for `"<b>".html_safe`
        let method_name = self.fact_builder.name_text(method_name);
        if object_value == self.code_context.own_value {
            return PAGE_TEXT_HELPERS.contains(&method_name) || method_name.ends_with(ELEMENT_HELPER_END);
        }
        ESCAPED_TEXT_METHODS.contains(&method_name)
    }

    /// Returns the escaped form of a text that the code writes, as `"<b>".html_safe` does.
    pub(super) fn find_escaped_text(&mut self, object_value: FactId) -> Option<FactId> {
        let object_expression = self.fact_builder.file_facts.expression(object_value);
        let is_written = matches!(object_expression, Expression::Constant | Expression::Text(_));
        is_written.then(|| {
            let escaped_text = Expression::Call {
                object_value,
                method_name: self.fact_builder.intern(HTML_SAFE_METHOD),
                argument_list: EMPTY_LIST,
            };
            self.fact_builder.share_expression(escaped_text)
        })
    }

    /// Returns a fixed value for a page of Markdown that leaves the text's html out. For a new `Redcarpet::Markdown`
    /// with a safe renderer it returns a new safe renderer.
    pub(super) fn find_markdown_page(
        &mut self,
        class_name: &str,
        called_method: &CalledMethod<'source, 'tree>,
        child_readings: &[ChildReading<'tree>],
    ) -> Option<FactId> {
        // look for the option that lets html through
        let method_name = called_method.method_name;
        if MARKDOWN_CLASSES.contains(&(class_name, method_name)) {
            let allows_html = list_argument_children(child_readings)
                .iter()
                .skip(1)
                .any(|option_child| {
                    let option_node = to_field(option_child.node, RUBY_FIELDS.value).unwrap_or(option_child.node);
                    let searched_code = match to_ruby_kind(option_node) {
                        // the file can write the options in a constant or in a variable
                        RubyKind::Constant
                        | RubyKind::ScopedConstant
                        | RubyKind::Identifier
                        | RubyKind::InstanceVariable => self.source_text,
                        _ => self.node_text(option_node),
                    };
                    UNSAFE_OPTIONS
                        .iter()
                        .any(|unsafe_option| searched_code.contains(unsafe_option))
                });
            return (!allows_html).then_some(CONSTANT_EXPRESSION);
        }

        // take a safe renderer in place of the object that uses it
        let file_facts = &self.fact_builder.file_facts;
        let renderer_value = *file_facts.list_values(called_method.argument_list).first()?;
        let has_safe_renderer =
            class_name == MARKDOWN_CLASS && method_name == "new" && self.is_safe_renderer(renderer_value);
        has_safe_renderer.then(|| {
            let safe_renderer = Expression::ConstantName {
                constant_name: self.fact_builder.intern(SAFE_RENDERER),
                namespace_name: NO_FACT,
            };
            let renderer_creation = Expression::New {
                class_value: self.fact_builder.share_expression(safe_renderer),
                argument_list: EMPTY_LIST,
            };
            self.fact_builder.add_expression(renderer_creation)
        })
    }

    /// Says whether a renderer of Redcarpet leaves html out: by its class or by an option.
    fn is_safe_renderer(&self, renderer_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let (renderer_class, argument_list) = match file_facts.expression(renderer_value) {
            Expression::New {
                class_value,
                argument_list,
            } => (class_value, argument_list),
            _ => (renderer_value, EMPTY_LIST),
        };
        let has_safe_class = match file_facts.expression(renderer_class) {
            Expression::ConstantName { constant_name, .. } => {
                self.fact_builder.name_text(constant_name) == SAFE_RENDERER
            }
            _ => false,
        };
        let given_options = file_facts.list_values(argument_list);
        has_safe_class
            || SAFE_RENDERER_OPTIONS
                .iter()
                .any(|option_name| self.is_option_true(given_options, option_name))
    }

    /// Says whether a translation has a key whose values Rails escapes, as `t("rentals.greeting_html", name: name)` does.
    pub(super) fn has_page_text_key(&self, argument_list: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let first_argument = file_facts.list_values(argument_list).first();
        let Some(Expression::Text(page_text_key)) = first_argument.map(|key_value| file_facts.expression(*key_value))
        else {
            return false;
        };

        // compare the end of the key
        let key_text = self.fact_builder.name_text(page_text_key);
        PAGE_TEXT_KEY_ENDS.iter().any(|key_end| key_text.ends_with(key_end))
    }

    /// Writes down an operation that shows a value. A fixed one shows nothing that can change.
    fn add_printed_text(&mut self, operation_name: &'static str, printed_value: FactId, printed_node: Node<'tree>) {
        if printed_value == CONSTANT_EXPRESSION {
            return;
        }
        let printed_text = Expression::FunctionCall {
            function_name: self.fact_builder.intern(operation_name),
            namespace_name: NO_FACT,
            argument_list: self.fact_builder.file_facts.add_list(&[printed_value]),
        };
        self.fact_builder
            .add_call(printed_text, to_line_number(to_line(printed_node)));
    }

    /// Says whether an option is `true`.
    fn is_option_true(&self, argument_values: &[FactId], option_name: &str) -> bool {
        let option_value = self.find_option_value(argument_values, &[option_name]);
        option_value.is_some_and(|option_value| self.is_wanted_text(option_value, TRUE_TEXT))
    }

    /// Says whether a value is the wanted text.
    fn is_wanted_text(&self, given_value: FactId, wanted_text: &str) -> bool {
        match self.fact_builder.file_facts.expression(given_value) {
            Expression::Text(known_text) => self.fact_builder.name_text(known_text) == wanted_text,
            _ => false,
        }
    }
}
