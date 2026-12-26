//! Takes the Ruby code out of a Haml template.

use std::borrow::Cow;

use super::TemplateCode;
use super::indented_code::{
    BlockRule, DeeperLines, IndentedReader, StatementOutput, ends_with_block_start, read_indented_code,
};
use crate::ruby_syntax::ruby_text::is_name_letter;

/// Returns the code of a Haml template at its lines.
pub(super) fn read_haml_code(source_text: &str) -> TemplateCode {
    read_indented_code(&mark_joined_lines(source_text), BlockRule::DeeperLines, read_haml_line)
}

/// Writes the lines that Haml joins as Ruby does. Haml joins neighboring lines that end with ` |`, and Ruby goes on at
/// the next line after a `\`.
fn mark_joined_lines(source_text: &str) -> Cow<'_, str> {
    if !source_text.lines().any(is_joined_line) {
        return Cow::Borrowed(source_text);
    }

    // keep each line that is not joined
    let mut marked_text = String::with_capacity(source_text.len());
    let mut source_lines = source_text.lines().peekable();
    while let Some(line_text) = source_lines.next() {
        if !is_joined_line(line_text) {
            marked_text.push_str(line_text);
            marked_text.push('\n');
            continue;
        }

        // take the `|` away, and go on at the next line if it is joined too
        marked_text.push_str(line_text.trim_end().trim_end_matches('|'));
        if source_lines.peek().is_some_and(|next_text| is_joined_line(next_text)) {
            marked_text.push('\\');
        }
        marked_text.push('\n');
    }
    Cow::Owned(marked_text)
}

/// Says whether Haml joins a line with its neighbors. A block such as `do | rental |` ends with a `|` too.
fn is_joined_line(line_text: &str) -> bool {
    let line_text = line_text.trim_end();
    line_text.ends_with(" |") && !ends_with_block_start(line_text)
}

/// Reads one line of a template.
fn read_haml_line(indented_reader: &mut IndentedReader<'_>) {
    let line_text = indented_reader.line_text();
    if let Some(statement_text) = line_text.strip_prefix('-') {
        // pass over a comment with the lines that stand deeper. a comma at its end does not make it go on
        if statement_text.trim_start().starts_with('#') {
            indented_reader.open_deeper_lines(DeeperLines::Comment);
            return;
        }
        indented_reader.add_statement(statement_text, StatementOutput::Silent);
    } else if let Some(filter_name) = line_text.strip_prefix(':') {
        indented_reader.open_engine_lines(filter_name, DeeperLines::RawText);
    } else if line_text.starts_with(['%', '.', '#']) && !line_text.starts_with("#{") {
        // `#{` starts a value and `#` before a name starts a tag
        read_haml_tag(indented_reader);
    } else {
        read_haml_output(indented_reader);
    }
}

/// Reads a tag such as `%td.total{title: rental.name}= rental.total`.
fn read_haml_tag(indented_reader: &mut IndentedReader<'_>) {
    let line_text = indented_reader.line_text();
    let is_tag_character =
        |line_character| is_name_letter(line_character) || ['%', '.', '#', '-', ':'].contains(&line_character);
    indented_reader.skip_to_text(line_text.trim_start_matches(is_tag_character));

    // read the attributes in braces as pairs. the ones in round brackets hold only names and texts
    while indented_reader.line_text().starts_with(['{', '(', '[']) {
        let has_attribute_pairs = indented_reader.line_text().starts_with('{');
        let Some(attribute_text) = indented_reader.take_bracketed_text() else {
            return;
        };

        // keep the line of each value
        if has_attribute_pairs {
            indented_reader.add_attribute_pairs(attribute_text);
        } else {
            indented_reader.read_text_lines(attribute_text, |indented_reader, line_text| {
                indented_reader.add_values_in_text(line_text, false);
            });
        }
    }

    // pass over the marks that take the spaces around the tag away
    let line_text = indented_reader.line_text();
    indented_reader.skip_to_text(line_text.trim_start_matches(['<', '>']));
    read_haml_output(indented_reader);
}

/// Reads a printed value, such as `= rental.total` and `!= rental.note`, or a text.
fn read_haml_output(indented_reader: &mut IndentedReader<'_>) {
    let line_text = indented_reader.line_text();
    let value_text = line_text.trim_start_matches(['!', '&']);

    // read `==` as a text with values
    let printed_text = value_text
        .strip_prefix(['=', '~'])
        .filter(|printed_text| !printed_text.starts_with('='));
    let Some(printed_text) = printed_text else {
        indented_reader.add_values_in_text(line_text, line_text.starts_with('!'));
        return;
    };

    // read any other sign as a value
    indented_reader.add_statement(
        printed_text,
        StatementOutput::for_printed_value(line_text.starts_with('!')),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_loop_and_the_tags_inside_it() {
        let source_text = "%table\n  - @rentals.each do |rental|\n    %tr[rental]\n      %td= rental.customer.name\n      %td.note!= rental.note\n\n      Total: #{rental.total} of #{rental.shop.name}\n  %p= total\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "2 @rentals.each do |rental|;",
                "4 <print> rental.customer.name;",
                "5 <raw> rental.note;",
                "7 <print>rental.total; <print>rental.shop.name;",
                "8 end; <print> total;",
            ]
        );
    }

    #[test]
    fn closes_each_block_before_the_next_line_that_is_not_deeper() {
        let source_text = "- if @rental.late?\n  %p Late\n- elsif @rental.open?\n  - case @rental.kind\n  - when :bike\n    = bike_icon\n  - else\n    = shop_icon\n- else\n  = link_to rental_path do\n    Open\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "1 if @rental.late?;",
                "3 elsif @rental.open?;",
                "4 case @rental.kind;",
                "5 when :bike;",
                "6 <print> bike_icon;",
                "7 else;",
                "8 <print> shop_icon;",
                "9 end; else;",
                "10 <print> link_to rental_path do;",
                "12 end; end;",
            ]
        );
    }

    #[test]
    fn reads_attributes_and_statements_over_several_lines() {
        let source_text = "%a.button{href: rental_path(rental),\n  data: { title: rental.customer.name }}= t('open')\n%td(title=\"#{rental.name}\" id=id)<> text\n= form_with model: @rental,\n    url: rentals_path do |form|\n  = form.submit\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "1 [href: rental_path(rental),",
                "2 data: { title: rental.customer.name }]; <print> t('open');",
                "3 <print>rental.name;",
                "4 <print> form_with model: @rental,",
                "5 url: rentals_path do |form|;",
                "6 <print> form.submit;",
                "7 end;",
            ]
        );
    }

    #[test]
    fn joins_the_lines_that_end_with_a_bar() {
        let source_text = "= render \"rental\", locals: { |\n    rental: @rental, |  \n  } |\n%hr\n%p{ title: @rental.name + | \n  @rental.kind }= t('open') |\n- @rentals.each do | rental |\n  = rental.total\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "1 <print> render \"rental\", locals: { \\",
                "2 rental: @rental, \\",
                "3 };",
                "5 [ title: @rental.name + \\",
                "6 @rental.kind ]; <print> t('open');",
                "7 @rentals.each do | rental |;",
                "8 <print> rental.total;",
                "9 end;",
            ]
        );
    }

    #[test]
    fn closes_a_block_after_the_deeper_lines_of_any_statement() {
        let source_text = "- @rentals.each do |rental|\n- next if rental.closed?\n  = rental.total\n- rental_kind = if @late\n  %p Late\n- else\n  %p Open\n%p= total\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "1 @rentals.each do |rental|;",
                "2 next if rental.closed?;",
                "3 <print> rental.total;",
                "4 end; rental_kind = if @late;",
                "6 else;",
                "8 end; <print> total;",
            ]
        );
    }

    #[test]
    fn reads_no_code_from_a_comment_and_only_values_from_a_filter() {
        let source_text = "!!! 5\n-# the rentals\n  = rental.customer\n:javascript\n  if (total) { show(#{total}) }\n:ruby\n  total = 5\n/ #{note}\n  %p= total\n\\= total\n- # the late rentals,\n- # see rental.late?\n= note\n%p Open #{note}\n%p! Open #{note}\n:escaped\n  #{note}\n";
        assert_eq!(
            read_haml_code(source_text).describe_code(),
            [
                "5 <raw>total;",
                "7 total = 5",
                "8 <print>note;",
                "9 <print> total;",
                "13 <print> note;",
                "14 <print>note;",
                "15 <raw>note;",
                "17 <print>note;",
            ]
        );
    }
}
