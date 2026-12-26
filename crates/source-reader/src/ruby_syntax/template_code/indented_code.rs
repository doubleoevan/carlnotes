//! Writes the Ruby code of a template whose indentation opens and closes its blocks. Haml and Slim share it.

use super::TemplateCode;
use crate::ruby_syntax::ruby_text::is_name_letter;
use crate::untyped_languages::template_text::find_closing_bracket;

/// Limits the bytes between two brackets, such as the attributes of a tag. The limit keeps the time short for a
/// template with many brackets that never close.
const MAXIMUM_BRACKET_BYTES: usize = 4096;

/// Lists the words that open a block at the start of a statement.
const OPENING_WORDS: [&str; 7] = ["if", "unless", "case", "while", "until", "for", "begin"];

/// Lists the words that go on with the block before them.
const CONTINUING_WORDS: [&str; 6] = ["else", "elsif", "when", "in", "rescue", "ensure"];

/// Says what a template does with the value of a statement.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum StatementOutput {
    /// Marks a statement that prints nothing.
    Silent,
    /// Marks a value that the template prints as a text.
    Escaped,
    /// Marks a value that the template prints as it is.
    Raw,
}

impl StatementOutput {
    /// Returns the output of a printed value.
    pub(super) fn for_printed_value(is_raw_value: bool) -> Self {
        if is_raw_value {
            Self::Raw
        } else {
            Self::Escaped
        }
    }
}

/// Says what the lines below a line hold if they stand deeper than it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum DeeperLines {
    /// Marks the lines of a comment.
    Comment,
    /// Marks lines of text, which can hold values.
    Text,
    /// Marks lines of text whose values the page shows as they are.
    RawText,
    /// Marks lines of Ruby.
    Code,
}

/// Says which statements open a block without a word such as `if` at their start.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum BlockRule {
    /// Marks Haml. Each statement with deeper lines below it opens a block, and no other one does.
    DeeperLines,
    /// Marks Slim. Each `do` opens a block, and Slim adds the `do` that a statement with deeper lines leaves out.
    BlockWord,
}

/// Says what the first word of a statement does with a block.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BlockEffect {
    /// Marks a word that opens a block, such as `if`.
    Opening,
    /// Marks a word that goes on with the block before it, such as `else`.
    Continuing,
    /// Marks any other word. The engine's rule says whether the statement opens a block.
    Other,
}

/// Holds a statement that goes on at the next line.
#[derive(Clone, Copy, Debug)]
struct UnfinishedStatement {
    /// Holds the indentation of the statement's first line.
    indentation: usize,
    /// Says what the first word of the statement does with a block.
    block_effect: BlockEffect,
}

/// Reads a template line by line and writes its code.
pub(super) struct IndentedReader<'text> {
    /// Holds the template's text.
    source_text: &'text str,
    /// Says which statements open a block.
    block_rule: BlockRule,
    /// Holds the reader's position.
    text_offset: usize,
    /// Holds the place where the text of the current line ends.
    line_end: usize,
    /// Holds the indentation of the current line.
    indentation: usize,
    /// Holds the indentation of each open block, with the innermost one last.
    open_blocks: Vec<usize>,
    /// Holds the statement that goes on at the next line.
    unfinished_statement: Option<UnfinishedStatement>,
    /// Holds the indentation of a line and what the deeper lines below it hold.
    deeper_lines: Option<(usize, DeeperLines)>,
    /// Holds the code so far.
    template_code: TemplateCode,
}

/// Reads each line of a template. `read_line` reads the lines that are no part of a statement or a text before them.
pub(super) fn read_indented_code<'text>(
    source_text: &'text str,
    block_rule: BlockRule,
    read_line: impl Fn(&mut IndentedReader<'text>),
) -> TemplateCode {
    let mut indented_reader = IndentedReader {
        source_text,
        block_rule,
        text_offset: 0,
        line_end: 0,
        indentation: 0,
        open_blocks: Vec::new(),
        unfinished_statement: None,
        deeper_lines: None,
        template_code: TemplateCode::default(),
    };

    // read each line and keep its line end
    while indented_reader.text_offset < source_text.len() {
        indented_reader.line_end = indented_reader.find_line_end();
        let line_text = indented_reader.line_text();
        let code_text = line_text.trim_start();
        if !code_text.is_empty() && !indented_reader.read_continued_line(line_text) {
            indented_reader.indentation = line_text.len() - code_text.len();
            indented_reader.skip_to_text(code_text);

            // close the blocks before the line, then read it
            indented_reader.close_blocks(
                code_text
                    .strip_prefix('-')
                    .map_or(BlockEffect::Other, read_block_effect),
            );
            read_line(&mut indented_reader);
        }
        indented_reader.go_to_next_line();
    }

    // close the blocks that go on to the end of the file
    indented_reader.indentation = 0;
    indented_reader.close_blocks(BlockEffect::Other);
    indented_reader.template_code
}

impl<'text> IndentedReader<'text> {
    /// Returns the text between the reader's position and the end of the line.
    pub(super) fn line_text(&self) -> &'text str {
        self.source_text
            .get(self.text_offset..self.line_end)
            .unwrap_or_default()
    }

    /// Goes on at the start of a text that ends with the line.
    pub(super) fn skip_to_text(&mut self, remaining_text: &str) {
        self.text_offset = self.line_end - remaining_text.len();
    }

    /// Finds the place where the text of the line at the reader's position ends.
    fn find_line_end(&self) -> usize {
        let text_after = &self.source_text[self.text_offset..];
        let line_length = text_after.find('\n').unwrap_or(text_after.len());
        self.text_offset + text_after[..line_length].trim_end().len()
    }

    /// Goes to the next line.
    fn go_to_next_line(&mut self) {
        self.text_offset = self.source_text[self.line_end..]
            .find('\n')
            .map_or(self.source_text.len(), |space_length| self.line_end + space_length + 1);
        self.template_code.code_text.push('\n');
    }

    /// Reads a line that belongs to the statement or the text before it. Says whether it belongs to one.
    fn read_continued_line(&mut self, line_text: &str) -> bool {
        if let Some(unfinished_statement) = self.unfinished_statement.take() {
            self.add_statement_line(line_text, unfinished_statement);
            return true;
        }

        // see whether the line stands deeper than the start of a comment, a text or a piece of code
        let line_indentation = line_text.len() - line_text.trim_start().len();
        let Some((_, line_kind)) = self
            .deeper_lines
            .filter(|(block_indentation, _)| line_indentation > *block_indentation)
        else {
            self.deeper_lines = None;
            return false;
        };

        // read the line as the start says
        match line_kind {
            DeeperLines::Comment => {}
            DeeperLines::Text => self.add_values_in_text(line_text, false),
            DeeperLines::RawText => self.add_values_in_text(line_text, true),
            DeeperLines::Code => self.template_code.code_text.push_str(line_text),
        }
        true
    }

    /// Remembers what the deeper lines below the current line hold.
    pub(super) fn open_deeper_lines(&mut self, line_kind: DeeperLines) {
        self.deeper_lines = Some((self.indentation, line_kind));
    }

    /// Remembers that an engine such as `:javascript` or `ruby:` reads the deeper lines. Haml shows the values in such
    /// a text as they are, and Slim escapes them.
    pub(super) fn open_engine_lines(&mut self, engine_name: &str, text_lines: DeeperLines) {
        let line_kind = match engine_name {
            "ruby" => DeeperLines::Code,
            "escaped" => DeeperLines::Text,
            _ => text_lines,
        };
        self.open_deeper_lines(line_kind);
    }

    /// Closes each open block that the current line does not belong to. A line such as `- else` belongs to the block
    /// that starts at its own indentation.
    fn close_blocks(&mut self, block_effect: BlockEffect) {
        let first_inner_indentation = self.indentation + usize::from(block_effect == BlockEffect::Continuing);
        let is_inner_block = |block_indentation: &mut usize| *block_indentation >= first_inner_indentation;
        while self.open_blocks.pop_if(is_inner_block).is_some() {
            self.template_code.code_text.push_str("end; ");
        }
    }

    /// Adds a statement, which can go on at the next lines.
    pub(super) fn add_statement(&mut self, statement_text: &str, statement_output: StatementOutput) {
        if statement_output != StatementOutput::Silent {
            self.template_code
                .mark_printed_value(statement_output == StatementOutput::Raw);
        }
        let unfinished_statement = UnfinishedStatement {
            indentation: self.indentation,
            block_effect: read_block_effect(statement_text),
        };
        self.add_statement_line(statement_text, unfinished_statement);
    }

    /// Adds a line of a statement. The statement ends at a line with no comma and no backslash at its end.
    fn add_statement_line(&mut self, line_text: &str, unfinished_statement: UnfinishedStatement) {
        self.template_code.code_text.push_str(line_text);
        if line_text.ends_with([',', '\\']) {
            self.unfinished_statement = Some(unfinished_statement);
            return;
        }

        // see whether the statement opens a block, and whether Slim has to add its `do`
        let has_block_word = self.block_rule == BlockRule::BlockWord && ends_with_block_start(line_text);
        let has_deeper_block = !has_block_word
            && unfinished_statement.block_effect == BlockEffect::Other
            && self.is_next_line_deeper(unfinished_statement.indentation);
        if has_deeper_block && self.block_rule == BlockRule::BlockWord {
            self.template_code.code_text.push_str(" do");
        }

        // open the block and end the statement
        if has_block_word || has_deeper_block || unfinished_statement.block_effect == BlockEffect::Opening {
            self.open_blocks.push(unfinished_statement.indentation);
        }
        self.template_code.code_text.push_str("; ");
    }

    /// Says whether the next line with text stands deeper than an indentation.
    fn is_next_line_deeper(&self, line_indentation: usize) -> bool {
        let text_after = &self.source_text[self.line_end..];
        let next_text = text_after.trim_start();
        let space_text = &text_after[..text_after.len() - next_text.len()];

        // count the spaces after the last line end
        let next_indentation = space_text
            .rfind('\n')
            .map(|line_start| space_text.len() - line_start - 1);
        !next_text.is_empty() && next_indentation.is_some_and(|next_indentation| next_indentation > line_indentation)
    }

    /// Adds a value on its own, such as one inside a text or an attribute.
    pub(super) fn add_template_value(&mut self, value_text: &str, is_raw_value: bool) {
        self.template_code.mark_printed_value(is_raw_value);
        self.template_code.code_text.push_str(value_text);
        self.template_code.code_text.push_str("; ");
    }

    /// Adds the pairs of a tag's attributes as a list, which can hold them without braces.
    pub(super) fn add_attribute_pairs(&mut self, attribute_pairs: &str) {
        self.template_code.code_text.push('[');
        self.template_code.code_text.push_str(attribute_pairs);
        self.template_code.code_text.push_str("]; ");
    }

    /// Adds each value inside a text, such as `#{rental.name}`. Slim shows the one in `#{{rental.note}}` as it is.
    pub(super) fn add_values_in_text(&mut self, template_text: &str, is_raw_value: bool) {
        let mut remaining_text = template_text;
        while let Some(value_offset) = remaining_text.find("#{") {
            let value_text = &remaining_text[value_offset + 2..];
            let Some(value_length) = find_closing_bracket(value_text, '{') else {
                return;
            };

            // take the value out of a second pair of braces and go on after it
            let written_value = &value_text[..value_length];
            let inner_value = written_value
                .strip_prefix('{')
                .and_then(|inner_value| inner_value.strip_suffix('}'));
            self.add_template_value(
                inner_value.unwrap_or(written_value),
                is_raw_value || inner_value.is_some(),
            );
            remaining_text = &value_text[value_length + 1..];
        }
    }

    /// Reads each line of a text that can go over several lines, and keeps its line ends.
    pub(super) fn read_text_lines(&mut self, template_text: &'text str, read_text: impl Fn(&mut Self, &'text str)) {
        for (line_index, line_text) in template_text.split('\n').enumerate() {
            if line_index > 0 {
                self.template_code.code_text.push('\n');
            }
            read_text(self, line_text);
        }
    }

    /// Takes the text between the bracket at the reader's position and the one that closes it, which can stand on a
    /// later line.
    pub(super) fn take_bracketed_text(&mut self) -> Option<&'text str> {
        let opening_bracket = self.line_text().chars().next()?;
        let bracket_text = &self.source_text[self.text_offset + 1..];
        let bracket_text = &bracket_text[..bracket_text.floor_char_boundary(MAXIMUM_BRACKET_BYTES)];
        let text_length = find_closing_bracket(bracket_text, opening_bracket)?;

        // go on after the closing bracket
        self.text_offset += text_length + 2;
        self.line_end = self.find_line_end();
        Some(&bracket_text[..text_length])
    }
}

/// Says what the first word of a statement does with a block.
fn read_block_effect(statement_text: &str) -> BlockEffect {
    let statement_text = statement_text.trim_start();
    let word_length = statement_text
        .find(|statement_character| !is_name_letter(statement_character))
        .unwrap_or(statement_text.len());

    // look the word up in both lists
    match &statement_text[..word_length] {
        first_word if OPENING_WORDS.contains(&first_word) => BlockEffect::Opening,
        first_word if CONTINUING_WORDS.contains(&first_word) => BlockEffect::Continuing,
        _ => BlockEffect::Other,
    }
}

/// Says whether a statement ends with `do` or with `do` and the names of the block's values.
pub(super) fn ends_with_block_start(statement_text: &str) -> bool {
    // leave out the names between the two `|`
    let name_start = statement_text
        .strip_suffix('|')
        .and_then(|text_before| text_before.rfind('|'));
    let text_before = &statement_text[..name_start.unwrap_or(statement_text.len())];

    // expect `do` as a word of its own
    text_before
        .trim_end()
        .strip_suffix("do")
        .is_some_and(|text_before| !text_before.ends_with(is_name_letter))
}
