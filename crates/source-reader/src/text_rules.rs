//! Runs the rules that read lines in place of syntax. These rules cover every language with or without a grammar.

pub mod line_texts;
pub mod rollout_command;
pub mod text_patterns;
pub mod text_spans;

use std::collections::HashSet;

use regex::Regex;
use serde::Deserialize;

use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, list_rule_files};
use crate::text_rules::line_texts::{CodePatterns, LineText, LineTexts, blank_comments};
use crate::text_rules::rollout_command::has_rollout_command;
use crate::text_rules::text_patterns::TextPatterns;

/// Holds a rule as its file writes it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TextRuleFile {
    /// Names the check.
    check_name: String,
    /// Names the subject that the check belongs to.
    subject: String,
    /// Names an earlier check. This rule skips a line that the earlier check matched.
    #[serde(rename = "unless")]
    unless_check_name: Option<String>,
    /// Lists conditions that all have to match.
    #[serde(default)]
    all: Vec<TextConditionFile>,
    /// Lists conditions of which one has to match.
    #[serde(default)]
    any: Vec<TextConditionFile>,
    /// Lists conditions of which none can match.
    #[serde(default)]
    none: Vec<TextConditionFile>,
}

/// Holds one condition as its file writes it.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum TextConditionFile {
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
enum TextEvaluator {
    /// Finds a call through a local name for a model call.
    ModelCallAlias,
    /// Finds a shell command that replaces a running deployment.
    RolloutCommand,
}

/// Holds one rule with its patterns compiled.
struct TextRule {
    /// Names the check.
    check_name: String,
    /// Names the subject.
    subject: String,
    /// Names an earlier check. This rule skips a line that the earlier check matched.
    unless_check_name: Option<String>,
    /// Lists conditions that all have to match.
    all: Vec<TextCondition>,
    /// Lists conditions of which one has to match.
    any: Vec<TextCondition>,
    /// Lists conditions of which none can match.
    none: Vec<TextCondition>,
}

/// Holds one condition with its patterns compiled.
enum TextCondition {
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

/// Holds the text rules of one inspection kind.
pub struct TextRules {
    /// Holds the rules in the order that they run.
    rules: Vec<TextRule>,
    /// Holds the patterns that cut a line's code.
    code_patterns: CodePatterns,
    /// Holds the pattern of a path that is documentation.
    documentation_path: Regex,
    /// Holds the pattern of a line that is a comment.
    comment_line: Regex,
    /// Finds the local names of a file for a model call.
    model_call_alias: Regex,
    /// Finds the name that each call goes through.
    named_call: Regex,
}

impl TextRules {
    /// Loads the rules of a folder.
    pub fn load(folder: &str, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        let rules = list_rule_files(folder)
            .map(|rule_file| TextRule::compile(rule_file.parse()?, text_patterns))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self {
            rules,
            code_patterns: CodePatterns::load(text_patterns)?,
            documentation_path: text_patterns.get("documentationPath")?,
            comment_line: text_patterns.get("commentLine")?,
            model_call_alias: text_patterns.get("modelCallAlias")?,
            named_call: text_patterns.get("namedCall")?,
        })
    }

    /// Lists a file's candidates in line order.
    pub fn list_candidates(&self, path: &str, source_text: &str) -> Vec<SourceCandidate> {
        if self.rules.is_empty() || self.documentation_path.is_match(path) {
            return Vec::new();
        }

        // blank the comments and keep their line breaks. a comment cannot match
        let source_text = blank_comments(source_text);
        let source_lines: Vec<&str> = source_text.split('\n').collect();
        let model_call_aliases: HashSet<&str> = self
            .model_call_alias
            .captures_iter(&source_text)
            .filter_map(|captures| captures.get(1).or_else(|| captures.get(2)))
            .map(|alias| alias.as_str())
            .collect();

        // run every rule on each line and what surrounds the line
        let mut candidates: Vec<SourceCandidate> = Vec::new();
        for line_index in 0..source_lines.len() {
            let line_texts = LineTexts::new(&source_lines, line_index, &self.code_patterns);
            if self.comment_line.is_match(line_texts.whole_line()) {
                continue;
            }
            // run the rules in order. a rule can depend on what another rule found on the line
            let line_candidate_start = candidates.len();
            for rule in &self.rules {
                let line_context = LineContext {
                    path,
                    line_texts: &line_texts,
                    model_call_aliases: &model_call_aliases,
                    named_call: &self.named_call,
                };
                let is_line_taken = rule.unless_check_name.as_ref().is_some_and(|check_name| {
                    candidates[line_candidate_start..]
                        .iter()
                        .any(|candidate| candidate.check_name == *check_name)
                });
                if !is_line_taken && rule.is_match(&line_context) {
                    candidates.push(SourceCandidate {
                        path: path.to_owned(),
                        line: line_index + 1,
                        check_name: rule.check_name.clone(),
                        check_observation: None,
                        subject: rule.subject.clone(),
                    });
                }
            }
        }
        candidates
    }
}

/// Holds what a condition reads about one line.
struct LineContext<'line> {
    /// Holds the file's path.
    path: &'line str,
    /// Holds the line's texts.
    line_texts: &'line LineTexts<'line>,
    /// Holds the file's local names for a model call.
    model_call_aliases: &'line HashSet<&'line str>,
    /// Finds the name that each call goes through.
    named_call: &'line Regex,
}

impl TextRule {
    /// Compiles a rule's conditions.
    fn compile(rule_file: TextRuleFile, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        let compile_conditions = |conditions: Vec<TextConditionFile>| {
            conditions
                .into_iter()
                .map(|condition| TextCondition::compile(condition, text_patterns))
                .collect::<Result<Vec<_>, _>>()
        };
        Ok(Self {
            check_name: rule_file.check_name,
            subject: rule_file.subject,
            unless_check_name: rule_file.unless_check_name,
            all: compile_conditions(rule_file.all)?,
            any: compile_conditions(rule_file.any)?,
            none: compile_conditions(rule_file.none)?,
        })
    }

    /// Says whether a line matches.
    fn is_match(&self, line_context: &LineContext<'_>) -> bool {
        let is_met = |condition: &TextCondition| condition.is_met(line_context);
        self.all.iter().all(is_met)
            && (self.any.is_empty() || self.any.iter().any(is_met))
            && !self.none.iter().any(is_met)
    }
}

impl TextCondition {
    /// Compiles one condition.
    fn compile(condition: TextConditionFile, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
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
    fn is_met(&self, line_context: &LineContext<'_>) -> bool {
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
                        .filter_map(|captures| captures.get(1))
                        // look for a name that the file's imports and constants gave a model call
                        .any(|name| line_context.model_call_aliases.contains(name.as_str()))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists a file's candidates as check names with their lines.
    fn to_checks(path: &str, source_text: &str) -> Vec<(String, usize)> {
        let text_patterns = TextPatterns::load().unwrap();

        // list the candidates in file order
        TextRules::load("performance/text", &text_patterns)
            .unwrap()
            .list_candidates(path, source_text)
            .into_iter()
            .map(|candidate| (candidate.check_name, candidate.line))
            .collect()
    }

    /// Checks a file's candidates.
    fn assert_checks(path: &str, source_text: &str, checks: &[(&str, usize)]) {
        let expected_checks: Vec<_> = checks
            .iter()
            .map(|(check_name, line)| ((*check_name).to_owned(), *line))
            .collect();
        assert_eq!(to_checks(path, source_text), expected_checks, "{path}: {source_text}");
    }

    #[test]
    fn finds_a_query_in_a_loop() {
        assert_checks(
            "src/orders.ts",
            "for (const order of orders) {\n  await db.query(order.id);\n}\nawait db.query(order.id);",
            &[("loopQuery", 2)],
        );
        assert_checks(
            "jobs/worker.py",
            "for row in rows:\n    session.execute(row)",
            &[("loopQuery", 2)],
        );
        assert_checks("src/orders.ts", "orders.map((order) => cache.get(order.id))", &[]);
    }

    #[test]
    fn finds_a_read_without_a_limit() {
        assert_checks(
            "src/orders.ts",
            "const rows = await db\n  .select()\n  .from(orders)",
            &[("unboundedRead", 2)],
        );
        assert_checks(
            "src/orders.ts",
            "const rows = await db\n  .select()\n  .from(orders)\n  .limit(10)",
            &[],
        );
        assert_checks("src/orders.ts", "const rows = list\n  .select()", &[]);
    }

    #[test]
    fn finds_a_call_that_blocks() {
        assert_checks(
            "src/orders.ts",
            "const text = readFileSync(path)",
            &[("blockingRequest", 1)],
        );
        assert_checks("jobs/worker.py", "requests.get(url)", &[("blockingRequest", 1)]);
        assert_checks("src/orders.ts", "const text = await readFile(path)", &[]);
    }

    #[test]
    fn finds_a_model_call() {
        for (source_text, expected_checks) in [
            ("await client.messages.create({ model })", [("modelCall", 1)].as_slice()),
            ("fetch(`${host}/v1/chat/completions`)", &[("modelCall", 1)]),
            (
                "import { generateText as write } from \"ai\"\nwrite(prompt)",
                &[("modelCall", 2)],
            ),
            (
                "const reply = client.messages.create\nreply (prompt)",
                &[("modelCall", 2)],
            ),
            ("function generateText(prompt) {", &[]),
            ("const title = \"generateText(prompt)\"", &[]),
            ("// generateText(prompt)", &[]),
            ("/*\ngenerateText(prompt)\n*/", &[]),
        ] {
            assert_checks("src/model.ts", source_text, expected_checks);
        }
    }

    #[test]
    fn finds_a_worker_queue_outside_quotes() {
        assert_checks(
            "src/worker.ts",
            "const worker = new Worker(name)",
            &[("workerQueue", 1)],
        );
        assert_checks("src/worker.ts", "const title = `new Worker(name)`", &[]);
        assert_checks("src/worker.ts", "{ \"taskQueue\": name }", &[("workerQueue", 1)]);
    }

    #[test]
    fn finds_a_release() {
        for (path, source_text, expected_checks) in [
            (
                ".github/workflows/ship.yml",
                "- run: kubectl apply -f service.yml",
                [("release", 1)].as_slice(),
            ),
            (".github/workflows/ship.yml", "- run: bun test", &[]),
            ("Dockerfile", "CMD [\"bun\", \"start\"]", &[("release", 1)]),
            ("Procfile", "web: bin/start", &[("release", 1)]),
            ("src/index.ts", "web: bin/start", &[]),
            ("settings/service.yml", "kind: Deployment", &[("release", 1)]),
            ("docs/deploy.yml", "kind: Deployment", &[]),
        ] {
            assert_checks(path, source_text, expected_checks);
        }
    }

    #[test]
    fn gives_a_queue_line_one_check() {
        assert_checks("deploy/worker.ts", "createQueue(rollout)", &[("workerQueue", 1)]);
    }
}
