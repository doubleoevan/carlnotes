//! Reads the types that a YARD comment or a Sorbet signature gives a method.

use crate::untyped_languages::template_text::find_closing_bracket;
use crate::untyped_languages::{MAXIMUM_TAGS, MAXIMUM_TYPE_DEPTH};

/// Starts the line of a comment that describes a parameter.
const PARAMETER_TAG: &str = "@param";

/// Starts the line of a comment that describes the returned value.
const RETURN_TAG: &str = "@return";

/// Lists the lists of Ruby and of Sorbet whose items have a type.
const LIST_TYPES: [&str; 8] = [
    "Array",
    "Enumerable",
    "Enumerator",
    "Set",
    "T::Array",
    "T::Enumerable",
    "T::Enumerator",
    "T::Set",
];

/// Lists the types of a number and of a truth value.
const NUMBER_TYPES: [&str; 8] = [
    "BigDecimal",
    "Boolean",
    "FalseClass",
    "Float",
    "Integer",
    "Numeric",
    "T::Boolean",
    "TrueClass",
];

/// Lists the types that say nothing about a value.
const IGNORED_TYPES: [&str; 7] = ["Hash", "NilClass", "Object", "Proc", "String", "Symbol", "T"];

/// Holds a type that a comment or a signature names.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WrittenType<'text> {
    /// Marks a number or a truth value.
    Number,
    /// Names the class of a value.
    Class(&'text str),
    /// Names the class of the items of a list.
    ListOf(&'text str),
    /// Names a class whose rows have a type, as `ActiveRecord::Relation<Rental>` does.
    ClassOf {
        /// Names the class of the list.
        list_class: &'text str,
        /// Names the class of an item.
        item_class: &'text str,
    },
}

/// Holds the types of one method.
#[derive(Debug, Default, Eq, PartialEq)]
pub struct MethodTypes<'text> {
    /// Lists the parameters with a type by their names.
    pub parameter_types: Vec<(&'text str, WrittenType<'text>)>,
    /// Holds the type of the returned value, or none.
    pub return_type: Option<WrittenType<'text>>,
}

/// Reads the lines `@param rentals [Array<Rental>]` and `@return [Rental]` of a comment.
pub fn read_type_comment(comment_text: &str) -> MethodTypes<'_> {
    let mut method_types = MethodTypes::default();
    if !comment_text.contains('@') {
        return method_types;
    }

    // read each line that starts with a tag
    let line_texts = comment_text
        .lines()
        .map(|comment_line| comment_line.trim_start_matches([' ', '\t', '#']));

    // keep the type of the result, up to a number of tags
    let tag_texts = line_texts.filter(|line_text| line_text.starts_with('@'));
    for tag_text in tag_texts.take(MAXIMUM_TAGS) {
        if let Some(type_text) = tag_text.strip_prefix(RETURN_TAG) {
            method_types.return_type =
                split_parameter_type(type_text).and_then(|(_, type_text)| to_written_type(type_text, 0));
            continue;
        }

        // take the name from either side of the type
        let Some((name_text, type_text)) = tag_text.strip_prefix(PARAMETER_TAG).and_then(split_parameter_type) else {
            continue;
        };
        let parameter_type = to_written_type(type_text, 0).map(|written_type| (name_text, written_type));
        method_types.parameter_types.extend(parameter_type);
    }
    method_types
}

/// Splits the text after a tag into a parameter's name and the type in brackets.
fn split_parameter_type(tag_text: &str) -> Option<(&str, &str)> {
    let (text_before, text_after) = tag_text.split_once('[')?;
    let type_end = find_closing_bracket(text_after, '[')?;
    let name_before_type = text_before.trim();
    let name_after_type = text_after[type_end + 1..].split_whitespace().next();

    // take the name after the type if none stands before it
    let parameter_name = if name_before_type.is_empty() {
        name_after_type.unwrap_or_default()
    } else {
        name_before_type
    };
    Some((parameter_name, &text_after[..type_end]))
}

/// Reads a signature such as `sig { params(rentals: T::Array[Rental]).returns(Rental) }`.
pub fn read_signature_types(signature_text: &str) -> MethodTypes<'_> {
    let parameter_list = find_call_arguments(signature_text, "params(").unwrap_or_default();
    let parameter_types = split_types(parameter_list).into_iter().filter_map(|parameter_text| {
        let (parameter_name, type_text) = parameter_text.split_once(':')?;
        Some((parameter_name.trim(), to_written_type(type_text, 0)?))
    });
    MethodTypes {
        parameter_types: parameter_types.collect(),
        return_type: find_call_arguments(signature_text, "returns(")
            .and_then(|type_text| to_written_type(type_text, 0)),
    }
}

/// Finds the arguments of a call in a signature by the start of the call.
fn find_call_arguments<'text>(signature_text: &'text str, call_start: &str) -> Option<&'text str> {
    let (_, text_after) = signature_text.split_once(call_start)?;
    let argument_end = find_closing_bracket(text_after, '(')?;
    Some(&text_after[..argument_end])
}

/// Reads the first type of a text that says something, as in `Rental, nil` and `T.nilable(Rental)`.
fn to_written_type(type_text: &str, type_depth: usize) -> Option<WrittenType<'_>> {
    if type_depth > MAXIMUM_TYPE_DEPTH {
        return None;
    }

    // read each type of the text
    let mut written_types = split_types(type_text).into_iter();
    written_types.find_map(|single_type| {
        let single_type = single_type.trim();
        if let Some(inner_type) = strip_call(single_type, "T.nilable(").or_else(|| strip_call(single_type, "T.any(")) {
            return to_written_type(inner_type, type_depth + 1);
        }

        // take the type of a list's items
        let type_end = single_type.find(['<', '[', '(']).unwrap_or(single_type.len());
        let (class_name, item_text) = single_type.split_at(type_end);
        let item_text = item_text.get(1..item_text.len().saturating_sub(1)).unwrap_or_default();
        let item_type = (!item_text.is_empty())
            .then(|| to_written_type(item_text, type_depth + 1))
            .flatten();

        // name the class of the items, and the list only if it has a class of its own
        match item_type {
            Some(WrittenType::Class(item_class)) if LIST_TYPES.contains(&class_name) => {
                Some(WrittenType::ListOf(item_class))
            }
            Some(WrittenType::Class(item_class)) if is_class_name(class_name) => Some(WrittenType::ClassOf {
                list_class: class_name,
                item_class,
            }),
            _ if NUMBER_TYPES.contains(&class_name) => Some(WrittenType::Number),
            _ if is_class_name(class_name) && !LIST_TYPES.contains(&class_name) => Some(WrittenType::Class(class_name)),
            _ => None,
        }
    })
}

/// Returns the arguments of a call that makes up a whole text.
fn strip_call<'text>(type_text: &'text str, call_start: &str) -> Option<&'text str> {
    type_text.strip_prefix(call_start)?.strip_suffix(')')
}

/// Splits a list at its commas outside brackets.
fn split_types(list_text: &str) -> Vec<&str> {
    let mut open_brackets = 0_usize;
    let is_outer_comma = |list_character: char| {
        match list_character {
            '(' | '[' | '<' | '{' => open_brackets += 1,
            ')' | ']' | '>' | '}' => open_brackets = open_brackets.saturating_sub(1),
            _ => {}
        }
        list_character == ',' && open_brackets == 0
    };
    list_text.split(is_outer_comma).collect()
}

/// Says whether a text names a class that says something about a value.
fn is_class_name(type_text: &str) -> bool {
    let class_name = type_text.trim_start_matches("::");
    class_name.starts_with(|first_letter: char| first_letter.is_ascii_uppercase())
        && class_name
            .chars()
            .all(|name_letter| name_letter.is_ascii_alphanumeric() || name_letter == '_' || name_letter == ':')
        && !IGNORED_TYPES.contains(&class_name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_types_of_a_comment() {
        let comment_text = "# Bills the rentals.\n#\n# @param rentals [Array<Rental>] the open ones\n# @param [Customer, nil] customer\n# @param day [Date, String]\n# @param rate [Integer]\n# @param options [Hash{Symbol => String}]\n# @return [ActiveRecord::Relation<Invoice>]\n";
        assert_eq!(
            read_type_comment(comment_text),
            MethodTypes {
                parameter_types: vec![
                    ("rentals", WrittenType::ListOf("Rental")),
                    ("customer", WrittenType::Class("Customer")),
                    ("day", WrittenType::Class("Date")),
                    ("rate", WrittenType::Number),
                ],
                return_type: Some(WrittenType::ClassOf {
                    list_class: "ActiveRecord::Relation",
                    item_class: "Invoice",
                }),
            }
        );
        assert_eq!(read_type_comment("# Bills the rentals."), MethodTypes::default());
    }

    #[test]
    fn reads_the_types_of_a_signature() {
        let signature_text = "sig { params(rentals: T::Array[Rental], total: T.nilable(::Billing::Invoice), note: String).returns(T::Boolean) }";
        assert_eq!(
            read_signature_types(signature_text),
            MethodTypes {
                parameter_types: vec![
                    ("rentals", WrittenType::ListOf("Rental")),
                    ("total", WrittenType::Class("::Billing::Invoice")),
                ],
                return_type: Some(WrittenType::Number),
            }
        );
        assert_eq!(read_signature_types("sig { void }"), MethodTypes::default());
    }

    #[test]
    fn stops_inside_a_type_with_many_types_around_it() {
        let nested_type = format!("# @return [{}Rental{}]", "Array<".repeat(100_000), ">".repeat(100_000));
        assert_eq!(read_type_comment(&nested_type), MethodTypes::default());
        assert_eq!(
            read_type_comment("# @return [T.nilable(Set<Rental>)]").return_type,
            Some(WrittenType::ListOf("Rental"))
        );
    }

    #[test]
    fn stops_at_the_limit_of_tags() {
        let long_comment = "# @param rentals [Rental]\n".repeat(100);
        assert_eq!(read_type_comment(&long_comment).parameter_types.len(), MAXIMUM_TAGS);
    }

    #[test]
    fn leaves_out_broken_types() {
        assert_eq!(
            read_type_comment("# @param rentals [Array<Rental\n# @param\n# @return []\n# @return ["),
            MethodTypes::default()
        );
        assert_eq!(
            read_signature_types("sig { params(rentals: T::Array["),
            MethodTypes::default()
        );
    }
}
