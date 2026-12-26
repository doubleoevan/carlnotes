//! Takes the Ruby code out of an ERB template. Every line and every column stays.

use super::TemplateCode;

/// Starts a tag.
const TAG_START: &str = "<%";

/// Ends a tag.
const TAG_END: &str = "%>";

/// Starts a comment, both in the template as `<%#` and in the code of a tag.
const COMMENT_SIGN: char = '#';

/// Returns the code of the tags. Spaces take the place of everything else, and a `;` ends the code of each tag.
pub(super) fn read_erb_code(source_text: &str) -> TemplateCode {
    let mut template_code = TemplateCode::default();
    let mut remaining_text = source_text;
    while let Some(tag_offset) = remaining_text.find(TAG_START) {
        template_code.add_spaces(&remaining_text[..tag_offset + TAG_START.len()]);
        remaining_text = &remaining_text[tag_offset + TAG_START.len()..];

        // `<%%` writes `<%` as text
        if remaining_text.starts_with('%') {
            continue;
        }

        // take the code up to the tag's end. a tag that never ends is text
        let Some((tag_text, text_after)) = remaining_text.split_once(TAG_END) else {
            break;
        };
        let statement_end = template_code.add_tag(tag_text);
        template_code.code_text.push_str(statement_end);
        remaining_text = text_after;
    }

    // keep the lines after the last tag
    template_code.add_spaces(remaining_text);
    template_code
}

impl TemplateCode {
    /// Adds the code of a tag, from the sign after `<%` to the sign before `%>`. Returns the end of its statement,
    /// which has as many characters as `%>`.
    fn add_tag(&mut self, tag_text: &str) -> &'static str {
        // leave out a comment of the template. it ends with the tag, on whatever line that is
        if tag_text.starts_with(COMMENT_SIGN) {
            self.add_spaces(tag_text);
            return "  ";
        }

        // read the signs that say how the tag prints. `<%-` and `-%>` only take spaces away around the tag
        let code_text = tag_text.trim_start_matches(['=', '-']);
        let sign_text = &tag_text[..tag_text.len() - code_text.len()];
        self.add_spaces(sign_text);

        // leave out a tag whose code is only a comment of Ruby, because its comment would go on after the tag
        let is_comment = code_text.trim_start().starts_with(COMMENT_SIGN) && !code_text.contains('\n');
        if is_comment {
            self.add_spaces(code_text);
            return "  ";
        }
        if sign_text.starts_with('=') {
            self.mark_printed_value(sign_text.starts_with("=="));
        }

        // put a space in the place of the last sign of `-%>`
        let ruby_text = code_text.strip_suffix('-').unwrap_or(code_text);
        self.code_text.push_str(ruby_text);
        self.add_spaces(&code_text[ruby_text.len()..]);
        "; "
    }

    /// Adds a space for each byte of a text. Its line ends stay.
    fn add_spaces(&mut self, skipped_text: &str) {
        let to_space = |text_byte| match text_byte {
            b'\n' => '\n',
            _ => ' ',
        };
        self.code_text.extend(skipped_text.bytes().map(to_space));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_each_piece_of_code_at_its_place() {
        let source_text = "<h1>Räder</h1>\n<% @rentals.each do |rental| %>\n  <td><%= rental.name -%></td> <%- if rental.late? -%>!\n<% end %><% end %>\n";
        let template_code = read_erb_code(source_text);

        // expect the length and the lines of the template
        let code_text = &template_code.code_text;
        assert_eq!(code_text.len(), source_text.len());
        assert_eq!(code_text.find("rental.name"), source_text.find("rental.name"));
        assert_eq!(
            template_code.describe_code(),
            [
                "2 @rentals.each do |rental| ;",
                "3 <print> rental.name ; if rental.late? ;",
                "4 end ; end ;",
            ]
        );
    }

    #[test]
    fn leaves_out_a_tag_with_no_code() {
        let source_text = "<%# rental.customer %> <%% rental.customer %> <% # rental.customer %>\n<%=# rental %><%= total %>\n<%\n  # the total\n  total\n%>\n";
        assert_eq!(
            read_erb_code(source_text).describe_code(),
            ["2 <print> total ;", "4 # the total", "5 total", "6 ;"]
        );
    }

    #[test]
    fn leaves_out_a_comment_of_several_lines() {
        let source_text = "<%# a page of the list\n  - rental: the shown row's customer\n-%>\n<% # the total\n  total %>\n<%= rental.name %>\n";
        let template_code = read_erb_code(source_text);
        assert_eq!(
            template_code.describe_code(),
            ["4 # the total", "5 total ;", "6 <print> rental.name ;"]
        );
        assert_eq!(template_code.code_text.len(), source_text.len());
    }

    #[test]
    fn marks_a_value_that_the_tag_prints_as_it_is() {
        assert_eq!(
            read_erb_code("<%== note %> <%= note %>").describe_code(),
            ["1 <raw> note ; <print> note ;"]
        );
    }

    #[test]
    fn leaves_out_a_tag_that_never_ends() {
        let source_text = "<%= total %>\n<% rental.customer\n<%= rental.bikes";
        let template_code = read_erb_code(source_text);
        assert_eq!(template_code.describe_code(), ["1 <print> total ;"]);
        assert_eq!(template_code.code_text.len(), source_text.len());
    }
}
