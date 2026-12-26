//! Reads what a value is worth at its place in a page. JSON is safe in a script and not in html, and a text without its
//! tags is safe in html and not in quotes.

use tree_sitter::Node;

use super::{ChildReading, PhpReader};
use crate::untyped_languages::facts::{Expression, FactId, UNKNOWN_EXPRESSION};

/// Lists the functions that take the tags out of a text and keep its quotes.
const TAG_FUNCTIONS: [&str; 4] = ["strip_tags", "wp_kses", "wp_kses_data", "wp_kses_post"];

/// Lists the functions that write JSON, which keeps tags and single quotes.
const JSON_FUNCTIONS: [&str; 2] = ["json_encode", "wp_json_encode"];

/// Names the flag that takes the tags out of JSON.
const TAG_FLAG: &str = "JSON_HEX_TAG";

/// Names the flag that takes the single quotes out of JSON.
const QUOTE_FLAG: &str = "JSON_HEX_APOS";

/// Names the flag that keeps JSON from writing `/` with a backslash.
const SLASH_FLAG: &str = "JSON_UNESCAPED_SLASHES";

/// Names the type of a response that holds JSON.
const JSON_TYPE: &str = "application/json";

/// Lists how the name of a call ends that sends the type of a response, such as `withHeader` and `set_content_type`.
const TYPE_CALL_ENDS: [&str; 3] = ["header", "headers->set", "type"];

/// Names the call that sends the type of a request from a script in the page.
const SCRIPT_TYPE_CALL: &str = "setrequestheader";

/// Names the function that makes a value safe for html.
const HTML_ESCAPE: &str = "htmlspecialchars";

/// Names a function that returns its text with the tags and the quotes.
const TEXT_FUNCTION: &str = "trim";

/// Names the element whose text is code.
const SCRIPT_ELEMENT: &str = "script";

/// Lists the marks that start a quoted value of a page. A PHP text in double quotes writes a backslash before its own.
const PAGE_QUOTES: [&str; 4] = ["\\\"", "\\'", "\"", "'"];

/// Starts the code in a page.
const CODE_START: &str = "<?";

/// Limits the text before a place that says where it stands, and the text that can name the flags of JSON.
const MAXIMUM_READ_BYTES: usize = 256;

/// Holds what the text of a file says about the pages that it prints.
pub(super) struct PageTags {
    /// Says whether the file sends the type of a JSON response.
    has_json_type: bool,
    /// Lists where each tag of a script starts and whether it opens the script.
    script_tags: Vec<(usize, bool)>,
}

impl PageTags {
    /// Reads the tags of a file.
    fn read(source_text: &str) -> Self {
        let mut type_matches = source_text.match_indices(JSON_TYPE);
        let has_json_type =
            type_matches.any(|(type_offset, _)| sends_content_type(to_text_before_offset(source_text, type_offset)));

        // keep each tag of a script, because a script starts and ends at a tag of its name
        let mut script_tags = Vec::new();
        for (tag_start, _) in source_text.match_indices('<') {
            let tag_text = &source_text[tag_start + 1..];
            let end_tag_text = tag_text.strip_prefix('/');
            let name_text = end_tag_text.unwrap_or(tag_text);

            // read the name of the tag up to the first character that no name has
            let name_end =
                name_text.find(|text_character: char| !text_character.is_ascii_alphanumeric() && text_character != '-');
            if name_text[..name_end.unwrap_or(name_text.len())].eq_ignore_ascii_case(SCRIPT_ELEMENT) {
                script_tags.push((tag_start, end_tag_text.is_none()));
            }
        }

        // keep both for every value of the file
        Self {
            has_json_type,
            script_tags,
        }
    }

    /// Says whether a place stands between the two tags of a script. A tag with no second one is a word in a text of
    /// the code.
    fn is_in_script(&self, text_offset: usize) -> bool {
        let next_tag_index = self
            .script_tags
            .partition_point(|(tag_start, _)| *tag_start < text_offset);

        // compare the tag before the place with the one after it
        let last_tag = next_tag_index
            .checked_sub(1)
            .map(|tag_index| self.script_tags[tag_index]);
        let next_tag = self.script_tags.get(next_tag_index);
        last_tag.is_some_and(|(_, is_opening_tag)| is_opening_tag)
            && next_tag.is_some_and(|(_, is_opening_tag)| !is_opening_tag)
    }
}

impl<'tree> PhpReader<'_, 'tree> {
    /// Returns a value as it counts at the place of a node in a page.
    pub(super) fn read_page_value(&mut self, printed_value: FactId, printed_node: Node<'tree>) -> FactId {
        // only a call can count for more or less than what it returns
        let choice_values = self.fact_builder.file_facts.list_choices(&printed_value);
        let is_call = |choice_value: &FactId| {
            matches!(
                self.fact_builder.file_facts.expression(*choice_value),
                Expression::FunctionCall { .. }
            )
        };
        if !choice_values.iter().any(is_call) {
            return printed_value;
        }

        // read each choice at the place of the node
        let known_choices = choice_values.to_vec();
        let page_choices: Vec<FactId> = known_choices
            .iter()
            .map(|choice_value| self.read_page_choice(*choice_value, printed_node))
            .collect();

        // keep the value itself if the place changes nothing
        if page_choices == known_choices {
            return printed_value;
        }
        self.fact_builder.add_choice(&page_choices)
    }

    /// Returns a value that is no choice as it counts at the place of a node in a page.
    fn read_page_choice(&mut self, printed_value: FactId, printed_node: Node<'tree>) -> FactId {
        let file_facts = &self.fact_builder.file_facts;
        let Expression::FunctionCall {
            function_name,
            argument_list,
            ..
        } = file_facts.expression(printed_value)
        else {
            return printed_value;
        };
        let function_name = self.fact_builder.name_text(function_name).to_ascii_lowercase();

        // count a text without its tags as the text itself in quotes, because its own quote ends the value around it
        let is_in_quotes = self.find_page_quote(printed_node.start_byte()).is_some();
        if TAG_FUNCTIONS.contains(&function_name.as_str()) && is_in_quotes {
            let first_argument = file_facts.list_values(argument_list).first();
            return first_argument.copied().unwrap_or(UNKNOWN_EXPRESSION);
        }

        // count JSON as safe in a script, but not in quotes. it writes `/` with a backslash, so no text in it can end
        // the script
        let is_json_function = JSON_FUNCTIONS.contains(&function_name.as_str());
        if is_json_function && !is_in_quotes && self.page_tags().is_in_script(printed_node.start_byte()) {
            return self.wrap_in_function_call(HTML_ESCAPE, printed_value);
        }
        printed_value
    }

    /// Returns what a call that writes JSON is worth if its flags or the file's headers say so, or nothing for any
    /// other call.
    pub(super) fn find_json_value(
        &mut self,
        function_name: &str,
        arguments_child: Option<&ChildReading<'tree>>,
        call_value: FactId,
    ) -> Option<FactId> {
        if !JSON_FUNCTIONS.contains(&function_name) {
            return None;
        }

        // read the flags in the source text, because the facts keep no names of joined flags
        let arguments_node = arguments_child?.node;
        let flags_text = arguments_node
            .named_child(1)
            .map_or("", |flags_node| self.node_text(flags_node));
        let has_flag = |flag_name| flags_text.len() <= MAXIMUM_READ_BYTES && flags_text.contains(flag_name);

        // look for the flag that the place needs. no flag helps in double quotes, because JSON has its own around a
        // text
        let arguments_start = arguments_node.start_byte();
        let has_safe_flag = match self.find_page_quote(arguments_start) {
            Some(page_quote) => page_quote.ends_with('\'') && has_flag(QUOTE_FLAG),
            None => has_flag(TAG_FLAG),
        };

        // leave out JSON that can end the script around it, no matter which quotes it stands in
        let has_plain_tags = has_flag(SLASH_FLAG) && !has_flag(TAG_FLAG);
        let can_end_script = has_plain_tags && self.page_tags().is_in_script(arguments_start);
        if has_safe_flag && !can_end_script || self.page_tags().has_json_type {
            return Some(self.wrap_in_function_call(HTML_ESCAPE, call_value));
        }

        // count JSON with a plain `</script>` in it as any other text, because it can end the script around it
        has_flag(SLASH_FLAG).then(|| self.wrap_in_function_call(TEXT_FUNCTION, call_value))
    }

    /// Returns a value as if the code gave it to a function of PHP.
    fn wrap_in_function_call(&mut self, function_name: &'static str, argument_value: FactId) -> FactId {
        let argument_list = self.fact_builder.file_facts.add_list(&[argument_value]);
        let function_call = self.create_function_call(function_name, argument_list);
        self.fact_builder.add_expression(function_call)
    }

    /// Returns what the file's text says about its pages. The reader reads it once, and only for a file that needs it.
    fn page_tags(&self) -> &PageTags {
        self.page_tags.get_or_init(|| PageTags::read(self.source_text))
    }

    /// Finds the quote around the value of the page that a place stands in, as after `<a title="` or in a script after
    /// `JSON.parse('`.
    fn find_page_quote(&self, value_start: usize) -> Option<&'static str> {
        // look for a quote right before the code of a script
        let text_before = to_text_before_offset(self.source_text, value_start);
        let page_text = text_before.rsplit_once(CODE_START).map(|(page_text, _)| page_text);
        let script_quote = PAGE_QUOTES
            .into_iter()
            .find(|page_quote| page_text.is_some_and(|page_text| page_text.ends_with(page_quote)));
        if script_quote.is_some() && self.page_tags().is_in_script(value_start) {
            return script_quote;
        }

        // go back to the last quote after an equals sign
        let (text_with_name, page_quote, value_text) =
            text_before.rmatch_indices('=').find_map(|(equals_offset, _)| {
                let value_text = &text_before[equals_offset + 1..];
                let page_quote = PAGE_QUOTES
                    .into_iter()
                    .find(|page_quote| value_text.starts_with(page_quote))?;
                Some((
                    &text_before[..equals_offset],
                    page_quote,
                    &value_text[page_quote.len()..],
                ))
            })?;

        // leave out `$title="` and `$this->title="`, which start a text of the code
        let is_name_character =
            |text_character: char| text_character.is_alphanumeric() || "-_:.@".contains(text_character);
        let text_before_name = text_with_name.trim_end_matches(is_name_character);
        if text_before_name.len() == text_with_name.len() || text_before_name.ends_with(['$', '>']) {
            return None;
        }

        // look for the end of the attribute: the same quote or the end of the tag. PHP writes `->`, `=>` and `?>` for
        // its own code
        let mut tag_ends = value_text.match_indices('>');
        let has_attribute_ended = value_text.contains(page_quote)
            || tag_ends.any(|(end_offset, _)| !value_text[..end_offset].ends_with(['-', '=', '?']));
        (!has_attribute_ended).then_some(page_quote)
    }
}

/// Returns the text right before a place, up to the limit.
fn to_text_before_offset(source_text: &str, text_offset: usize) -> &str {
    let read_start = source_text.floor_char_boundary(text_offset.saturating_sub(MAXIMUM_READ_BYTES));
    source_text.get(read_start..text_offset).unwrap_or_default()
}

/// Says whether the code before a type is a call that sends the type with a response, such as `header('Content-Type: `.
fn sends_content_type(text_before: &str) -> bool {
    // read the open call around the type. a type in a list is a header of a request that the code itself sends
    let Some((call_text, argument_text)) = text_before.rsplit_once('(') else {
        return false;
    };
    if argument_text.contains([')', '[']) {
        return false;
    }

    // compare the end of the call's name
    let call_text = call_text.trim_end().to_ascii_lowercase();
    TYPE_CALL_ENDS.iter().any(|name_end| call_text.ends_with(name_end)) && !call_text.ends_with(SCRIPT_TYPE_CALL)
}

#[cfg(test)]
mod tests {
    use crate::php_syntax::php_reader::tests::read_facts;

    /// Returns the first printed value of a page that holds request data.
    fn read_printed_value(page_text: &str) -> String {
        let mut page_operations = read_facts(page_text).list_operations().into_iter();
        page_operations
            .find(|page_operation| page_operation.contains("|echo("))
            .unwrap_or_default()
    }

    #[test]
    fn keeps_the_quotes_of_a_text_without_tags_in_quotes() {
        // expect what the visitor sent, because each place is in an attribute or in a text of a script
        for page_text in [
            r#"<?php echo '<input value="' . strip_tags($_GET['a']) . '">';"#,
            r#"<?php echo "<input value='" . strip_tags($_GET['a']) . "'>";"#,
            r#"<?php echo "<input value=\"" . strip_tags($_GET['a']) . "\">";"#,
            r#"<input class="wide" value="<?= strip_tags($_GET['a']) ?>">"#,
            r#"<input data-order="<?= $order->id ?>-<?php echo wp_kses($_GET['a'], []) ?>">"#,
            "<?php $name = isset($_GET['a']) ? wp_kses_post($_GET['a']) : ''; echo \"<a title='$name'>\";",
            "<script>var name = '<?= strip_tags($_GET['a']) ?>';</script>",
        ] {
            assert!(!read_printed_value(page_text).contains("|strip_tags"), "{page_text}");
            assert!(!read_printed_value(page_text).contains("|wp_kses"), "{page_text}");
        }

        // expect the text without its tags between two tags and in a text of the code
        for page_text in [
            r#"<?php echo '<p class="wide">' . strip_tags($_GET['a']) . '</p>';"#,
            r#"<p title="<?= $title ?>"><?= strip_tags($_GET['a']) ?></p>"#,
            r#"<p>No results for "<?= strip_tags($_GET['a']) ?>"</p>"#,
            "<?php $name = strip_tags($_GET['a']); $title=\"$name\"; echo $title;",
            "<?php $name = strip_tags($_GET['a']); $page->title=\"$name!\"; echo \"$name!\";",
        ] {
            assert!(read_printed_value(page_text).contains("|strip_tags"), "{page_text}");
        }
    }

    #[test]
    fn escapes_json_where_no_browser_reads_it_as_html() {
        let is_escaped_value = |page_text: &str| read_printed_value(page_text).contains("|htmlspecialchars(|");

        // expect safe JSON in a script and with the flag that its place needs
        for page_text in [
            "<script>var note = <?= json_encode($_GET['a']) ?>;</script>",
            "<?php $note = wp_json_encode($_GET['a']); ?></p><SCRIPT type=\"module\">run(<?= $note ?>)</SCRIPT>",
            "<script>var note = <?= json_encode($_GET['a'], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG) ?>;</script>",
            "<script>var note = JSON.parse('<?= json_encode($_GET['a'], JSON_HEX_APOS) ?>');</script>",
            "</p><?= json_encode($_GET['a'], JSON_PRETTY_PRINT | JSON_HEX_TAG) ?>",
            "<div data-note='<?= json_encode($_GET['a'], JSON_HEX_APOS) ?>'></div>",
        ] {
            assert!(is_escaped_value(page_text), "{page_text}");
        }

        // expect no safe JSON between two tags, in quotes or with a flag for another place
        for page_text in [
            "<?php echo json_encode($_GET['a']);",
            "<?php echo '<p>' . wp_json_encode($_GET['a']) . '</p>';",
            "<script>run()</script><p><?= json_encode($_GET['a']) ?></p>",
            "<script-note><?= json_encode($_GET['a']) ?></script-note>",
            "<?php $tag = '<script>'; ?><p><?= json_encode($_GET['a']) ?></p><script>run()</script>",
            "<script data-note='<?= json_encode($_GET['a']) ?>'>run()</script>",
            "<script>var note = JSON.parse('<?php echo json_encode($_GET['a']); ?>');</script>",
            "<script>run('<?= json_encode($_GET['a'], JSON_HEX_APOS | JSON_UNESCAPED_SLASHES) ?>');</script>",
            "<script>var note = <?= json_encode($_GET['a'], JSON_UNESCAPED_SLASHES) ?>;</script>",
            "<p><?= json_encode($_GET['a'], JSON_HEX_APOS) ?></p>",
            "<div data-note='<?= json_encode($_GET['a'], JSON_HEX_TAG) ?>'></div>",
            "<div data-note=\"<?= json_encode($_GET['a'], JSON_HEX_APOS | JSON_HEX_QUOT) ?>\"></div>",
        ] {
            assert!(!is_escaped_value(page_text), "{page_text}");
        }
    }

    #[test]
    fn takes_the_type_of_a_response_from_the_call_that_sends_it() {
        let is_escaped_value = |code_text: &str| {
            let page_text = format!("<p></p><?php {code_text} echo json_encode($_GET['a']);");
            read_printed_value(&page_text).contains("|htmlspecialchars(|")
        };

        // expect a response of its own type
        for code_text in [
            "header('Content-Type: application/json');",
            "$response = $response->withHeader('Content-Type', 'application/json');",
            "$response->headers->set('Content-Type', 'application/json');",
            "$this->output->set_content_type( 'application/json' );",
        ] {
            assert!(is_escaped_value(code_text), "{code_text}");
        }

        // expect a page for the type of a request
        for code_text in [
            "Http::withHeaders(['Content-Type' => 'application/json'])->get($url);",
            "curl_setopt($request, CURLOPT_HTTPHEADER, array('Content-Type: application/json'));",
            "$is_json = strpos($_SERVER['CONTENT_TYPE'], 'application/json') === 0;",
            "$is_json = $request->header('Content-Type') === 'application/json';",
            "?><script>request.setRequestHeader('Content-Type', 'application/json')</script><?php",
        ] {
            assert!(!is_escaped_value(code_text), "{code_text}");
        }
    }
}
