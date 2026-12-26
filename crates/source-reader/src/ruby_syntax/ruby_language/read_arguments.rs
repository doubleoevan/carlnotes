//! Finds the arguments whose rows a call reads itself: the rows that `render` writes, the list that a JSON template goes
//! through, and the relation that a serializer shows.

use super::rendered_templates::find_first_value;
use super::route_links::find_call_option;
use super::serializers::{ROW_RENDER_CALLS, list_serialized_members};
use crate::name_table::FactId;
use crate::ruby_syntax::template_paths::JSON_TEMPLATE_ENDING;
use crate::untyped_languages::facts::Expression;
use crate::untyped_languages::value_typing::FileTyping;

/// Names the object that builds the response in a JSON template.
const JSON_BUILDER: &str = "json";

/// Starts the calls of a JSON template that keep the result of their block. Their arguments are the key of the cache.
const CACHE_CALL_START: &str = "cache";

/// Lists the options of a `render` with the rows that it writes.
const RENDERED_ROW_OPTIONS: [&str; 2] = ["collection", "json"];

/// Lists the arguments of a call whose rows the call reads. A block of a JSON template's call gets each of the rows.
pub(super) fn list_read_arguments(file_typing: &FileTyping<'_, '_>, call_value: FactId) -> Vec<FactId> {
    let file_facts = file_typing.file_facts;
    let (call_name, argument_list, object_value) = match file_facts.expression(call_value) {
        Expression::Call {
            object_value,
            method_name,
            argument_list,
        } => (method_name, argument_list, Some(object_value)),
        Expression::FunctionCall {
            function_name,
            argument_list,
            ..
        } => (function_name, argument_list, None),
        _ => return Vec::new(),
    };

    // read what the macros of a serializer show
    let serialized_members = list_serialized_members(file_typing, call_value);
    if !serialized_members.is_empty() {
        return serialized_members;
    }

    // read what `json.books @books, :id, :title` and `json.set! :books, @books` go through
    let call_name = file_typing.link_index.name_table.text(call_name);
    if object_value.is_some_and(|object_value| is_json_builder(file_typing, object_value)) {
        let argument_values = file_facts.list_values(argument_list).iter().copied();
        let can_hold_rows = |argument_value: &FactId| {
            !matches!(
                file_facts.expression(*argument_value),
                Expression::NamedArgument { .. } | Expression::Closure(_) | Expression::Text(_)
            )
        };
        return match call_name.starts_with(CACHE_CALL_START) {
            true => Vec::new(),
            false => argument_values.filter(can_hold_rows).collect(),
        };
    }

    // read what `render @books` and `render json: @books` write
    if !ROW_RENDER_CALLS.contains(&call_name) {
        return Vec::new();
    }

    // take the options with rows and the first argument
    let row_option_values = RENDERED_ROW_OPTIONS
        .iter()
        .filter_map(|option_name| find_call_option(file_typing, argument_list, option_name));
    find_first_value(file_facts, argument_list)
        .into_iter()
        .chain(row_option_values)
        .collect()
}

/// Says whether a value is the object that builds the response in a JSON template.
fn is_json_builder(file_typing: &FileTyping<'_, '_>, object_value: FactId) -> bool {
    let is_json_template = file_typing.linked_file.path.ends_with(JSON_TEMPLATE_ENDING);
    let mut object_choices = file_typing.file_facts.list_choices(&object_value).iter();

    // look at each value that the object can be
    is_json_template
        && object_choices.any(
            |object_choice| match file_typing.file_facts.expression(*object_choice) {
                Expression::PassedVariable(variable_name) => {
                    file_typing.link_index.name_table.text(variable_name) == JSON_BUILDER
                }
                _ => false,
            },
        )
}
