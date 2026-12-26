//! Reads the functions whose value the reader knows: a value of the request, a number or the text that they get.

use super::PhpReader;
use crate::untyped_languages::facts::{CONSTANT_EXPRESSION, Expression, FactId};

/// Names the file that holds the body of the request.
const REQUEST_BODY: &str = "php://input";

/// Lists the sources of `filter_input` that a visitor fills.
const VISITOR_SOURCES: [&str; 3] = ["INPUT_COOKIE", "INPUT_GET", "INPUT_POST"];

/// Names the source of `filter_input` that holds what the server knows, with the headers of the request.
const SERVER_SOURCE: &str = "INPUT_SERVER";

/// Starts the name of each server variable that holds a header of the request.
const HEADER_VARIABLE_START: &str = "HTTP_";

/// Lists the server variables that hold a part of the request's address.
const ADDRESS_VARIABLES: [&str; 3] = ["PATH_INFO", "QUERY_STRING", "REQUEST_URI"];

/// Names the flag that makes `pathinfo` return the folder of a path.
const FOLDER_FLAG: &str = "PATHINFO_DIRNAME";

/// Names the function that returns the folder of a path.
const FOLDER_FUNCTION: &str = "dirname";

/// Lists the filters that return a number or a truth value.
const NUMBER_FILTERS: [&str; 6] = [
    "FILTER_SANITIZE_NUMBER_FLOAT",
    "FILTER_SANITIZE_NUMBER_INT",
    "FILTER_VALIDATE_BOOL",
    "FILTER_VALIDATE_BOOLEAN",
    "FILTER_VALIDATE_FLOAT",
    "FILTER_VALIDATE_INT",
];

/// Lists the filters that return a value as it is. The ones for an address keep its tags and its quotes.
const RAW_FILTERS: [&str; 4] = [
    "FILTER_DEFAULT",
    "FILTER_SANITIZE_URL",
    "FILTER_UNSAFE_RAW",
    "FILTER_VALIDATE_URL",
];

impl PhpReader<'_, '_> {
    /// Returns what a function returns if that is a value of the request, a number or the text that it gets, or
    /// nothing for any other call.
    pub(super) fn find_returned_value(&mut self, function_name: &str, argument_list: FactId) -> Option<FactId> {
        // look for a value of the request that no filter changes
        let filter_default = self.find_filter_default(function_name, argument_list);
        if filter_default.is_some_and(|default_value| self.fact_builder.uses_request_value(default_value)) {
            return filter_default;
        }

        // read the function by its name. a filter for numbers returns its default for any other text
        let filtered_number = Some(filter_default.unwrap_or(CONSTANT_EXPRESSION));
        let is_request_value = match function_name {
            "file_get_contents" => self.argument_text(argument_list, 0) == Some(REQUEST_BODY),
            "getenv" => self.names_request_variable(argument_list, 0),
            "filter_input" if self.names_number_filter(argument_list, 2) => return filtered_number,
            "filter_input" if self.names_raw_filter(argument_list, 2) => {
                // read `filter_input(INPUT_GET, 'name')` as `$_GET['name']`
                self.constant_argument_name(argument_list, 0)
                    .is_some_and(|source_name| {
                        VISITOR_SOURCES.contains(&source_name)
                            || source_name == SERVER_SOURCE && self.names_request_variable(argument_list, 1)
                    })
            }
            "filter_var" if self.names_number_filter(argument_list, 1) => return filtered_number,
            "filter_var" if self.names_raw_filter(argument_list, 1) => {
                return self.fact_builder.file_facts.list_values(argument_list).first().copied();
            }

            // return the folder of a path, because a visitor who sends a path also chooses its folder
            "pathinfo" if self.constant_argument_name(argument_list, 1) == Some(FOLDER_FLAG) => {
                return Some(self.add_folder_of_path(argument_list));
            }

            // return the text itself for `strip_tags($note, '<b>')`, which keeps the attributes of each `<b>`
            "strip_tags" => {
                let argument_values = self.fact_builder.file_facts.list_values(argument_list);
                return argument_values.first().filter(|_| argument_values.len() > 1).copied();
            }
            _ => false,
        };
        let request_value = Expression::RequestValue { has_server_keys: false };
        is_request_value.then(|| self.fact_builder.share_expression(request_value))
    }

    /// Finds the value that a filter returns for a text that does not pass it, as in
    /// `['options' => ['default' => $first_page]]`, or nothing if the code shows none.
    fn find_filter_default(&mut self, function_name: &str, argument_list: FactId) -> Option<FactId> {
        let options_index = match function_name {
            "filter_input" => 3,
            "filter_var" => 2,
            _ => return None,
        };
        let argument_values = self.fact_builder.file_facts.list_values(argument_list);
        let mut default_value = *argument_values.get(options_index)?;

        // go from the options to the value
        for key_text in ["options", "default"] {
            let item_key = self.fact_builder.add_text(key_text);
            let Some(known_items) = self.list_known_items(default_value, item_key) else {
                // keep the options that a visitor sends, because one of them can be the default
                return Some(default_value)
                    .filter(|options_value| self.fact_builder.uses_request_value(*options_value));
            };

            // stop at a key that the code never writes
            if known_items.is_empty() {
                return None;
            }
            default_value = self.fact_builder.add_choice(&known_items);
        }
        Some(default_value)
    }

    /// Says whether the server writes some keys of a value, as in `$_FILES['photo'] ?? null`. A choice with a value that
    /// a visitor writes has no such keys.
    pub(super) fn has_server_keys(&self, array_value: FactId) -> bool {
        let file_facts = &self.fact_builder.file_facts;
        let mut request_values = file_facts
            .list_choices(&array_value)
            .iter()
            .filter_map(|choice_value| match file_facts.expression(*choice_value) {
                Expression::RequestValue { has_server_keys } => Some(has_server_keys),
                _ => None,
            })
            .peekable();
        request_values.peek().is_some() && request_values.all(|has_server_keys| has_server_keys)
    }

    /// Returns the folder of the path that a call gets.
    pub(super) fn add_folder_of_path(&mut self, argument_list: FactId) -> FactId {
        let folder_call = self.create_function_call(FOLDER_FUNCTION, argument_list);
        self.fact_builder.add_expression(folder_call)
    }

    /// Says whether an argument names a server variable that a visitor fills, such as a header.
    fn names_request_variable(&self, argument_list: FactId, argument_index: usize) -> bool {
        self.argument_text(argument_list, argument_index)
            .is_some_and(|variable_name| {
                variable_name.starts_with(HEADER_VARIABLE_START) || ADDRESS_VARIABLES.contains(&variable_name)
            })
    }

    /// Says whether an argument names a filter that returns a value as it is. A call with no such argument has one too.
    fn names_raw_filter(&self, argument_list: FactId, argument_index: usize) -> bool {
        let filter_name = self.constant_argument_name(argument_list, argument_index);
        filter_name.is_none_or(|filter_name| RAW_FILTERS.contains(&filter_name))
    }

    /// Says whether an argument names a filter that returns a number.
    fn names_number_filter(&self, argument_list: FactId, argument_index: usize) -> bool {
        let filter_name = self.constant_argument_name(argument_list, argument_index);
        filter_name.is_some_and(|filter_name| NUMBER_FILTERS.contains(&filter_name))
    }

    /// Returns an argument if the code writes it as a short text.
    pub(super) fn argument_text(&self, argument_list: FactId, argument_index: usize) -> Option<&str> {
        let file_facts = &self.fact_builder.file_facts;
        let argument_value = file_facts.list_values(argument_list).get(argument_index)?;
        match file_facts.expression(*argument_value) {
            Expression::Text(text_id) => Some(self.fact_builder.name_text(text_id)),
            _ => None,
        }
    }

    /// Returns the name of the constant that an argument is.
    fn constant_argument_name(&self, argument_list: FactId, argument_index: usize) -> Option<&str> {
        let file_facts = &self.fact_builder.file_facts;
        let argument_value = file_facts.list_values(argument_list).get(argument_index)?;
        match file_facts.expression(*argument_value) {
            Expression::ConstantName { constant_name, .. } => Some(self.fact_builder.name_text(constant_name)),
            _ => None,
        }
    }
}
