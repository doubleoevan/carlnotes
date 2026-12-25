//! Reads the scripts of a Svelte component, and turns its template into code in place.
//!
//! `{price}` is a block of code as it stands, `{#each orders as order}` becomes a loop, `{#if}` a block and
//! `{#snippet row(order)}` a function.

mod each_bindings;
use each_bindings::EachBindings;
use std::ops::Range;

use crate::component_syntax::code_in_place::CodeInPlace;
use crate::component_syntax::component_script::{ComponentScript, TemplateTag};
use crate::component_syntax::markup_scanner::{
    OpeningTag, find_byte, find_closing_tag, find_name_end, is_name_end, is_void_element, read_opening_tag,
    skip_comment, skip_whitespace,
};
use crate::component_syntax::script_expression::{ExpressionScan, scan_expression};

/// Limits the braces that nothing closes. Svelte compiles no file with one, and each costs a walk to the file's end.
const MAXIMUM_OPEN_BRACES: usize = 20;

/// Holds what the walk through a component has found.
struct SvelteReader<'text> {
    /// Holds the component's text.
    source_text: &'text str,
    /// Holds the code in its place.
    code: CodeInPlace<'text>,
    /// Holds the finished parts.
    component_script: ComponentScript,
    /// Holds how many elements and blocks are open. Only a script outside of them is the component's.
    open_count: usize,
    /// Holds the offset of each open `{#each}`, or nothing for another block.
    open_blocks: Vec<Option<usize>>,
    /// Track the loop names that can hide a sanitized script constant.
    each_bindings: EachBindings<'text>,
    /// Counts the braces that nothing closes.
    open_brace_count: usize,
}

/// Reads a component's file.
pub fn read_svelte_component(source_text: &str) -> ComponentScript {
    let source = source_text.as_bytes();

    let mut svelte_reader = SvelteReader {
        source_text,
        code: CodeInPlace::new(source_text),
        component_script: ComponentScript::default(),
        open_count: 0,
        open_blocks: Vec::new(),
        each_bindings: EachBindings::default(),
        open_brace_count: 0,
    };

    // go from one tag or value to the next
    let mut offset = 0;
    while let Some(position) = source[offset..].iter().position(|byte| matches!(byte, b'<' | b'{')) {
        let mark_offset = offset + position;

        offset = if source[mark_offset] == b'{' {
            svelte_reader.read_tag_in_braces(mark_offset)
        } else {
            svelte_reader.read_markup(mark_offset)
        };
    }

    // finish the code
    let mut component_script = svelte_reader.component_script;
    component_script.code = svelte_reader.code.into_code().unwrap_or_default();
    component_script
}

impl<'text> SvelteReader<'text> {
    /// Reads a comment or a tag, and returns the offset behind it.
    fn read_markup(&mut self, mark_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        if let Some(comment_end) = skip_comment(source, mark_offset) {
            return comment_end;
        }
        match source.get(mark_offset + 1) {
            Some(b'/') => {
                self.open_count = self.open_count.saturating_sub(1);

                find_byte(source, mark_offset, b'>').map_or(source.len(), |tag_end| tag_end + 1)
            }
            Some(byte) if byte.is_ascii_alphabetic() => self.read_element(mark_offset),
            _ => mark_offset + 1,
        }
    }

    /// Reads an element's opening tag, and a script or a style to its end. Returns the offset behind it.
    fn read_element(&mut self, tag_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let name_end = find_name_end(source, tag_offset + 1);
        let tag_name = self.to_text(&(tag_offset + 1..name_end));
        let is_text_element = matches!(tag_name, "script" | "style");

        // keep the component's own scripts
        if is_text_element && self.open_count == 0 {
            let opening_tag = read_opening_tag(source, tag_offset);
            let block_end = find_closing_tag(source, opening_tag.end, tag_name).unwrap_or(source.len());
            if tag_name == "script" && !opening_tag.is_self_closing {
                self.keep_script(&opening_tag, opening_tag.end..block_end);
            }
            return find_byte(source, block_end, b'>').map_or(source.len(), |tag_end| tag_end + 1);
        }

        // note the tag, and read its attributes
        self.component_script.template_tags.push(TemplateTag {
            name: tag_name.to_owned(),
            offset: tag_offset + 1,
        });
        let (tag_end, is_self_closing) = self.read_attributes(name_end);
        if is_self_closing || is_void_element(tag_name) {
            return tag_end;
        }

        // a script or a style inside an element is text
        if is_text_element {
            let block_end = find_closing_tag(source, tag_end, tag_name).unwrap_or(source.len());
            return find_byte(source, block_end, b'>').map_or(source.len(), |tag_end| tag_end + 1);
        }
        self.open_count += 1;
        tag_end
    }

    /// Keeps a script block, and notes its language and whether it runs once for each component.
    fn keep_script(&mut self, opening_tag: &OpeningTag, block: Range<usize>) {
        let mut is_module = false;
        let mut block_language = String::new();
        for attribute in &opening_tag.attributes {
            let value = attribute.value.as_ref().map(|value| self.to_text(value));
            match (self.source_text.get(attribute.name.clone()), value) {
                (Some("module"), _) | (Some("context"), Some("module")) => is_module = true,
                (Some("lang" | "type"), Some(language)) if block_language.is_empty() => {
                    language.clone_into(&mut block_language);
                }
                _ => {}
            }
        }

        // keep the code, and end its last statement
        if !self.component_script.accepts_script(&block_language) {
            return;
        }
        if !is_module {
            self.component_script.instance_blocks.push(block.clone());
        }
        // Preserve the visible script at its original offsets.
        self.code.keep(block.clone());
        self.code.write(block.end, ";");
        self.component_script.script_blocks.push(block);
    }

    /// Reads the attributes of a tag. Returns the offset behind the tag and whether the tag closes itself.
    fn read_attributes(&mut self, start_offset: usize) -> (usize, bool) {
        let source = self.source_text.as_bytes();
        let mut offset = start_offset;
        loop {
            offset = skip_whitespace(source, offset);

            match source.get(offset) {
                None => return (source.len(), true),
                Some(b'>') => return (offset + 1, false),
                Some(b'/') => match source.get(offset + 1) {
                    Some(b'>') => return (offset + 2, true),
                    Some(b'/') => offset = find_byte(source, offset, b'\n').unwrap_or(source.len()),
                    _ => offset += 1,
                },

                Some(b'{') => offset = self.read_attribute_in_braces(offset),
                Some(_) => offset = self.read_attribute(offset),
            }
        }
    }

    /// Reads `{name}`, `{...props}` or `{@attach action}` in a tag, and returns the offset behind it.
    fn read_attribute_in_braces(&mut self, brace_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let Some(expression_scan) = scan_expression(source, brace_offset + 1) else {
            return source.len();
        };

        let content = brace_offset + 1..expression_scan.end;
        let content_text = self.to_text(&content);
        let code_start = content_text.len() - content_text.trim_start().len();
        let written_text = content_text.trim_start();

        // skip the dots or the name of the tag
        let prefix_length = if written_text.starts_with("...") {
            3
        } else if written_text.starts_with("@attach") {
            7
        } else {
            0
        };

        self.keep_block(brace_offset, content.start + code_start + prefix_length..content.end);
        expression_scan.end + 1
    }

    /// Reads one attribute with a name, and returns the offset behind it.
    fn read_attribute(&mut self, start_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let rest = &source[start_offset..];
        let is_name_byte = |byte: &&u8| !is_name_end(**byte) && !matches!(byte, b'=' | b'"' | b'\'');
        let name_length = rest.iter().take_while(is_name_byte).count().max(1);

        let name = start_offset..start_offset + name_length;
        let has_value = source.get(skip_whitespace(source, name.end)) == Some(&b'=');
        self.keep_directive_name(&name, has_value);
        if !has_value {
            return name.end;
        }

        // read the values of a quoted text, or the value up to whitespace or to the end of the tag
        let value_offset = skip_whitespace(source, skip_whitespace(source, name.end) + 1);
        let quote = source
            .get(value_offset)
            .copied()
            .filter(|byte| matches!(byte, b'"' | b'\''));
        let declares_names = self.to_text(&name).starts_with("let:");
        let mut offset = value_offset + usize::from(quote.is_some());

        while let Some(&byte) = source.get(offset) {
            let is_end = match quote {
                Some(quote) => byte == quote,
                None => byte.is_ascii_whitespace() || byte == b'>' || source[offset..].starts_with(b"/>"),
            };

            if is_end {
                break;
            }
            if byte != b'{' {
                offset += 1;
                continue;
            }

            // keep a value between braces. the equals sign gives an object its parentheses
            let Some(expression_scan) = scan_expression(source, offset + 1) else {
                return source.len();
            };
            let value = offset + 1..expression_scan.end;

            if !declares_names && !self.to_text(&value).trim().is_empty() {
                let is_whole_value = quote.is_none() && offset == value_offset;
                if is_whole_value && self.code.write_before(value.start, ";(") {
                    self.code.keep(value.clone());
                    self.code.write(value.end, ")");

                    self.code.write(value.end + 1, ";");
                    self.component_script.expressions.push(value.clone());
                } else {
                    self.keep_block(offset, value.clone());
                }
            }

            offset = value.end + 1;
        }
        offset + usize::from(quote.is_some())
    }

    /// Keeps the name behind `use:`, `transition:` and the like, which stands for a function, and the name behind
    /// `bind:` or `class:` with no value, which stands for a variable.
    fn keep_directive_name(&mut self, name: &Range<usize>, has_value: bool) {
        let Some((directive, written_name)) = self.to_text(name).split_once(':') else {
            return;
        };

        let names_function = matches!(directive, "use" | "transition" | "in" | "out" | "animate");
        let names_variable = !has_value && matches!(directive, "bind" | "class" | "style");
        if !names_function && !names_variable {
            return;
        }

        // leave out the modifiers behind the name
        let name_start = name.start + directive.len() + 1;
        let name_length = written_name.find('|').unwrap_or(written_name.len());
        let is_identifier = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | b'.');
        let is_name = written_name[..name_length].bytes().all(is_identifier);
        if is_name && name_length > 0 && self.code.write_before(name_start, ";") {
            self.code.keep(name_start..name_start + name_length);
            // the value's own mark ends the name
            if !has_value {
                self.code.write(name_start + name_length, ";");
            }
        }
    }

    /// Keeps a value between braces as a block of code.
    fn keep_block(&mut self, brace_offset: usize, value: Range<usize>) {
        if self.to_text(&value).trim().is_empty() {
            return;
        }

        self.code.write(brace_offset, "{");
        self.code.keep(value.clone());
        self.code.write(value.end, "}");
        self.component_script.expressions.push(value);
    }

    /// Reads a value, a block's mark or a tag between braces, and returns the offset behind it.
    fn read_tag_in_braces(&mut self, brace_offset: usize) -> usize {
        let source = self.source_text.as_bytes();
        let mark_offset = skip_whitespace(source, brace_offset + 1);

        // read the end of a block before its slash looks like the start of a pattern
        let mark = source.get(mark_offset..).unwrap_or_default();
        if mark.starts_with(b"/") && !mark.starts_with(b"//") && !mark.starts_with(b"/*") {
            self.close_block(brace_offset);
            return find_byte(source, mark_offset, b'}').map_or(source.len(), |end_offset| end_offset + 1);
        }

        // read everything else up to its closing brace. a brace that nothing closes is text
        let is_past_limit = self.open_brace_count >= MAXIMUM_OPEN_BRACES;
        let expression_scan = (!is_past_limit).then(|| scan_expression(source, mark_offset));
        let Some(expression_scan) = expression_scan.flatten() else {
            self.open_brace_count += 1;
            return brace_offset + 1;
        };

        // split the word behind the mark from its value
        let content = brace_offset + 1..expression_scan.end;
        let rest = self.to_text(&(mark_offset..content.end));
        let word_length = rest.bytes().skip(1).take_while(u8::is_ascii_lowercase).count();
        let word = rest.get(1..word_length + 1).unwrap_or_default();
        let value = (mark_offset + 1 + word_length).min(content.end)..content.end;

        match rest.as_bytes().first() {
            Some(b'#') => self.open_block(word, brace_offset, value, &expression_scan),
            Some(b':') => self.continue_block(word, brace_offset, value),
            Some(b'@') => self.read_special_tag(word, brace_offset, value),
            _ if rest.starts_with("const ") || rest.starts_with("let ") => {
                self.code.keep(mark_offset..content.end);

                self.code.write(content.end, ";");
                self.component_script.expressions.push(mark_offset..content.end);
            }
            _ => self.keep_block(brace_offset, content.clone()),
        }
        content.end + 1
    }

    /// Opens a block.
    fn open_block(&mut self, word: &str, brace_offset: usize, value: Range<usize>, expression_scan: &ExpressionScan) {
        self.open_count += 1;
        self.open_blocks.push((word == "each").then_some(brace_offset));
        match word {
            // `{#each orders as order, index (order.id)}` is `while( orders ){`
            "each" => {
                let separator = find_last_word(self.source_text, expression_scan, &["as"], &value);
                let list_end = separator.unwrap_or_else(|| find_list_end(self.source_text, expression_scan, &value));
                let pattern_start = separator.map_or(list_end, |offset| offset + 2);
                // Exclude only a top-level key, preserving calls inside default values.
                let pattern_end = expression_scan
                    .last_outer_parenthesis
                    .filter(|start| *start >= pattern_start)
                    .unwrap_or(value.end);
                self.each_bindings.enter(self.to_text(&(pattern_start..pattern_end)));

                // Keep the original list and the loop's brace at their source offsets.
                self.code.write_before(value.start, "while(");
                self.code.keep(value.start..list_end);

                self.code.write(list_end, ")");
                let is_open = (list_end..=value.end).any(|offset| self.code.write(offset, "{"));
                debug_assert!(is_open, "a loop has a byte for its brace");
                self.component_script.expressions.push(value.start..list_end);
            }
            // `{#snippet row(order)}` is `function row(order){`
            "snippet" => {
                self.code.write_before(value.start + 1, "function ");
                self.code.keep(value.start + 1..value.end);
                self.code.write(value.end, "{");
            }
            // the value of any other block is a block of its own inside
            _ => {
                let value_end = find_last_word(self.source_text, expression_scan, &["then", "catch"], &value)
                    .filter(|_| word == "await")
                    .unwrap_or(value.end);
                self.code.write(brace_offset, "{");

                self.keep_block(value.start - 1, value.start..value_end);
            }
        }
    }

    /// Closes the part of a block before `{:else}`, `{:then value}` or `{:catch error}`, and opens the next part.
    fn continue_block(&mut self, word: &str, brace_offset: usize, value: Range<usize>) {
        // The empty branch belongs to the surrounding scope and is never repeated.
        if word == "else"
            && let Some(Some(offset)) = self.open_blocks.last_mut().map(Option::take)
        {
            self.component_script.repeated_elements.push(offset..brace_offset);
            self.each_bindings.leave();
        }
        // Open the sibling block at its original location.
        self.code.write(brace_offset, "}{");
        let condition = self.to_text(&value).trim_start();
        if word == "else" && condition.starts_with("if") {
            let condition_start = value.end - condition.len() + 2;
            self.keep_block(condition_start - 1, condition_start..value.end);
        }
    }

    /// Closes a block.
    fn close_block(&mut self, brace_offset: usize) {
        self.open_count = self.open_count.saturating_sub(1);
        self.code.write(brace_offset, "}");
        if let Some(Some(loop_offset)) = self.open_blocks.pop() {
            self.component_script.repeated_elements.push(loop_offset..brace_offset);
            self.each_bindings.leave();
        }
    }

    /// Reads `{@html text}`, `{@render row(order)}`, `{@const total = 1}` and `{@debug order}`.
    fn read_special_tag(&mut self, word: &str, brace_offset: usize, value: Range<usize>) {
        match word {
            "const" => {
                self.code.write_before(value.start, "const");
                self.code.keep(value.clone());
                self.code.write(value.end, ";");
                self.component_script.expressions.push(value);
            }

            _ => {
                self.keep_block(brace_offset, value.clone());
                if word == "html" {
                    self.component_script.expressions.pop();

                    // Keep a loop item separate from a trusted binding of the same name.
                    if self.each_bindings.contains(self.to_text(&value).trim()) {
                        self.component_script.loop_html_offsets.push(value.start);
                    }
                    self.component_script.raw_html_values.push(value);
                }
            }
        }
    }

    /// Returns the text of a range.
    fn to_text(&self, range: &Range<usize>) -> &'text str {
        self.source_text.get(range.clone()).unwrap_or_default()
    }
}

/// Finds the last of some words outside every bracket of a value.
fn find_last_word(
    source_text: &str,
    expression_scan: &ExpressionScan,
    wanted_words: &[&str],
    value: &Range<usize>,
) -> Option<usize> {
    let is_wanted = |(word_start, word_end): &&(usize, usize)| {
        let is_separate = |offset: Option<usize>| {
            offset
                .and_then(|offset| source_text.as_bytes().get(offset))
                .is_some_and(|byte| byte.is_ascii_whitespace() || matches!(byte, b')' | b']' | b'}' | b'{' | b'['))
        };

        *word_start > value.start
            && source_text
                .get(*word_start..*word_end)
                .is_some_and(|word| wanted_words.contains(&word))
            && is_separate(word_start.checked_sub(1))
            && is_separate(Some(*word_end))
    };

    expression_scan
        .outer_words
        .iter()
        .rev()
        .find(is_wanted)
        .map(|(word_start, _)| *word_start)
}

/// Finds the end of the list in `{#each { length: 8 }, index (index)}`, which gives an item no name.
fn find_list_end(source_text: &str, expression_scan: &ExpressionScan, value: &Range<usize>) -> usize {
    let Some((index_start, index_end)) = expression_scan.outer_words.last() else {
        return value.end;
    };

    // the index stands behind a comma, with a key in parentheses or nothing behind it
    let list_text = source_text.get(value.start..*index_start).unwrap_or_default();
    let rest = source_text.get(*index_end..value.end).unwrap_or_default().trim_start();
    match list_text.trim_end().strip_suffix(',') {
        Some(list) if rest.is_empty() || rest.starts_with('(') => value.start + list.len(),
        _ => value.end,
    }
}
