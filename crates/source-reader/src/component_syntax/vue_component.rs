//! Reads the blocks of a Vue component, and turns its template into code in place.
//!
//! `{{ price }}` becomes `;( price );`, a handler becomes a function, and an element with `v-for` becomes a loop around
//! its own code.

use std::collections::HashMap;
use std::ops::Range;

use crate::component_syntax::code_in_place::CodeInPlace;
use crate::component_syntax::component_script::{ComponentScript, TemplateTag};
use crate::component_syntax::markup_scanner::{
    MarkupAttribute, OpeningTag, find_byte, find_closing_tag, find_name_end, find_text, is_void_element,
    read_opening_tag, skip_comment,
};

/// Holds an element that is still open.
struct OpenElement {
    /// Holds where the element's name stands.
    name: Range<usize>,
    /// Holds the offset of the element.
    start: usize,
    /// Says whether the element is a loop.
    is_repeated: bool,
    /// Says whether Vue prints the element's content as it is written.
    is_verbatim: bool,
}

/// Holds the elements that are open at one place of a template.
#[derive(Default)]
struct OpenElements {
    /// Holds the elements from the outermost to the innermost.
    elements: Vec<OpenElement>,
    /// Counts the open elements of each name, so that a closing tag without an element needs no search.
    counts_by_name: HashMap<String, usize>,
}

impl OpenElements {
    /// Opens an element.
    fn push(&mut self, element_name: &str, element: OpenElement) {
        *self
            .counts_by_name
            .entry(element_name.to_ascii_lowercase())
            .or_default() += 1;
        self.elements.push(element);
    }

    /// Notes that an element is closed.
    fn count_closed(&mut self, element_name: &str) {
        if let Some(open_count) = self.counts_by_name.get_mut(&element_name.to_ascii_lowercase()) {
            *open_count = open_count.saturating_sub(1);
        }
    }

    /// Finds the innermost open element with a name, in any letter case.
    fn find_innermost(&self, element_name: &str, source_text: &str) -> Option<usize> {
        let open_count = self.counts_by_name.get(&element_name.to_ascii_lowercase())?;
        if *open_count == 0 {
            return None;
        }

        // the count says that the search ends at an element
        self.elements.iter().rposition(|element| {
            let open_name = source_text.get(element.name.clone()).unwrap_or_default();
            open_name.eq_ignore_ascii_case(element_name)
        })
    }
}

/// Holds what the walk through a component has found.
struct VueReader<'text> {
    /// Holds the component's text.
    source_text: &'text str,
    /// Holds the code in its place.
    code: CodeInPlace<'text>,
    /// Holds the finished parts.
    component_script: ComponentScript,
}

/// Reads a component's file.
pub fn read_vue_component(source_text: &str) -> ComponentScript {
    let source = source_text.as_bytes();
    let mut vue_reader = VueReader {
        source_text,
        code: CodeInPlace::new(source_text),
        component_script: ComponentScript::default(),
    };

    // read one block after the other. text between two blocks says nothing
    let mut offset = 0;
    while let Some(tag_offset) = find_byte(source, offset, b'<') {
        let is_block = source.get(tag_offset + 1).is_some_and(u8::is_ascii_alphabetic);
        offset = match skip_comment(source, tag_offset) {
            Some(comment_end) => comment_end,
            None if is_block => vue_reader.read_block(tag_offset),
            None => tag_offset + 1,
        };
    }

    // finish the code
    let mut component_script = vue_reader.component_script;
    component_script.code = vue_reader.code.into_code().unwrap_or_default();
    component_script
}

impl<'text> VueReader<'text> {
    /// Reads one block of the file, and returns the offset behind it.
    fn read_block(&mut self, tag_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let opening_tag = read_opening_tag(source, tag_offset);
        self.keep_script_source(&opening_tag);
        if opening_tag.is_self_closing {
            return opening_tag.end;
        }

        // read a template of HTML. a template in another language is plain text to Vue
        let block_name = self.to_text(&opening_tag.name);
        let block_language = self.find_attribute(&opening_tag, "lang").unwrap_or_default();
        if block_name == "template" && matches!(block_language, "" | "html") {
            return self.read_template(opening_tag.end);
        }

        // keep a script. every other block is text up to its closing tag
        let block_end = find_closing_tag(source, opening_tag.end, block_name).unwrap_or(source.len());
        if block_name == "script" && self.component_script.accepts_script(block_language) {
            // Only setup runs once for each rendered instance.
            if opening_tag
                .attributes
                .iter()
                .any(|attribute| self.to_text(&attribute.name) == "setup")
            {
                self.component_script.instance_blocks.push(opening_tag.end..block_end);
            }
            // Preserve both module and instance script positions.
            self.component_script.script_blocks.push(opening_tag.end..block_end);
            self.code.keep(opening_tag.end..block_end);
            self.code.write(block_end, ";");
        }
        find_byte(source, block_end, b'>').map_or(source.len(), |tag_end| tag_end + 1)
    }

    /// Turns `<script src="./order.js">` into an import of that file.
    fn keep_script_source(&mut self, opening_tag: &OpeningTag) {
        let source_attribute = opening_tag
            .attributes
            .iter()
            .find(|attribute| self.to_text(&attribute.name) == "src");
        if let Some(MarkupAttribute {
            value: Some(value),
            end,
            ..
        }) = source_attribute
            && self.to_text(&opening_tag.name) == "script"
            && *end > value.end
            && self.code.write_before(value.start - 1, "import ")
        {
            self.code.keep(value.start - 1..*end);

            self.code.write(*end, ";");
        }
    }

    /// Reads the template from its first byte, and returns the offset behind its closing tag.
    fn read_template(&mut self, start_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let mut open_elements = OpenElements::default();
        let mut has_closing_marks = true;
        let mut offset = start_offset;

        // go from one tag or value to the next
        while let Some(mark_offset) = find_mark(source, offset) {
            let innermost_element = open_elements.elements.last();
            let is_verbatim = innermost_element.is_some_and(|element| element.is_verbatim);

            // read a printed value. a mark that nothing closes is text, and so is every mark behind it
            if source[mark_offset] == b'{' {
                let value_start = mark_offset + 2;
                let value_end = has_closing_marks.then(|| find_text(source, value_start, b"}}"));
                let Some(value_end) = value_end.flatten() else {
                    has_closing_marks = false;
                    offset = value_start;
                    continue;
                };

                if !is_verbatim {
                    self.keep_value(value_start..value_end);
                }
                offset = value_end + 2;
                continue;
            }

            // read a comment, a closing tag or an opening tag. any other mark is text
            offset = match source.get(mark_offset + 1) {
                Some(b'!') => skip_comment(source, mark_offset).unwrap_or(mark_offset + 1),
                Some(b'/') => {
                    let name_end = find_name_end(source, mark_offset + 2);
                    let name = mark_offset + 2..name_end;
                    let tag_end = find_byte(source, name_end, b'>').map_or(source.len(), |tag_end| tag_end + 1);

                    // the template's own closing tag ends the walk
                    if self.close_element(&mut open_elements, &name, mark_offset) {
                        return tag_end;
                    }
                    tag_end
                }
                Some(byte) if byte.is_ascii_alphabetic() => {
                    self.read_element(&mut open_elements, mark_offset, is_verbatim)
                }

                _ => mark_offset + 1,
            };
        }
        source.len()
    }

    /// Closes the element with a name and every open element inside it. Says whether the name closes the template
    /// itself.
    fn close_element(&mut self, open_elements: &mut OpenElements, name: &Range<usize>, closing_offset: usize) -> bool {
        let closing_name = self.to_text(name);
        let element_index = open_elements.find_innermost(closing_name, self.source_text);
        let has_closed_template = element_index.is_none() && closing_name == "template";

        // skip a closing tag that no element has. the end of the template closes everything
        let Some(first_index) = element_index.or(has_closed_template.then_some(0)) else {
            return false;
        };

        // close the innermost element first
        let closed_elements = open_elements.elements.split_off(first_index);
        let mut brace_offset = closing_offset;
        for closed_element in closed_elements.into_iter().rev() {
            open_elements.count_closed(self.to_text(&closed_element.name));

            // end the loop that the element stands for
            if closed_element.is_repeated {
                self.code.write(brace_offset, "}");
                brace_offset += 1;
                let repeated_element = closed_element.start..closing_offset;
                self.component_script.repeated_elements.push(repeated_element);
            }
        }

        has_closed_template
    }

    /// Reads an element's opening tag, and returns the offset behind it.
    fn read_element(&mut self, open_elements: &mut OpenElements, tag_offset: usize, is_inside_verbatim: bool) -> usize {
        let source = self.source_text.as_bytes();

        let opening_tag = read_opening_tag(source, tag_offset);
        let tag_name = self.to_text(&opening_tag.name);
        let is_verbatim = is_inside_verbatim || self.has_attribute(&opening_tag, "v-pre");
        let has_no_content = opening_tag.is_self_closing || is_void_element(tag_name);

        // note the tag, and read its attributes in their order
        self.component_script.template_tags.push(TemplateTag {
            name: tag_name.to_owned(),
            offset: opening_tag.name.start,
        });
        let is_repeated = !is_verbatim && self.has_attribute(&opening_tag, "v-for");
        if !is_verbatim {
            // keep the last byte of a loop with no content for the brace that ends the loop
            let free_end = opening_tag.end - usize::from(is_repeated && has_no_content);
            for attribute in &opening_tag.attributes {
                self.read_directive(attribute, free_end);
            }
        }

        // a script or a style inside the template is text
        if !has_no_content && matches!(tag_name, "script" | "style") {
            return find_closing_tag(source, opening_tag.end, tag_name).unwrap_or(source.len());
        }

        if !has_no_content {
            let element = OpenElement {
                name: opening_tag.name,
                start: tag_offset,
                is_repeated,
                is_verbatim,
            };
            open_elements.push(tag_name, element);
        } else if is_repeated {
            // the byte holds a semicolon already if the loop has no body
            self.code.write(opening_tag.end - 1, "}");
            self.component_script
                .repeated_elements
                .push(tag_offset..opening_tag.end);
        }
        opening_tag.end
    }

    /// Keeps the code of one attribute.
    fn read_directive(&mut self, attribute: &MarkupAttribute, free_end: usize) {
        let attribute_name = self.to_text(&attribute.name);
        let Some(value) = attribute.value.clone() else {
            return;
        };

        let is_handler = attribute_name.starts_with('@') || attribute_name.starts_with("v-on:");
        let declares_names = attribute_name.starts_with('#')
            || attribute_name.starts_with("v-slot")
            || matches!(attribute_name, "slot-scope" | "scope");
        let has_code = is_handler || attribute_name.starts_with([':', '.']) || attribute_name.starts_with("v-");

        // skip a plain attribute, a name that a slot declares and an empty value
        if !has_code || declares_names || self.to_text(&value).trim().is_empty() {
            return;
        }
        if attribute_name == "v-for" {
            self.keep_loop(&value, attribute.end, free_end);
            return;
        }

        // a handler runs later, so it is a function. any other value is an expression
        // a value without quotes has no byte for a closing mark
        let has_quotes = attribute.end > value.end;
        if !has_quotes {
            if self.code.write_before(value.start, ";") {
                self.keep_attribute_value(&value);
                self.record_expression(attribute_name, value);
            }
            return;
        }

        // a short handler at the start of a line has no room for the function
        let has_function = is_handler
            && (self.code.write_before(value.start, ";()=>{") || self.code.write_before(value.start, "()=>{"));
        let closing = if has_function {
            "}"
        } else {
            ")"
        };

        if has_function || self.code.write_before(value.start, ";(") {
            self.keep_attribute_value(&value);
            self.code.write(value.end, closing);

            if value.end + 1 < free_end {
                self.code.write(value.end + 1, ";");
            }

            self.record_expression(attribute_name, value);
        }
    }

    /// Identify raw HTML sinks by directive, regardless of the value's quotes.
    fn record_expression(&mut self, attribute_name: &str, value: Range<usize>) {
        if matches!(
            attribute_name,
            "v-html" | ":innerHTML" | "v-bind:innerHTML" | ".innerHTML"
        ) {
            self.component_script.raw_html_values.push(value);
        } else {
            self.component_script.expressions.push(value);
        }
    }

    /// Keeps a value that the template prints.
    fn keep_value(&mut self, value: Range<usize>) {
        if self.to_text(&value).trim().is_empty() {
            return;
        }

        self.code.write_before(value.start, ";(");
        self.code.keep(value.clone());
        self.code.write(value.end, ");");
        self.component_script.expressions.push(value);
    }

    /// Turns `v-for="(order, index) in orders"` into `for(let [order, index] in orders){`.
    fn keep_loop(&mut self, value: &Range<usize>, attribute_end: usize, free_end: usize) {
        let loop_text = self.to_text(value);
        let Some((names, list_start)) = split_loop(loop_text) else {
            return;
        };

        // write the start of the loop. a tag at the start of a line has no room for the keyword
        let has_room = self.code.write_before(value.start, "for(let ") || self.code.write_before(value.start, "for(");
        if !has_room {
            return;
        }
        self.keep_attribute_value(value);

        // an array takes the names in place of the parentheses
        let names_start = value.start + (names.len() - names.trim_start().len());
        let written_names = names.trim();
        if written_names.starts_with('(') && written_names.ends_with(')') {
            self.code.replace(names_start, "[");
            self.code.replace(names_start + written_names.len() - 1, "]");
        } else if written_names.contains(',') && !written_names.starts_with(['{', '[']) {
            // Vue 2 allows more than one name without parentheses. keep the first
            let first_length = written_names.find(',').unwrap_or(written_names.len());
            self.code
                .blank(names_start + first_length..names_start + written_names.len());
        }
        self.component_script
            .expressions
            .push(value.start + list_start..value.end);

        // open the loop's body at the first free byte behind the value. a loop with no such byte has no body
        self.code.write(value.end, ")");
        if !(attribute_end..free_end).any(|offset| self.code.write(offset, "{")) {
            self.code.write(value.end + 1, ";");
        }
    }

    /// Keeps an attribute's value, with the characters that its entities stand for.
    fn keep_attribute_value(&mut self, value: &Range<usize>) {
        self.code.keep(value.clone());
        let value_text = self.to_text(value);
        if !value_text.contains('&') {
            return;
        }

        for (entity, character) in [
            ("&quot;", "\""),
            ("&amp;", "&"),
            ("&lt;", "<"),
            ("&gt;", ">"),
            ("&#39;", "'"),
            ("&apos;", "'"),
        ] {
            for (position, _) in value_text.match_indices(entity) {
                let entity_start = value.start + position;

                self.code.blank(entity_start..entity_start + entity.len());
                self.code.write(entity_start, character);
            }
        }
    }

    /// Returns the text of a range.
    fn to_text(&self, range: &Range<usize>) -> &'text str {
        self.source_text.get(range.clone()).unwrap_or_default()
    }

    /// Finds the value of an attribute by its name.
    fn find_attribute(&self, opening_tag: &OpeningTag, wanted_name: &str) -> Option<&'text str> {
        let attribute = opening_tag
            .attributes
            .iter()
            .find(|attribute| self.to_text(&attribute.name) == wanted_name)?;
        attribute.value.as_ref().map(|value| self.to_text(value))
    }

    /// Says whether a tag has an attribute.
    fn has_attribute(&self, opening_tag: &OpeningTag, wanted_name: &str) -> bool {
        opening_tag
            .attributes
            .iter()
            .any(|attribute| self.to_text(&attribute.name) == wanted_name)
    }
}

/// Finds the next tag or printed value.
fn find_mark(source: &[u8], start_offset: usize) -> Option<usize> {
    let rest = source.get(start_offset..)?;

    let position = rest.iter().enumerate().position(|(position, byte)| match byte {
        b'<' => true,
        b'{' => rest.get(position + 1) == Some(&b'{'),
        _ => false,
    })?;
    Some(start_offset + position)
}

/// Splits the value of `v-for` into its names and the start of its list.
fn split_loop(loop_text: &str) -> Option<(&str, usize)> {
    let is_space_at = |offset: usize| loop_text.as_bytes().get(offset).is_some_and(u8::is_ascii_whitespace);

    // take the first `in` or `of` with whitespace on both sides
    let keyword_offset = (1..loop_text.len()).find(|offset| {
        let rest = &loop_text.as_bytes()[*offset..];
        (rest.starts_with(b"in") || rest.starts_with(b"of")) && is_space_at(offset - 1) && is_space_at(offset + 2)
    })?;
    Some((loop_text.get(..keyword_offset)?, keyword_offset + 2))
}
