//! Splits a Gradle script into statements and blocks. One reader serves `build.gradle`, `build.gradle.kts` and both
//! settings files, so both DSLs give the same rows. The `statement_parts` module reads the parts of one statement.
//!
//! The reader is one state machine, so the file keeps the reader whole beside its tests.

pub mod statement_parts;

use std::iter::Peekable;

use crate::package_manifests::gradle_tokens::{GradleToken, GradleTokens, TokenKind};

/// Limits the tokens of one statement. A longer statement is skipped. No declaration that the readers read is near
/// this long.
const MAXIMUM_STATEMENT_TOKENS: usize = 4096;

/// Limits how deep brackets and blocks nest. The reader stops at a deeper bracket and keeps the statements before
/// it. A real script stays far below the limit.
const MAXIMUM_NESTING_DEPTH: usize = 256;

/// Lists the punctuation that keeps a statement open at the end of a line. A `*`, a `?` and a `/` are left out
/// because they end a wildcard import, a nullable Kotlin type and a Groovy text between slashes.
const OPEN_ENDED_SYMBOLS: [&str; 9] = [",", "+", "=", ":", ".", "-", "&", "|", "<"];

/// Holds one step through a Gradle script.
#[derive(Debug, Eq, PartialEq)]
pub enum ScriptEvent<'statement, 'text> {
    /// Holds the tokens of a statement.
    Statement(&'statement [GradleToken<'text>]),
    /// Holds the tokens before a block's opening brace. They are empty for a block with nothing before it.
    BlockStart(&'statement [GradleToken<'text>]),
    /// Marks a block's closing brace.
    BlockEnd,
}

/// Names what ended the statement that the reader collected.
enum StatementEnd {
    /// Ends at a line break, a semicolon or the end of the script.
    Statement,
    /// Ends at the brace that opens a block.
    BlockStart,
    /// Ends at the brace that closes a block, with no statement before it.
    BlockEnd,
}

/// Names an open bracket.
#[derive(Clone, Copy, Eq, PartialEq)]
enum OpenBracket {
    /// Opens with a round or a square bracket.
    Arguments,
    /// Opens with a brace inside round or square brackets, such as a lambda that is an argument.
    InnerBrace,
    /// Opens a block of statements.
    Block,
}

/// Reads the statements and blocks of a Gradle script in order.
pub struct GradleStatements<'text> {
    /// Holds the script's tokens.
    script_tokens: Peekable<GradleTokens<'text>>,
    /// Lists the open brackets from the outermost to the innermost.
    open_brackets: Vec<OpenBracket>,
    /// Holds the tokens of the statement that is being read.
    statement_tokens: Vec<GradleToken<'text>>,
    /// Says whether the statement is past the token limit.
    is_statement_too_long: bool,
    /// Says whether the brace that ended the last statement also closes a block.
    has_block_end: bool,
    /// Says whether the reader stopped at the nesting limit.
    is_stopped: bool,
}

impl<'text> GradleStatements<'text> {
    /// Starts at the first statement of a script. A path that ends in `.kts` names a Kotlin script.
    pub fn new(script_path: &str, script_text: &'text str) -> Self {
        Self {
            script_tokens: GradleTokens::new(script_path, script_text).peekable(),
            open_brackets: Vec::new(),
            statement_tokens: Vec::new(),
            is_statement_too_long: false,
            has_block_end: false,
            is_stopped: false,
        }
    }

    /// Returns the next statement, block start or block end. Returns nothing at the end of the script and past the
    /// nesting limit.
    pub fn next_event(&mut self) -> Option<ScriptEvent<'_, 'text>> {
        let statement_end = self.read_statement()?;
        Some(match statement_end {
            StatementEnd::Statement => ScriptEvent::Statement(&self.statement_tokens),
            StatementEnd::BlockStart => ScriptEvent::BlockStart(&self.statement_tokens),
            StatementEnd::BlockEnd => ScriptEvent::BlockEnd,
        })
    }

    /// Collects the tokens of the next statement and says what ended it.
    fn read_statement(&mut self) -> Option<StatementEnd> {
        // close the block whose brace ended the last statement
        if self.has_block_end {
            self.has_block_end = false;
            return Some(StatementEnd::BlockEnd);
        }
        self.start_statement();
        while !self.is_stopped {
            // end the last statement at the end of the script
            let Some(script_token) = self.script_tokens.next() else {
                break;
            };
            let statement_end = match (script_token.kind, script_token.text) {
                (TokenKind::Symbol, "(" | "[" | "{") => self.open_bracket(script_token),
                (TokenKind::Symbol, ")" | "]") => self.close_arguments(script_token),
                (TokenKind::Symbol, "}") => self.close_brace(script_token),
                (TokenKind::Symbol, ";") | (TokenKind::LineBreak, _) => self.end_line(script_token),
                (TokenKind::Symbol, ">") if self.ends_arrow(script_token) => {
                    self.start_statement();
                    None
                }
                _ => self.add_token(script_token),
            };
            if statement_end.is_some() {
                return statement_end;
            }
        }
        self.has_statement().then_some(StatementEnd::Statement)
    }

    /// Clears the collected tokens for the next statement.
    fn start_statement(&mut self) {
        self.statement_tokens.clear();
        self.is_statement_too_long = false;
    }

    /// Says whether the collected tokens are a statement that a reader can read.
    fn has_statement(&self) -> bool {
        !self.statement_tokens.is_empty() && !self.is_statement_too_long
    }

    /// Says whether the innermost open bracket is inside round or square brackets.
    fn is_inside_arguments(&self) -> bool {
        matches!(
            self.open_brackets.last(),
            Some(OpenBracket::Arguments | OpenBracket::InnerBrace)
        )
    }

    /// Says whether a `>` ends an arrow outside round and square brackets. The tokens before the arrow are the
    /// parameters of a lambda or the condition of a `when` branch. The statement starts after the arrow.
    fn ends_arrow(&self, script_token: GradleToken<'text>) -> bool {
        let last_token = self.statement_tokens.last();
        let follows_hyphen = last_token
            .is_some_and(|hyphen_token| hyphen_token.is_symbol("-") && hyphen_token.end == script_token.start);
        follows_hyphen && !self.is_inside_arguments()
    }

    /// Adds a token to the statement. Past the token limit the token replaces the last token, so the statement
    /// still ends with its own last token.
    fn add_token(&mut self, script_token: GradleToken<'text>) -> Option<StatementEnd> {
        if self.statement_tokens.len() < MAXIMUM_STATEMENT_TOKENS {
            self.statement_tokens.push(script_token);
            return None;
        }

        // mark the statement as too long and replace its last token
        self.is_statement_too_long = true;
        self.statement_tokens.pop();
        self.statement_tokens.push(script_token);
        None
    }

    /// Opens a bracket. A brace outside round and square brackets opens a block and ends the statement before it.
    fn open_bracket(&mut self, script_token: GradleToken<'text>) -> Option<StatementEnd> {
        // stop at a hostile depth
        if self.open_brackets.len() >= MAXIMUM_NESTING_DEPTH {
            self.is_stopped = true;
            self.start_statement();
            return None;
        }

        // keep a bracket of the statement's own in the statement
        let statement_bracket = match script_token.text {
            "{" if self.is_inside_arguments() => OpenBracket::InnerBrace,
            "{" => OpenBracket::Block,
            _ => OpenBracket::Arguments,
        };
        self.open_brackets.push(statement_bracket);
        if statement_bracket != OpenBracket::Block {
            return self.add_token(script_token);
        }

        // open a block. a statement past the token limit leaves a block with nothing before it
        if self.is_statement_too_long {
            self.start_statement();
        }
        Some(StatementEnd::BlockStart)
    }

    /// Closes a round or a square bracket.
    fn close_arguments(&mut self, script_token: GradleToken<'text>) -> Option<StatementEnd> {
        if self.open_brackets.last() == Some(&OpenBracket::Arguments) {
            self.open_brackets.pop();
        }
        self.add_token(script_token)
    }

    /// Closes a brace. The brace of a block ends the statement before it and then the block.
    fn close_brace(&mut self, script_token: GradleToken<'text>) -> Option<StatementEnd> {
        // close the round and square brackets that a broken statement left open
        while self.open_brackets.last() == Some(&OpenBracket::Arguments) {
            self.open_brackets.pop();
        }
        match self.open_brackets.pop() {
            Some(OpenBracket::InnerBrace) => self.add_token(script_token),
            Some(OpenBracket::Block) if self.has_statement() => {
                self.has_block_end = true;
                Some(StatementEnd::Statement)
            }
            Some(OpenBracket::Block) => Some(StatementEnd::BlockEnd),
            _ => self.end_statement(),
        }
    }

    /// Ends the statement at a semicolon or at a line break, unless the statement goes on.
    fn end_line(&mut self, script_token: GradleToken<'text>) -> Option<StatementEnd> {
        let is_line_break = script_token.kind == TokenKind::LineBreak;
        match (self.is_inside_arguments(), is_line_break) {
            // keep the statement open inside round and square brackets. a semicolon there is one more token
            (true, true) => None,
            (true, false) => self.add_token(script_token),
            (false, true) if self.goes_on_after_line_break() => None,
            (false, _) => self.end_statement(),
        }
    }

    /// Ends the collected statement. Starts the next statement if the tokens are no statement for a reader.
    fn end_statement(&mut self) -> Option<StatementEnd> {
        if self.has_statement() {
            return Some(StatementEnd::Statement);
        }
        self.start_statement();
        None
    }

    /// Says whether the statement goes on after a line break. It does after an operator, before a call on its result
    /// and before its block.
    fn goes_on_after_line_break(&mut self) -> bool {
        let Some(last_token) = self.statement_tokens.last() else {
            return false;
        };
        if last_token.kind == TokenKind::Symbol && OPEN_ENDED_SYMBOLS.contains(&last_token.text) {
            return true;
        }

        // look past the blank lines at the first token of the next line
        let is_line_break = |script_token: &GradleToken<'_>| script_token.kind == TokenKind::LineBreak;
        while self.script_tokens.next_if(is_line_break).is_some() {}
        let next_token = self.script_tokens.peek();
        next_token.is_some_and(|script_token| {
            script_token.is_symbol(".") || script_token.is_symbol("?") || script_token.is_symbol("{")
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists the events of a script as text. A statement is its tokens joined with spaces.
    fn list_events(script_path: &str, script_text: &str) -> Vec<String> {
        let mut gradle_statements = GradleStatements::new(script_path, script_text);
        let mut script_events = Vec::new();
        let to_words = |script_tokens: &[GradleToken<'_>]| {
            let token_texts: Vec<_> = script_tokens.iter().map(|script_token| script_token.text).collect();
            token_texts.join(" ")
        };

        // write each event as one text
        while let Some(script_event) = gradle_statements.next_event() {
            script_events.push(match script_event {
                ScriptEvent::Statement(statement_tokens) => to_words(statement_tokens),
                ScriptEvent::BlockStart(header_tokens) => format!("{} {{", to_words(header_tokens)),
                ScriptEvent::BlockEnd => "}".to_owned(),
            });
        }
        script_events
    }

    #[test]
    fn splits_statements_and_blocks() {
        assert_eq!(
            list_events(
                "build.gradle",
                "plugins { id 'java'; id 'x' version '1' }\ndependencies {\n  implementation 'g:a:1'\n\n  \
                 api('g:b:2') { exclude group: 'x' }\n}\nversion = '1'"
            ),
            [
                "plugins {",
                "id java",
                "id x version 1",
                "}",
                "dependencies {",
                "implementation g:a:1",
                "api ( g:b:2 ) {",
                "exclude group : x",
                "}",
                "}",
                "version = 1",
            ]
        );
    }

    #[test]
    fn keeps_a_statement_open_over_lines() {
        assert_eq!(
            list_events(
                "build.gradle.kts",
                "implementation(\n  group = \"g\",\n  name = \"a\",\n)\nval jackson =\n  \"2\"\n\
                 tasks\n  .named(\"test\")\n\n  \
                 { useJUnitPlatform() }\nlistOf(1).forEach { println(it) }"
            ),
            [
                "implementation ( group = g , name = a , )",
                "val jackson = 2",
                "tasks . named ( test ) {",
                "useJUnitPlatform ( )",
                "}",
                "listOf ( 1 ) . forEach {",
                "println ( it )",
                "}",
            ]
        );
    }

    #[test]
    fn ends_a_statement_after_a_wildcard_import_a_nullable_type_and_a_text_between_slashes() {
        assert_eq!(
            list_events(
                "build.gradle.kts",
                "import org.gradle.api.*\nval token = findProperty(\"token\") as String?\n\nplugins {\n  java\n}"
            ),
            [
                "import org . gradle . api . *",
                "val token = findProperty ( token ) as String ?",
                "plugins {",
                "java",
                "}",
            ]
        );

        // read a Groovy pattern as one text. a slash after a keyword stays punctuation and ends its line too
        assert_eq!(
            list_events("build.gradle", "def pattern = /[(\"]/\nreturn /-rc/\ndependencies {\n}"),
            ["def pattern = [(\"]", "return / - rc /", "dependencies {", "}"]
        );
    }

    #[test]
    fn keeps_a_brace_inside_round_brackets_in_its_statement() {
        assert_eq!(
            list_events("build.gradle.kts", "configure(listOf(a).filter { it.x }) {\n  b()\n}"),
            ["configure ( listOf ( a ) . filter { it . x } ) {", "b ( )", "}"]
        );
    }

    #[test]
    fn starts_a_statement_after_the_arrow_of_a_lambda_or_a_branch() {
        assert_eq!(
            list_events(
                "build.gradle.kts",
                "names.forEach { name -> api(name) }\n\
                 when (flavor) {\n  \"full\" -> api(\"g:a:1\")\n  else -> api(b)\n}\n\
                 configure(names.filter { name -> name.x }) { a - > b }"
            ),
            [
                "names . forEach {",
                "api ( name )",
                "}",
                "when ( flavor ) {",
                "api ( g:a:1 )",
                "api ( b )",
                "}",
                "configure ( names . filter { name - > name . x } ) {",
                "a - > b",
                "}",
            ]
        );
    }

    #[test]
    fn recovers_from_brackets_that_nothing_closes() {
        assert_eq!(
            list_events(
                "build.gradle",
                "dependencies {\n  implementation(platform('g:a:1'\n}\n}\napi 'g:b:2'"
            ),
            ["dependencies {", "implementation ( platform ( g:a:1", "}", "api g:b:2"]
        );
    }

    #[test]
    fn skips_a_statement_past_the_token_limit() {
        let long_statement = format!(
            "first\nlong({})\nheader({}) {{\n  last\n}}",
            "1, ".repeat(3000),
            "1, ".repeat(3000)
        );
        assert_eq!(
            list_events("build.gradle", &long_statement),
            ["first", " {", "last", "}"]
        );
    }

    #[test]
    fn stops_at_the_nesting_limit() {
        let deep_script = format!("first\n{}last", "block {\n".repeat(100_000));
        let script_events = list_events("build.gradle", &deep_script);
        assert_eq!(script_events.len(), 1 + MAXIMUM_NESTING_DEPTH);
        assert_eq!(
            list_events("build.gradle", &"(".repeat(1_000_000)),
            Vec::<String>::new()
        );
    }
}
