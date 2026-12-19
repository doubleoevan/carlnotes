//! Cuts the texts that a line rule reads. The texts are the line, its code without quotes and the lines around it.

use std::borrow::Cow;
use std::cell::OnceCell;

use regex::Regex;
use serde::Deserialize;

use crate::rules::RuleError;
use crate::text_rules::text_patterns::TextPatterns;
use crate::text_rules::text_spans::{SpanKind, TextSpans};

/// Counts the earlier lines that a line rule reads with a line.
const LINES_BEFORE_COUNT: usize = 5;

/// Counts the lines that a call chain can run over.
const CALL_CHAIN_LINE_COUNT: usize = 6;

/// Names one text of a line.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineText {
    /// Picks the whole line.
    WholeLine,
    /// Picks the line without quoted strings and function declarations.
    Code,
    /// Picks the `Code` text without template strings.
    BareCode,
    /// Picks the lines before the line and the line up to its first semicolon.
    LinesBefore,
    /// Picks the part of the `LinesBefore` text after its last semicolon.
    ExpressionBefore,
    /// Picks the line and the lines after it, up to the first semicolon.
    CallChain,
}

/// Holds the patterns that take text out of a line's code.
pub struct CodePatterns {
    /// Finds a function's declaration up to its parenthesis. A declaration is no call.
    function_declaration: Regex,
    /// Finds a template string on one line.
    template_string: Regex,
}

impl CodePatterns {
    /// Picks the function declaration pattern and the template string pattern.
    pub fn load(text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        Ok(Self {
            function_declaration: text_patterns.get("functionDeclaration")?,
            template_string: text_patterns.get("templateString")?,
        })
    }
}

/// Holds the texts of one line. Each text is cut once and only if a rule reads that text.
pub struct LineTexts<'lines> {
    /// Holds the file's lines.
    lines: &'lines [&'lines str],
    /// Holds the line's index.
    line_index: usize,
    /// Holds the patterns that cut the code.
    code_patterns: &'lines CodePatterns,
    /// Holds the code.
    code: OnceCell<Cow<'lines, str>>,
    /// Holds the bare code.
    bare_code: OnceCell<String>,
    /// Holds the lines before the line and the line's first statement.
    lines_before: OnceCell<String>,
    /// Holds the call chain.
    call_chain: OnceCell<String>,
}

impl<'lines> LineTexts<'lines> {
    /// Picks a line of a file.
    pub fn new(source_lines: &'lines [&'lines str], line_index: usize, code_patterns: &'lines CodePatterns) -> Self {
        Self {
            lines: source_lines,
            line_index,
            code_patterns,
            code: OnceCell::new(),
            bare_code: OnceCell::new(),
            lines_before: OnceCell::new(),
            call_chain: OnceCell::new(),
        }
    }

    /// Returns the whole line.
    pub fn whole_line(&self) -> &'lines str {
        self.lines[self.line_index]
    }

    /// Returns one text of the line.
    pub fn get(&self, line_text: LineText) -> &str {
        match line_text {
            LineText::WholeLine => self.whole_line(),
            LineText::Code => self.code(),
            LineText::BareCode => self.bare_code.get_or_init(|| self.to_bare_code()),
            LineText::LinesBefore => self.lines_before(),
            LineText::ExpressionBefore => self.lines_before().rsplit(';').next().unwrap_or_default(),
            LineText::CallChain => self.call_chain.get_or_init(|| {
                let last_line = self.lines.len().min(self.line_index + CALL_CHAIN_LINE_COUNT);
                let following_text = self.lines[self.line_index..last_line].join("\n");
                to_first_statement(&following_text).to_owned()
            }),
        }
    }

    /// Returns the line without quoted strings and function declarations.
    fn code(&self) -> &str {
        self.code.get_or_init(|| {
            let without_declarations = self
                .code_patterns
                .function_declaration
                .replace_all(self.whole_line(), "(");
            // return a line with no quote as it is. most lines have no quote to remove
            if !without_declarations.contains(['"', '\'']) {
                return without_declarations;
            }

            // remove each quoted string with its quotes
            let without_quotes = replace_spans(&without_declarations, |kind| kind == SpanKind::Quoted, |_, _| {});
            Cow::Owned(without_quotes.into_owned())
        })
    }

    /// Takes every string and comment out of the line's code.
    fn to_bare_code(&self) -> String {
        let without_spans = replace_spans(self.code(), |_| true, |_, replaced_text| replaced_text.push(' '));
        self.code_patterns
            .template_string
            .replace_all(&without_spans, " ")
            .into_owned()
    }

    /// Returns the lines before the line and the line's first statement.
    fn lines_before(&self) -> &str {
        self.lines_before.get_or_init(|| {
            let first_line = self.line_index.saturating_sub(LINES_BEFORE_COUNT);
            // add the line up to its first semicolon. the rest of the line can belong to the next statement
            let mut lines_before = self.lines[first_line..self.line_index].to_vec();
            lines_before.push(to_first_statement(self.whole_line()));
            lines_before.join("\n")
        })
    }
}

/// Writes spaces over the comments of a file. Every line keeps its number.
pub fn blank_comments(source_text: &str) -> Cow<'_, str> {
    // write a space over every character but a line break. every line keeps its number
    replace_spans(
        source_text,
        |kind| kind == SpanKind::Comment,
        |comment_text, blanked_text| {
            blanked_text.extend(comment_text.chars().map(|character| {
                if character == '\n' {
                    '\n'
                } else {
                    ' '
                }
            }));
        },
    )
}

/// Replaces some of a text's spans with what a function writes for each.
fn replace_spans<'text>(
    text: &'text str,
    is_replaced: impl Fn(SpanKind) -> bool,
    write_replacement: impl Fn(&str, &mut String),
) -> Cow<'text, str> {
    let mut replaced_text = String::new();
    let mut copied_until = 0;

    // copy what is between the spans
    for span in TextSpans::new(text).filter(|span| is_replaced(span.kind)) {
        replaced_text.push_str(&text[copied_until..span.range.start]);
        write_replacement(&text[span.range.clone()], &mut replaced_text);
        copied_until = span.range.end;
    }

    // return a text without such spans as it is
    if copied_until == 0 {
        return Cow::Borrowed(text);
    }
    replaced_text.push_str(&text[copied_until..]);
    Cow::Owned(replaced_text)
}

/// Returns a text up to its first semicolon.
fn to_first_statement(text: &str) -> &str {
    text.split(';').next().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Loads the patterns.
    fn load_code_patterns() -> CodePatterns {
        CodePatterns::load(&TextPatterns::load().unwrap()).unwrap()
    }

    #[test]
    fn blanks_comments_and_keeps_lines() {
        assert_eq!(
            blank_comments("a /* b\nc */ d // e\n'// f'"),
            "a     \n     d     \n'// f'"
        );
        assert!(matches!(blank_comments("a"), Cow::Borrowed(_)));
    }

    #[test]
    fn cuts_each_text() {
        let code_patterns = load_code_patterns();
        let lines = [
            "const rows = db; open()",
            "for (const row of rows) {",
            "  run(\"a;b\", `c`); done()",
            "  .limit(1)",
        ];
        let line_texts = LineTexts::new(&lines, 2, &code_patterns);
        assert_eq!(line_texts.get(LineText::Code), "  run(, `c`); done()");
        assert_eq!(line_texts.get(LineText::BareCode), "  run(,  ); done()");
        assert_eq!(
            line_texts.get(LineText::LinesBefore),
            "const rows = db; open()\nfor (const row of rows) {\n  run(\"a"
        );
        assert_eq!(
            line_texts.get(LineText::ExpressionBefore),
            " open()\nfor (const row of rows) {\n  run(\"a"
        );
        assert_eq!(line_texts.get(LineText::CallChain), "  run(\"a");
    }

    #[test]
    fn drops_a_declared_function_from_the_code() {
        let code_patterns = load_code_patterns();
        let lines = ["async function generateText(prompt) {"];
        let line_texts = LineTexts::new(&lines, 0, &code_patterns);
        assert_eq!(line_texts.get(LineText::Code), "async (prompt) {");
    }
}
