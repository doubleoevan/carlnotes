//! Checks one condition of a line rule: a pattern over one text of the line, or a function for what a pattern cannot
//! express.

use std::cell::{OnceCell, RefCell};
use std::collections::HashSet;

use regex::Regex;
use serde::Deserialize;

use crate::rules::RuleError;
use crate::text_rules::line_texts::{LineText, LineTexts};
use crate::text_rules::rollout_command::has_rollout_command;
use crate::text_rules::text_patterns::TextPatterns;

/// Holds one condition as its file writes it.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum TextConditionFile {
    /// Matches a pattern against one text of the line.
    Pattern {
        /// Picks the text.
        #[serde(rename = "text")]
        line_text: LineText,
        /// Names the pattern.
        #[serde(rename = "pattern")]
        pattern_name: String,
        /// Names a pattern for the file's path.
        #[serde(rename = "path")]
        path_pattern_name: Option<String>,
        /// Names a pattern for the paths of the files that the condition skips.
        #[serde(rename = "unlessPath")]
        skipped_path_pattern_name: Option<String>,
        /// Names a pattern for the parts of the text that the condition skips.
        #[serde(rename = "unlessText")]
        skipped_text_pattern_name: Option<String>,
    },
    /// Calls a function for what a pattern cannot express.
    Evaluator {
        /// Names the function.
        evaluator: TextEvaluator,
    },
}

/// Names a function that a condition can call.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TextEvaluator {
    /// Finds a call through a local name for a model call.
    ModelCallAlias,
    /// Finds a shell command that replaces a running deployment.
    RolloutCommand,
}

/// Holds one condition with its patterns compiled.
pub enum TextCondition {
    /// Matches a pattern against one text of the line.
    Pattern {
        /// Picks the text.
        line_text: LineText,
        /// Holds the pattern.
        pattern: Regex,
        /// Holds a pattern for the file's path.
        path_pattern: Option<Regex>,
        /// Holds a pattern for the paths of the files that the condition skips.
        skipped_path_pattern: Option<Regex>,
        /// Holds a pattern for the parts of the text that the condition skips.
        skipped_text_pattern: Option<Regex>,
    },
    /// Calls a function.
    Evaluator(TextEvaluator),
}

/// Holds what a condition reads about one line. The rules and the file's text outlive the line.
pub struct LineContext<'file, 'line> {
    /// Holds the file's path.
    pub path: &'line str,
    /// Keeps whether the file's path matched each path pattern so far.
    pub path_matches: &'line RefCell<Vec<(&'file Regex, bool)>>,
    /// Holds the line's texts.
    pub line_texts: &'line LineTexts<'line>,
    /// Holds the file's text with its comments blanked.
    pub source_text: &'file str,
    /// Finds the local names of a file for a model call.
    pub model_call_alias: &'file Regex,
    /// Keeps the file's local names for a model call once a condition reads them.
    pub model_call_aliases: &'line OnceCell<HashSet<&'file str>>,
    /// Finds the name that each call goes through.
    pub named_call: &'line Regex,
}

impl<'file> LineContext<'file, '_> {
    /// Says whether the file's path matches a pattern. The path is matched once for each pattern.
    fn is_path_match(&self, path_pattern: &'file Regex) -> bool {
        // return what an earlier condition found for the pattern
        let mut path_matches = self.path_matches.borrow_mut();
        let known_match = path_matches
            .iter()
            .find(|(known_pattern, _)| std::ptr::eq(*known_pattern, path_pattern));
        if let Some((_, is_match)) = known_match {
            return *is_match;
        }

        // match the path and keep the result for the conditions that follow
        let is_match = path_pattern.is_match(self.path);
        path_matches.push((path_pattern, is_match));
        is_match
    }

    /// Returns the file's local names for a model call.
    fn model_call_aliases(&self) -> &HashSet<&'file str> {
        self.model_call_aliases.get_or_init(|| {
            // take the name that an import gives after `as` or the name that an assignment gives
            self.model_call_alias
                .captures_iter(self.source_text)
                .filter_map(|captures| captures.get(1).or_else(|| captures.get(2)))
                .map(|alias| alias.as_str())
                .collect()
        })
    }
}

impl TextCondition {
    /// Compiles one condition.
    pub fn compile(condition: TextConditionFile, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        let compile_optional = |pattern_name: Option<String>| {
            pattern_name
                .map(|pattern_name| text_patterns.get(&pattern_name))
                .transpose()
        };
        Ok(match condition {
            TextConditionFile::Pattern {
                line_text,
                pattern_name,
                path_pattern_name,
                skipped_path_pattern_name,
                skipped_text_pattern_name,
            } => Self::Pattern {
                line_text,
                pattern: text_patterns.get(&pattern_name)?,
                path_pattern: compile_optional(path_pattern_name)?,
                skipped_path_pattern: compile_optional(skipped_path_pattern_name)?,
                skipped_text_pattern: compile_optional(skipped_text_pattern_name)?,
            },
            TextConditionFile::Evaluator { evaluator } => Self::Evaluator(evaluator),
        })
    }

    /// Says whether a line meets the condition.
    pub fn is_met<'file>(&'file self, line_context: &LineContext<'file, '_>) -> bool {
        match self {
            Self::Pattern {
                line_text,
                pattern,
                path_pattern,
                skipped_path_pattern,
                skipped_text_pattern,
            } => {
                path_pattern
                    .as_ref()
                    .is_none_or(|path_pattern| line_context.is_path_match(path_pattern))
                    // leave out the files that the condition skips
                    && !skipped_path_pattern
                        .as_ref()
                        .is_some_and(|skipped_path_pattern| line_context.is_path_match(skipped_path_pattern))
                    && is_text_match(
                        line_context.line_texts.get(*line_text),
                        pattern,
                        skipped_text_pattern.as_ref(),
                    )
            }
            // find a shell command that replaces a running deployment
            Self::Evaluator(TextEvaluator::RolloutCommand) => has_rollout_command(line_context.line_texts.whole_line()),
            // find a model call through a name of the file's own
            Self::Evaluator(TextEvaluator::ModelCallAlias) => {
                let model_call_aliases = line_context.model_call_aliases();
                !model_call_aliases.is_empty()
                    && line_context
                        .named_call
                        .captures_iter(line_context.line_texts.get(LineText::Code))
                        .filter_map(|call_captures| call_captures.get(1))
                        // look for a name that the file's imports and constants gave a model call
                        .any(|called_name| model_call_aliases.contains(called_name.as_str()))
            }
        }
    }
}

/// Says whether a text matches a pattern outside the parts that a condition skips.
fn is_text_match(line_text: &str, pattern: &Regex, skipped_text_pattern: Option<&Regex>) -> bool {
    pattern.is_match(line_text)
        && skipped_text_pattern.is_none_or(|skipped_text_pattern| {
            let read_text = skipped_text_pattern.replace_all(line_text, " ");
            pattern.is_match(&read_text)
        })
}
