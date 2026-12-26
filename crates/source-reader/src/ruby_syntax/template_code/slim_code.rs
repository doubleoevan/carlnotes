//! Takes the Ruby code out of a Slim template.

use super::TemplateCode;
use super::indented_code::{BlockRule, DeeperLines, IndentedReader, StatementOutput, read_indented_code};
use crate::ruby_syntax::ruby_text::is_name_letter;
use crate::untyped_languages::template_text::{find_closing_bracket, find_text_end};

/// Lists the brackets that can stand around the attributes of a tag.
const ATTRIBUTE_BRACKETS: [char; 3] = ['[', '(', '{'];

/// Returns the code of a Slim template at its lines.
pub(super) fn read_slim_code(source_text: &str) -> TemplateCode {
    read_indented_code(source_text, BlockRule::BlockWord, read_slim_line)
}

/// Reads one line of a template.
fn read_slim_line(indented_reader: &mut IndentedReader<'_>) {
    let line_text = indented_reader.line_text();
    if let Some(statement_text) = line_text.strip_prefix('-') {
        indented_reader.add_statement(statement_text, StatementOutput::Silent);
    } else if line_text.starts_with('=') {
        read_slim_output(indented_reader);
    } else if line_text.starts_with(['|', '\'']) || line_text.starts_with("/!") {
        // read the values in a text and in a comment that the page keeps
        indented_reader.add_values_in_text(line_text, false);
        indented_reader.open_deeper_lines(DeeperLines::Text);
    } else if line_text.starts_with('/') && !line_text.starts_with("/[") {
        indented_reader.open_deeper_lines(DeeperLines::Comment);
    } else if let Some(engine_name) = to_engine_name(line_text) {
        // read the lines below as the engine does. a line of HTML is a text
        indented_reader.open_engine_lines(engine_name, DeeperLines::Text);
    } else if line_text.starts_with(['<', '/']) {
        indented_reader.add_values_in_text(line_text, false);
    } else {
        read_slim_tag(indented_reader);
    }
}

/// Returns the name of the engine that reads the deeper lines, as in `javascript:`.
fn to_engine_name(line_text: &str) -> Option<&str> {
    let engine_name = line_text.strip_suffix(':')?;
    engine_name.chars().all(is_name_letter).then_some(engine_name)
}

/// Reads a tag such as `td.total title=rental.name = rental.total`. Another tag can follow after a colon, as in
/// `li: a href=path`.
fn read_slim_tag(indented_reader: &mut IndentedReader<'_>) {
    loop {
        let line_text = indented_reader.line_text();
        let is_tag_character =
            |line_character| is_name_letter(line_character) || ['.', '#', '-', ':'].contains(&line_character);
        let text_after = line_text.trim_start_matches(is_tag_character);
        let tag_name = &line_text[..line_text.len() - text_after.len()];

        // read the attributes after the name
        indented_reader.skip_to_text(text_after);
        read_slim_attributes(indented_reader);

        // go on with the tag after the colon
        let line_text = indented_reader.line_text().trim_start();
        let inner_text = if tag_name.ends_with(':') {
            Some(line_text)
        } else {
            line_text.strip_prefix(':')
        };

        // stop if no tag follows after a colon
        let Some(inner_text) = inner_text.filter(|inner_text| !inner_text.is_empty()) else {
            break;
        };
        indented_reader.skip_to_text(inner_text.trim_start());
    }

    // read the value after the attributes
    let line_text = indented_reader.line_text().trim_start();
    if line_text.starts_with('=') {
        indented_reader.skip_to_text(line_text);
        read_slim_output(indented_reader);
        return;
    }

    // read the text after the attributes. the deeper lines below it belong to it
    if !line_text.is_empty() {
        indented_reader.add_values_in_text(line_text, false);
        indented_reader.open_deeper_lines(DeeperLines::Text);
    }
}

/// Reads a printed value, such as `= rental.total` and `== rental.note`. The marks after the `=` add spaces.
fn read_slim_output(indented_reader: &mut IndentedReader<'_>) {
    let line_text = indented_reader.line_text();
    let statement_text = line_text.trim_start_matches('=').trim_start_matches(['<', '>', '\'']);
    indented_reader.add_statement(
        statement_text,
        StatementOutput::for_printed_value(line_text.starts_with("==")),
    );
}

/// Reads the attributes of a tag, with brackets around them or without.
fn read_slim_attributes(indented_reader: &mut IndentedReader<'_>) {
    if indented_reader.line_text().trim_start().starts_with(ATTRIBUTE_BRACKETS) {
        indented_reader.skip_to_text(indented_reader.line_text().trim_start());
        if let Some(attribute_text) = indented_reader.take_bracketed_text() {
            indented_reader.read_text_lines(attribute_text, read_bracketed_attributes);
        }
    }

    // read one attribute after another
    while let Some(text_after) = read_attribute(indented_reader, indented_reader.line_text()) {
        indented_reader.skip_to_text(text_after);
    }
}

/// Reads the attributes on one line between brackets, where a name can stand alone, as in `[disabled]`.
fn read_bracketed_attributes<'text>(indented_reader: &mut IndentedReader<'text>, attribute_text: &'text str) {
    let mut remaining_text = attribute_text.trim_start();
    while !remaining_text.is_empty() {
        remaining_text = match read_attribute(indented_reader, remaining_text) {
            Some(text_after) => text_after.trim_start(),
            None => remaining_text
                .split_once(char::is_whitespace)
                .map_or("", |(_, text_after)| text_after.trim_start()),
        };
    }
}

/// Reads an attribute such as `title=rental.name` or `*attributes`. Returns the text after it, or nothing if the text
/// starts with no attribute.
fn read_attribute<'text>(indented_reader: &mut IndentedReader<'text>, line_text: &'text str) -> Option<&'text str> {
    let attribute_text = line_text.trim_start();
    let value_text = attribute_text.strip_prefix('*').or_else(|| {
        // read a name of at least one character
        let is_name_end = |attribute_character: char| {
            attribute_character.is_whitespace() || "\"'<>/=()[]{}".contains(attribute_character)
        };
        let name_length = attribute_text
            .find(is_name_end)
            .filter(|name_length| *name_length > 0)?;
        attribute_text[name_length..].trim_start().strip_prefix('=')
    })?;

    // read the values inside a quoted text
    let is_raw_value = value_text.starts_with('=');
    let value_text = value_text.trim_start_matches('=').trim_start();
    if value_text.starts_with(['"', '\'']) {
        let text_length = find_quoted_text_end(value_text);
        indented_reader.add_values_in_text(&value_text[..text_length], is_raw_value);
        return Some(&value_text[text_length..]);
    }

    // read any other value as code
    let value_length = find_attribute_value_end(value_text);
    indented_reader.add_template_value(&value_text[..value_length], is_raw_value);
    Some(&value_text[value_length..])
}

/// Finds the place after a quoted text. A quote inside a value such as `#{t("name")}` does not end it.
fn find_quoted_text_end(quoted_text: &str) -> usize {
    let quote_sign = quoted_text.chars().next();
    let mut text_offset = 1;
    while let Some(text_character) = quoted_text[text_offset..].chars().next() {
        // pass over a whole value
        if quoted_text[text_offset..].starts_with("#{") {
            let Some(value_length) = find_closing_bracket(&quoted_text[text_offset + 2..], '{') else {
                break;
            };
            text_offset += value_length + 3;
            continue;
        }

        // end at the quote that starts the text
        text_offset += text_character.len_utf8();
        if Some(text_character) == quote_sign {
            return text_offset;
        }
    }
    quoted_text.len()
}

/// Finds the end of a value, which is the first space outside brackets and quoted texts.
fn find_attribute_value_end(value_text: &str) -> usize {
    let mut text_offset = 0;
    while let Some(value_character) = value_text[text_offset..].chars().next() {
        // pass over brackets and a quoted text as a whole
        let offset_after_character = text_offset + value_character.len_utf8();
        let next_text_offset = match value_character {
            '(' | '[' | '{' => find_closing_bracket(&value_text[offset_after_character..], value_character)
                .map(|inner_length| offset_after_character + inner_length + 1),
            '"' | '\'' => find_text_end(value_text, text_offset).map(|quote_offset| quote_offset + 1),
            _ if value_character.is_whitespace() => return text_offset,
            _ => Some(offset_after_character),
        };

        // take the whole line if a bracket or a quote never closes
        let Some(next_text_offset) = next_text_offset else {
            break;
        };
        text_offset = next_text_offset;
    }
    value_text.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_loop_and_the_tags_inside_it() {
        let source_text = "doctype html\ntable.rentals\n  - @rentals.each do |rental|\n    tr id=\"rental_#{dom_id(rental, \"row\")}\" class=rental.kind\n      td = rental.customer.name\n      td.note == rental.note\n      td: a href=rental_path(rental, tab: \"open\") title=\"Open\" #{rental.number}\n  p= total\n";
        assert_eq!(
            read_slim_code(source_text).describe_code(),
            [
                "3 @rentals.each do |rental|;",
                "4 <print>dom_id(rental, \"row\"); <print>rental.kind;",
                "5 <print> rental.customer.name;",
                "6 <raw> rental.note;",
                "7 <print>rental_path(rental, tab: \"open\"); <print>rental.number;",
                "8 end; <print> total;",
            ]
        );
    }

    #[test]
    fn adds_the_word_that_a_block_leaves_out() {
        let source_text = "= link_to rental_path(@rental)\n  | Open\n- if @late\n  p Late\n- else\n  p Open\n- @rental.bikes.each do |bike|\n  = bike.name\n";
        assert_eq!(
            read_slim_code(source_text).describe_code(),
            [
                "1 <print> link_to rental_path(@rental) do;",
                "3 end; if @late;",
                "5 else;",
                "7 end; @rental.bikes.each do |bike|;",
                "8 <print> bike.name;",
                "9 end;",
            ]
        );
    }

    #[test]
    fn reads_attributes_in_brackets_and_over_several_lines() {
        let source_text = "input[type=\"text\" disabled\n  value=@rental.name data-id==@rental.id] = note\na *link_attributes(@rental) Open\n= render \"rental\",\n  rental: @rental\n";
        assert_eq!(
            read_slim_code(source_text).describe_code(),
            [
                "2 <print>@rental.name; <raw>@rental.id; <print> note;",
                "3 <print>link_attributes(@rental);",
                "4 <print> render \"rental\",",
                "5 rental: @rental;",
            ]
        );
    }

    #[test]
    fn reads_no_code_from_a_comment_and_only_values_from_a_text() {
        let source_text = "/ the rentals\n  = rental.customer\n/! #{note}\n/[if IE]\n  p = total\njavascript:\n  show(#{total});\nruby:\n  total = 5\n| Total\n  is #{total}\np The total\n  is #{total}\n<b title=\"#{note}\">\np #{{note}} of #{total}\n";
        assert_eq!(
            read_slim_code(source_text).describe_code(),
            [
                "3 <print>note;",
                "5 <print> total;",
                "7 <print>total;",
                "9 total = 5",
                "11 <print>total;",
                "13 <print>total;",
                "14 <print>note;",
                "15 <raw>note; <print>total;",
            ]
        );
    }
}
