//! Prepares the text of a Ruby file for the grammar. The code keeps its lines.

use std::borrow::Cow;

use super::one_line_methods::list_wrapped_calls;

/// Replaces an `&` that passes a block on with no name. The grammar reads it as one more argument.
const PASSED_BLOCK_PLACEHOLDER: &str = "_";

/// Names the folder that holds the files of a generator.
const TEMPLATE_FOLDER: &str = "templates";

/// Starts a tag that prints a value into a generated file.
const PRINTING_TAG: &str = "<%=";

/// Starts a comment of several lines at the start of a line.
const COMMENT_START: &str = "=begin";

/// Ends a comment of several lines at the start of a line.
const COMMENT_END: &str = "\n=end";

/// Returns the text that the grammar reads. The grammar does not know a call that ends with `, &` and has no
/// parentheses, nor a method such as `def event = raise Fault, "…"`, and it can lose the whole file at one.
pub fn to_parsed_text(source_text: &str) -> Cow<'_, str> {
    let source_text = cut_open_comment(source_text);
    let mut parsed_text = Cow::Borrowed(source_text);
    for (byte_offset, block_mark) in source_text.match_indices('&') {
        let text_after = &source_text[byte_offset + block_mark.len()..];
        let is_line_end = text_after
            .trim_start_matches([' ', '\t', '\r'])
            .starts_with(['\n', '#']);

        // replace the mark only after a comma, because `total &` goes on in the next line
        if is_line_end && source_text[..byte_offset].trim_end().ends_with(',') {
            let mark_range = byte_offset..byte_offset + block_mark.len();
            parsed_text.to_mut().replace_range(mark_range, PASSED_BLOCK_PLACEHOLDER);
        }
    }

    // put parentheses around the arguments of a call that is the whole body of a method
    for (call_range, call_text) in list_wrapped_calls(source_text) {
        parsed_text.to_mut().replace_range(call_range, &call_text);
    }
    parsed_text
}

/// Says whether a letter can be a part of a name.
pub(super) fn is_name_letter(text_letter: char) -> bool {
    text_letter.is_alphanumeric() || text_letter == '_'
}

/// Returns the text above a comment that no line ends. The grammar goes over the rest of the file again and again.
fn cut_open_comment(source_text: &str) -> &str {
    let mut read_byte_count = 0;
    while let Some(start_offset) = source_text[read_byte_count..].find(COMMENT_START) {
        let comment_offset = read_byte_count + start_offset;
        read_byte_count = comment_offset + COMMENT_START.len();
        if comment_offset > 0 && !source_text[..comment_offset].ends_with('\n') {
            continue;
        }

        // go on after the end of the comment
        match source_text[read_byte_count..].find(COMMENT_END) {
            Some(end_offset) => read_byte_count += end_offset + COMMENT_END.len(),
            None => return &source_text[..comment_offset],
        }
    }
    source_text
}

/// Says whether a Ruby file is the template of a generator, which holds Ruby only once its tags are filled in.
pub fn is_generator_template(file_path: &str, source_text: &str) -> bool {
    file_path.split('/').any(|folder_name| folder_name == TEMPLATE_FOLDER) && source_text.contains(PRINTING_TAG)
}

/// Returns the text between the quotes of a text or a symbol, as in `"open"`, `:"open"` and `%q(open)`.
pub(super) fn to_unquoted_text(quoted_text: &str) -> &str {
    let plain_text = quoted_text.strip_prefix(':').unwrap_or(quoted_text);
    let mut text_characters = plain_text.chars();
    match text_characters.next() {
        Some('"' | '\'') => text_characters.next_back().map_or("", |_| text_characters.as_str()),

        // pass over the letter of `%q(` and take off both brackets
        Some('%') => {
            let bracketed_text = text_characters.as_str().trim_start_matches(char::is_alphabetic);
            let mut bracketed_characters = bracketed_text.chars();
            bracketed_characters.next();
            bracketed_characters.next_back();
            bracketed_characters.as_str()
        }
        _ => plain_text,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_only_a_block_mark_that_ends_a_line() {
        let source_text = "def form(rental, **options, &)\n  form_with model: rental, **options, &\n  tag.p title,\n    & # the block\n  call(rental, &)\n  mask = 1 &\n    2\n  each(&block)\nend\n";
        let parsed_text = to_parsed_text(source_text);
        assert_eq!(
            parsed_text,
            "def form(rental, **options, &)\n  form_with model: rental, **options, _\n  tag.p title,\n    _ # the block\n  call(rental, &)\n  mask = 1 &\n    2\n  each(&block)\nend\n"
        );
        assert!(matches!(to_parsed_text("each(&block)\n"), Cow::Borrowed(_)));
    }

    #[test]
    fn cuts_a_comment_that_no_line_ends() {
        let open_text = "=begin\nnotes\n=end\nputs 1\n  =begin\n=begin\nputs 2\n";
        assert_eq!(to_parsed_text(open_text), "=begin\nnotes\n=end\nputs 1\n  =begin\n");
        assert_eq!(to_parsed_text("=begin\nnotes\n"), "");

        // expect a closed comment to stay
        let closed_text = "puts 1\n=begin\nnotes\n=end\n";
        assert_eq!(to_parsed_text(closed_text), closed_text);
    }

    #[test]
    fn replaces_a_block_mark_before_a_windows_line_end() {
        assert_eq!(to_parsed_text("link_to name, &\r\n"), "link_to name, _\r\n");
    }

    #[test]
    fn finds_the_template_of_a_generator() {
        let template_text = "class <%= class_name %>Report\nend\n";
        assert!(is_generator_template(
            "lib/generators/report/templates/report.rb",
            template_text
        ));
        assert!(!is_generator_template("lib/reports/report.rb", template_text));
        assert!(!is_generator_template(
            "lib/generators/report/templates/report.rb",
            "class Report\nend\n"
        ));
    }
}
