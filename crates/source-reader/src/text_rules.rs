//! Runs the rules that read lines in place of syntax. These rules cover every language with or without a grammar.

pub mod line_texts;
pub mod rollout_command;
pub mod text_conditions;
pub mod text_patterns;
pub mod text_spans;

use std::cell::{OnceCell, RefCell};

use regex::Regex;
use serde::Deserialize;

use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, list_rule_files};
use crate::text_rules::line_texts::{CodePatterns, LineTexts, blank_comments};
use crate::text_rules::text_conditions::{LineContext, TextCondition, TextConditionFile};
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

    /// Lists a file's candidates in line order: the candidates of every check, or of the one check that the caller names.
    pub fn list_candidates(
        &self,
        path: &str,
        source_text: &str,
        only_check_name: Option<&str>,
    ) -> Vec<SourceCandidate> {
        let is_wanted = |rule: &&TextRule| only_check_name.is_none_or(|check_name| rule.check_name == check_name);
        if !self.rules.iter().any(|rule| is_wanted(&rule)) || self.documentation_path.is_match(path) {
            return Vec::new();
        }

        // blank the comments and keep their line breaks. a comment cannot match
        let source_text = blank_comments(source_text);
        let source_lines: Vec<&str> = source_text.split('\n').collect();
        let model_call_aliases = OnceCell::new();
        let path_matches = RefCell::new(Vec::new());

        // run the wanted rules on each line and what surrounds the line
        let mut candidates: Vec<SourceCandidate> = Vec::new();
        for line_index in 0..source_lines.len() {
            let line_texts = LineTexts::new(&source_lines, line_index, &self.code_patterns);
            if self.comment_line.is_match(line_texts.whole_line()) {
                continue;
            }
            // run the rules in order
            let line_context = LineContext {
                path,
                path_matches: &path_matches,
                line_texts: &line_texts,
                source_text: &source_text,
                model_call_alias: &self.model_call_alias,
                model_call_aliases: &model_call_aliases,
                named_call: &self.named_call,
            };
            for rule in self.rules.iter().filter(is_wanted) {
                if self.takes_line(rule, &line_context) {
                    candidates.push(SourceCandidate {
                        path: path.into(),
                        line: line_index + 1,
                        check_name: rule.check_name.as_str().into(),
                        check_observation: None,
                        subject: rule.subject.as_str().into(),
                    });
                }
            }
        }
        candidates
    }

    /// Says whether a rule takes a line: the rule matches, and the earlier check that it names does not take the line.
    fn takes_line<'file>(&'file self, rule: &'file TextRule, line_context: &LineContext<'file, '_>) -> bool {
        if !rule.is_match(line_context) {
            return false;
        }

        // look for the earlier check on the same line
        let earlier_check_name = rule.unless_check_name.as_ref();
        !self.rules.iter().any(|earlier_rule| {
            Some(&earlier_rule.check_name) == earlier_check_name && self.takes_line(earlier_rule, line_context)
        })
    }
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
    fn is_match<'file>(&'file self, line_context: &LineContext<'file, '_>) -> bool {
        let is_met = |condition: &'file TextCondition| condition.is_met(line_context);
        self.all.iter().all(is_met)
            && (self.any.is_empty() || self.any.iter().any(is_met))
            && !self.none.iter().any(is_met)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lists a file's candidates as check names with their lines, of every check or of one.
    fn to_checks(path: &str, source_text: &str, only_check_name: Option<&str>) -> Vec<(String, usize)> {
        let text_patterns = TextPatterns::load().unwrap();

        // list the candidates in file order
        TextRules::load("performance/text", &text_patterns)
            .unwrap()
            .list_candidates(path, source_text, only_check_name)
            .into_iter()
            .map(|candidate| (candidate.check_name.to_string(), candidate.line))
            .collect()
    }

    /// Checks a file's candidates.
    fn assert_checks(path: &str, source_text: &str, checks: &[(&str, usize)]) {
        let expected_checks: Vec<_> = checks
            .iter()
            .map(|(check_name, line)| ((*check_name).to_owned(), *line))
            .collect();
        assert_eq!(
            to_checks(path, source_text, None),
            expected_checks,
            "{path}: {source_text}"
        );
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

    #[test]
    fn lists_one_check_without_the_lines_of_the_check_before_it() {
        // the second line could be a release too, and the queue check takes it although the caller leaves that check out
        let source_text = "readFileSync(path)\ncreateQueue(rollout)\nrollout(service)";
        let release_checks = to_checks("deploy/worker.ts", source_text, Some("release"));
        assert_eq!(release_checks, [("release".to_owned(), 3)]);
    }

    #[test]
    fn lists_one_check_the_way_every_check_lists_it() {
        let text_patterns = TextPatterns::load().unwrap();
        let text_rules = TextRules::load("performance/text", &text_patterns).unwrap();

        // read lines that the release check finds, lines that a worker queue takes first and lines of other checks
        let mut release_count = 0;
        for (path, source_text) in [
            ("deploy/worker.ts", "createQueue(rollout)\nkubectl apply -f service.yml"),
            ("Procfile", "web: bin/start\nworker: new Worker(name)"),
            (
                "deploy/Worker.java",
                "client.newWorker(queue);\n// kubectl rollout restart\nkubectl rollout restart",
            ),
            ("src/orders.py", "for row in rows:\n    session.execute(row)"),
            ("docs/deploy.yml", "kind: Deployment"),
        ] {
            let mut release_candidates = text_rules.list_candidates(path, source_text, None);
            release_candidates.retain(|candidate| candidate.check_name == "release");
            release_count += release_candidates.len();
            assert_eq!(
                text_rules.list_candidates(path, source_text, Some("release")),
                release_candidates,
                "{path}: {source_text}"
            );
        }

        // a check that no rule names finds nothing
        assert_eq!(release_count, 3);
        assert!(
            text_rules
                .list_candidates("Procfile", "web: bin/start", Some("unknown"))
                .is_empty()
        );
    }
}
