//! Checks one condition of a line rule: a pattern over one text of the line, or a function for what a pattern cannot
//! express.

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
    },
    /// Calls a function.
    Evaluator(TextEvaluator),
}

/// Holds what a condition reads about one line.
pub struct LineContext<'line> {
    /// Holds the file's path.
    pub path: &'line str,
    /// Holds the line's texts.
    pub line_texts: &'line LineTexts<'line>,
    /// Holds the file's local names for a model call.
    pub model_call_aliases: &'line HashSet<&'line str>,
    /// Finds the name that each call goes through.
    pub named_call: &'line Regex,
}

impl TextCondition {
    /// Compiles one condition.
    pub fn compile(condition: TextConditionFile, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        Ok(match condition {
            TextConditionFile::Pattern {
                line_text,
                pattern_name,
                path_pattern_name,
            } => Self::Pattern {
                line_text,
                pattern: text_patterns.get(&pattern_name)?,
                path_pattern: path_pattern_name
                    .map(|path_pattern_name| text_patterns.get(&path_pattern_name))
                    .transpose()?,
            },
            TextConditionFile::Evaluator { evaluator } => Self::Evaluator(evaluator),
        })
    }

    /// Says whether a line meets the condition.
    pub fn is_met(&self, line_context: &LineContext<'_>) -> bool {
        match self {
            Self::Pattern {
                line_text,
                pattern,
                path_pattern,
            } => {
                path_pattern
                    .as_ref()
                    .is_none_or(|path_pattern| path_pattern.is_match(line_context.path))
                    && pattern.is_match(line_context.line_texts.get(*line_text))
            }
            // find a shell command that replaces a running deployment
            Self::Evaluator(TextEvaluator::RolloutCommand) => has_rollout_command(line_context.line_texts.whole_line()),
            // find a model call through a name of the file's own
            Self::Evaluator(TextEvaluator::ModelCallAlias) => {
                !line_context.model_call_aliases.is_empty()
                    && line_context
                        .named_call
                        .captures_iter(line_context.line_texts.get(LineText::Code))
                        .filter_map(|call_captures| call_captures.get(1))
                        // look for a name that the file's imports and constants gave a model call
                        .any(|called_name| line_context.model_call_aliases.contains(called_name.as_str()))
            }
        }
    }
}
