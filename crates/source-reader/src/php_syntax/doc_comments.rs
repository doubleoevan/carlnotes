//! Reads the tags of a PHP doc comment that give a type or stand for an attribute.

use crate::php_syntax::declared_types::count_open_brackets;

/// Lists the tags that give a returned value its type, the common one first. A tool's own tag is more exact.
const RETURN_TAGS: [&str; 3] = ["return", "phpstan-return", "psalm-return"];

/// Lists the tags that give a parameter its type, the common one first.
const PARAMETER_TAGS: [&str; 3] = ["param", "phpstan-param", "psalm-param"];

/// Limits the tags of one comment.
const MAXIMUM_TAGS: usize = 64;

/// Holds an annotation, which is an attribute that a comment writes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct DocAnnotation<'source> {
    /// Holds the name as the comment writes it.
    pub name: &'source str,
    /// Holds the text in its brackets.
    pub argument_text: &'source str,
    /// Counts the lines of the comment before it.
    pub earlier_line_count: usize,
}

/// Holds the tags of one doc comment.
#[derive(Debug, Default)]
pub(super) struct DocTags<'source> {
    /// Lists the name of each parameter with its type.
    pub parameters: Vec<(&'source str, &'source str)>,
    /// Holds the type of the returned value.
    pub return_type: Option<&'source str>,
    /// Holds the type of a `@var` tag.
    pub variable_type: Option<&'source str>,
    /// Holds the name that the `@var` tag writes after its type.
    pub variable_name: Option<&'source str>,
    /// Lists the name of each property that a `@property` tag names, with the property's type.
    pub properties: Vec<(&'source str, &'source str)>,
    /// Lists the annotations.
    pub annotations: Vec<DocAnnotation<'source>>,
}

/// Reads the tags of a doc comment. A tag starts a line.
pub(super) fn read_doc_tags(comment_text: &str) -> DocTags<'_> {
    let mut doc_tags = DocTags::default();
    let mut line_start = 0;
    let mut tag_count = 0;

    // skip a line without the mark of a tag, which goes on with the text before it
    for (earlier_line_count, line_text) in comment_text.split_inclusive('\n').enumerate() {
        let tag_text = line_text
            .trim_start_matches(|text_character: char| text_character.is_whitespace() || "/*".contains(text_character));
        let tag_start = line_start + line_text.len() - tag_text.len();
        line_start += line_text.len();
        let Some(tag_text) = tag_text.strip_prefix('@') else {
            continue;
        };

        // stop at the limit of tags
        tag_count += 1;
        if tag_count > MAXIMUM_TAGS {
            break;
        }

        // read the word after the mark and the text after the word
        let name_end = tag_text
            .find(|text_character: char| !text_character.is_alphanumeric() && !"_-\\".contains(text_character))
            .unwrap_or(tag_text.len());
        let (tag_name, value_text) = tag_text.split_at(name_end);

        // keep the types of the parameters and of the returned value. the tag of a tool replaces an earlier one, and a
        // common tag only counts before any other
        if PARAMETER_TAGS.contains(&tag_name) {
            let (type_text, later_text) = split_after_type(value_text);
            let parameter_name = to_variable_name(later_text);

            // leave out a common tag of a parameter that has a type
            let mut typed_names = doc_tags.parameters.iter().map(|(typed_name, _)| Some(*typed_name));
            if tag_name != PARAMETER_TAGS[0] || !typed_names.any(|typed_name| typed_name == parameter_name) {
                doc_tags
                    .parameters
                    .extend(parameter_name.map(|parameter_name| (parameter_name, type_text)));
            }
        } else if RETURN_TAGS.contains(&tag_name) {
            // leave out a common tag of a returned value that has a type
            if tag_name != RETURN_TAGS[0] || doc_tags.return_type.is_none() {
                doc_tags.return_type = Some(split_after_type(value_text).0);
            }
        } else if tag_name == "var" {
            // read the type and then the name of the variable, as a comment above a statement writes them
            let (type_text, later_text) = split_after_type(value_text);
            doc_tags.variable_type = Some(type_text);
            doc_tags.variable_name = to_variable_name(later_text);
        } else if tag_name == "property" {
            // read the type and then the name of a property, as a comment above a class writes them
            let (type_text, later_text) = split_after_type(value_text);
            let property_name = to_variable_name(later_text);
            doc_tags
                .properties
                .extend(property_name.map(|property_name| (property_name, type_text)));
        } else if tag_name.starts_with(|text_character: char| text_character.is_uppercase()) {
            // read the brackets of an annotation, which can go on over several lines
            doc_tags.annotations.push(DocAnnotation {
                name: tag_name,
                argument_text: to_bracket_text(&comment_text[tag_start + 1 + name_end..]),
                earlier_line_count,
            });
        }
    }
    doc_tags
}

/// Splits a tag's text after its type. A space inside brackets belongs to the type.
fn split_after_type(value_text: &str) -> (&str, &str) {
    let value_text = value_text.trim_start();
    let mut open_brackets = 0;
    let type_end = value_text.find(|text_character: char| {
        open_brackets = count_open_brackets(open_brackets, text_character);
        text_character.is_whitespace() && open_brackets == 0
    });
    let (type_text, later_text) = value_text.split_at(type_end.unwrap_or(value_text.len()));

    // cut the end of the comment, which stands right after the type if the comment has one line
    (type_text.trim_end_matches("*/"), later_text)
}

/// Returns the name of the variable that a tag's text starts with, with no `$`.
fn to_variable_name(later_text: &str) -> Option<&str> {
    let name_text = later_text
        .trim_start()
        .trim_start_matches(['&', '.'])
        .strip_prefix('$')?;
    let name_end = name_text.find(|text_character: char| !text_character.is_alphanumeric() && text_character != '_');
    Some(&name_text[..name_end.unwrap_or(name_text.len())])
}

/// Returns the text in the brackets that a text starts with, or no text if it starts with none.
fn to_bracket_text(tag_text: &str) -> &str {
    let Some(inner_text) = tag_text.strip_prefix('(') else {
        return "";
    };

    // find the bracket that closes the first one. a bracket in quotes closes nothing
    let mut open_brackets = 1_usize;
    let mut is_in_quotes = false;
    let text_end = inner_text.find(|text_character: char| {
        match text_character {
            '"' => is_in_quotes = !is_in_quotes,
            '(' if !is_in_quotes => open_brackets += 1,
            ')' if !is_in_quotes => open_brackets -= 1,
            _ => {}
        }
        open_brackets == 0
    });
    &inner_text[..text_end.unwrap_or(0)]
}

/// Returns the value that an annotation gives a name, such as `Item` for `targetEntity="Item"`.
pub(super) fn find_annotation_value<'source>(argument_text: &'source str, value_name: &str) -> Option<&'source str> {
    argument_text.match_indices(value_name).find_map(|(name_start, _)| {
        // skip a longer name that ends the same way
        if argument_text[..name_start].ends_with(|text_character: char| text_character.is_alphanumeric()) {
            return None;
        }
        let value_text = argument_text[name_start + value_name.len()..]
            .trim_start()
            .strip_prefix('=')?;
        let value_text = value_text.trim_start();

        // end the value at its closing quote or at the next argument
        match value_text.strip_prefix('"') {
            Some(quoted_text) => quoted_text.split('"').next(),
            None => value_text.split([',', ')', '\n']).next().map(str::trim),
        }
    })
}

/// Returns the text that an annotation starts with, such as `/orders` for `@Route("/orders", name="orders")`.
pub(super) fn to_first_annotation_text(argument_text: &str) -> Option<&str> {
    let first_text = argument_text.trim_start().strip_prefix('"')?;
    first_text.split('"').next()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_types_of_a_function() {
        let doc_tags = read_doc_tags(
            "/**\n     * Totals the orders of a customer@example.com.\n     *\n     * @param  Collection<int, Order>  $orders  the orders\n     * @param Item[] ...$items\n     * @param string\n     * @return array<string, int>\n     */",
        );
        assert_eq!(
            doc_tags.parameters,
            [("orders", "Collection<int, Order>"), ("items", "Item[]")]
        );
        assert_eq!(doc_tags.return_type, Some("array<string, int>"));
        assert!(doc_tags.annotations.is_empty());
    }

    #[test]
    fn takes_the_tag_of_a_tool_over_the_common_one() {
        let tool_tags = " * @phpstan-param Order[] $orders\n * @phpstan-return Order[]\n";
        let common_tags = " * @param array $orders\n * @return array\n";
        for comment_text in [
            format!("/**\n{tool_tags}{common_tags} */"),
            format!("/**\n{common_tags}{tool_tags} */"),
        ] {
            let doc_tags = read_doc_tags(&comment_text);
            assert_eq!(
                doc_tags.parameters.last(),
                Some(&("orders", "Order[]")),
                "{comment_text}"
            );
            assert_eq!(doc_tags.return_type, Some("Order[]"), "{comment_text}");
        }
    }

    #[test]
    fn reads_the_type_of_a_variable() {
        // read a comment of one line, with and without the name
        let named_tags = read_doc_tags("/** @var Order $order */");
        assert_eq!(
            (named_tags.variable_type, named_tags.variable_name),
            (Some("Order"), Some("order"))
        );
        let plain_tags = read_doc_tags("/** @var Collection|Order[] */");
        assert_eq!(
            (plain_tags.variable_type, plain_tags.variable_name),
            (Some("Collection|Order[]"), None)
        );
        assert_eq!(read_doc_tags("/** @var Order*/").variable_type, Some("Order"));
    }

    #[test]
    fn reads_annotations_over_several_lines() {
        let comment_text = "/**\n * @ORM\\ManyToOne(\n *     targetEntity=\"App\\Entity\\Customer\",\n *     fetch=\"EAGER\"\n * )\n * @Route(\"/orders/{id}\", name=\"orders (all)\")\n * @Template\n */";
        let doc_annotations = read_doc_tags(comment_text).annotations;
        let annotation_lines: Vec<(&str, usize)> = doc_annotations
            .iter()
            .map(|doc_annotation| (doc_annotation.name, doc_annotation.earlier_line_count))
            .collect();
        assert_eq!(annotation_lines, [("ORM\\ManyToOne", 1), ("Route", 5), ("Template", 6)]);

        // read the values of the first two annotations
        let relation_text = doc_annotations[0].argument_text;
        assert_eq!(
            find_annotation_value(relation_text, "targetEntity"),
            Some("App\\Entity\\Customer")
        );
        assert_eq!(find_annotation_value(relation_text, "fetch"), Some("EAGER"));
        assert_eq!(find_annotation_value(relation_text, "Entity"), None);
        assert_eq!(
            to_first_annotation_text(doc_annotations[1].argument_text),
            Some("/orders/{id}")
        );
        assert_eq!(
            find_annotation_value(doc_annotations[1].argument_text, "name"),
            Some("orders (all)")
        );
        assert_eq!(doc_annotations[2].argument_text, "");
    }

    #[test]
    fn stops_at_the_limit_of_tags() {
        let parameter_tags: String = (0..10_000)
            .map(|tag_index| format!(" * @param Order $order{tag_index}\n"))
            .collect();
        let long_comment = format!("/**\n{parameter_tags} */");

        // read it, and a comment whose tag has no name
        assert_eq!(read_doc_tags(&long_comment).parameters.len(), MAXIMUM_TAGS);
        assert_eq!(read_doc_tags("/** @ */").parameters.len(), 0);
    }
}
