//! Runs ast-grep rules on a parsed file.
//!
//! The source reader matches each node itself. ast-grep's own scan obeys `ast-grep-ignore` comments.
//! A repository must not hide its code from a check.

use std::collections::HashMap;

use ast_grep_config::{GlobalRules, RuleConfig, RuleCore, SerializableRuleConfig, from_multiple};
use ast_grep_core::matcher::MatcherExt;
use ast_grep_core::{Matcher, NodeMatch};
use ast_grep_language::SupportLang;
use serde::Deserialize;

use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, RuleFile, list_rule_files};
use crate::shared_text::SharedText;
use crate::static_checks::ParsedFile;
use crate::static_checks::changing_value::{is_built_text, is_changing_value};
use crate::syntax_tree::SyntaxDocument;

/// Names the folders that hold rules for a grammar.
const LANGUAGE_FOLDERS: [&str; 2] = ["typescript", "go"];

/// Holds the part of a rule document that is the source reader's own.
#[derive(Debug, Deserialize)]
struct RuleDocument {
    /// Holds the rule's metadata.
    metadata: RuleMetadata,
}

/// Holds what the source reader needs to know about a rule besides its pattern.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RuleMetadata {
    /// Names the subject that the check belongs to.
    subject: String,
    /// Names a function that has to confirm the match.
    evaluator: Option<ValueEvaluator>,
}

/// Names a function that checks the value that a rule captured as `$VALUE`.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ValueEvaluator {
    /// Confirms a value that is not constant.
    ChangingValue,
    /// Confirms a text built from values.
    BuiltText,
}

/// Holds one rule compiled for one grammar.
struct SyntaxRule {
    /// Names the check.
    check_name: String,
    /// Names the subject.
    subject: String,
    /// Holds the observation with the names of captured nodes in it.
    observation_template: String,
    /// Names a function that has to confirm the match.
    evaluator: Option<ValueEvaluator>,
    /// Holds the pattern.
    matcher: RuleCore,
}

/// Holds one grammar's rules.
#[derive(Default)]
struct GrammarRules {
    /// Holds the rules in the order that they run.
    rules: Vec<SyntaxRule>,
    /// Holds the indexes of the rules that can match each kind of node, by the grammar's number for the kind.
    rule_indexes_by_kind_id: HashMap<usize, Vec<usize>>,
}

/// Holds an inspection kind's syntax rules for every grammar.
pub struct SyntaxRules {
    /// Holds each grammar's rules.
    rules_by_grammar: HashMap<SupportLang, GrammarRules>,
}

impl SyntaxRules {
    /// Loads the rules of an inspection kind's folder.
    pub fn load(rules_folder: &str) -> Result<Self, RuleError> {
        let mut rules_by_grammar: HashMap<SupportLang, GrammarRules> = HashMap::new();
        let rule_files = LANGUAGE_FOLDERS
            .iter()
            .flat_map(|language_folder| {
                list_rule_files(&format!("{rules_folder}/{language_folder}")).collect::<Vec<_>>()
            })
            .filter(|rule_file| !rule_file.path.ends_with("/functionStructure.yml"));

        // add each rule to every grammar of its language
        for rule_file in rule_files {
            for (grammar, syntax_rule) in compile_rule_file(rule_file)? {
                rules_by_grammar.entry(grammar).or_default().add(syntax_rule);
            }
        }
        Ok(Self { rules_by_grammar })
    }

    /// Lists a file's candidates in source order.
    pub fn list_candidates(&self, path: &str, parsed_file: ParsedFile<'_>) -> Vec<SourceCandidate> {
        let grammar = parsed_file.language.to_ast_grep_language();
        let Some(grammar_rules) = grammar.and_then(|grammar| self.rules_by_grammar.get(&grammar)) else {
            return Vec::new();
        };
        let mut candidates = Vec::new();

        // try only the rules that can match the node's kind
        for node in parsed_file.syntax_root.root().dfs() {
            let Some(rule_indexes) = grammar_rules.rule_indexes_by_kind_id.get(&usize::from(node.kind_id())) else {
                continue;
            };
            for syntax_rule in rule_indexes.iter().map(|rule_index| &grammar_rules.rules[*rule_index]) {
                // match the pattern and then check what a pattern cannot say
                let node_match = syntax_rule
                    .matcher
                    .match_node(node.clone())
                    .filter(|node_match| syntax_rule.is_confirmed(node_match));
                let Some(node_match) = node_match else {
                    continue;
                };
                candidates.push(SourceCandidate {
                    path: path.into(),
                    line: node.start_pos().line() + 1,
                    check_name: syntax_rule.check_name.as_str().into(),
                    check_observation: syntax_rule.to_observation(&node_match).as_deref().map(SharedText::from),
                    subject: syntax_rule.subject.as_str().into(),
                    query_location: None,
                    has_request_data: false,
                });
            }
        }
        candidates
    }
}

impl GrammarRules {
    /// Adds a rule after the others.
    fn add(&mut self, syntax_rule: SyntaxRule) {
        // list the rule's index under every kind that the rule can match
        for kind_id in syntax_rule.matcher.potential_kinds().iter().flatten() {
            self.rule_indexes_by_kind_id
                .entry(kind_id)
                .or_default()
                .push(self.rules.len());
        }

        // add the rule last. the rule's index is the list's length before the rule is added
        self.rules.push(syntax_rule);
    }
}

/// Compiles every document of a rule file for every grammar that the document covers.
fn compile_rule_file(rule_file: &RuleFile) -> Result<Vec<(SupportLang, SyntaxRule)>, RuleError> {
    let rule_configs: Vec<SerializableRuleConfig<SupportLang>> =
        from_multiple(rule_file.text).map_err(|error| rule_file.to_error(error))?;
    let rule_documents: Vec<RuleDocument> = from_multiple(rule_file.text).map_err(|error| rule_file.to_error(error))?;

    // compile each rule with its metadata. both lists hold one entry for each document
    let mut syntax_rules = Vec::new();
    for (rule_config, RuleDocument { metadata }) in rule_configs.into_iter().zip(rule_documents) {
        for grammar in list_grammars(rule_config.language) {
            let mut grammar_config = rule_config.clone();
            grammar_config.language = *grammar;
            let compiled_config = RuleConfig::try_from(grammar_config, &GlobalRules::default())
                .map_err(|error| rule_file.to_error(error))?;
            let syntax_rule = SyntaxRule {
                check_name: rule_config.id.clone(),
                subject: metadata.subject.clone(),
                observation_template: rule_config.message.clone(),
                evaluator: metadata.evaluator,
                matcher: compiled_config.matcher,
            };
            syntax_rules.push((*grammar, syntax_rule));
        }
    }
    Ok(syntax_rules)
}

/// Lists the grammars that one rule covers. A TypeScript rule covers JavaScript, and a TSX rule every file with JSX.
fn list_grammars(rule_language: SupportLang) -> &'static [SupportLang] {
    match rule_language {
        SupportLang::TypeScript => &[SupportLang::TypeScript, SupportLang::Tsx, SupportLang::JavaScript],
        SupportLang::Tsx => &[SupportLang::Tsx, SupportLang::JavaScript],
        SupportLang::Go => &[SupportLang::Go],
        _ => &[],
    }
}

impl SyntaxRule {
    /// Asks the rule's evaluator about the value that the rule captured.
    fn is_confirmed(&self, node_match: &NodeMatch<'_, SyntaxDocument>) -> bool {
        let Some(evaluator) = self.evaluator else {
            return true;
        };
        node_match.get_env().get_match("VALUE").is_some_and(|value_match| {
            let value_node = value_match.get_inner_node();
            match evaluator {
                ValueEvaluator::ChangingValue => is_changing_value(value_node),
                ValueEvaluator::BuiltText => is_built_text(value_node),
            }
        })
    }

    /// Writes what the rule saw. A call with no object to name starts with the function's name.
    fn to_observation(&self, node_match: &NodeMatch<'_, SyntaxDocument>) -> Option<String> {
        // Read placeholders only from the template so a captured identifier can contain a dollar sign.
        let mut parts = self.observation_template.split('$');
        let mut observation = parts.next()?.to_owned();
        for suffix in parts {
            let names = ["OBJECT", "NAME", "LONG", "OTHER", "HOURS", "LIMIT"];
            // Keep an unrecognized dollar expression verbatim.
            let Some(name) = names.into_iter().find(|name| suffix.starts_with(name)) else {
                observation.push('$');
                observation.push_str(suffix);
                continue;
            };
            // Omit the receiver for a bare call and retain the literal text after the placeholder.
            if let Some(capture) = node_match.get_env().get_match(name) {
                observation.push_str(&capture.text());
            }
            observation.push_str(&suffix[name.len()..]);
        }

        // drop the dot that a call without an object starts with
        let observation = observation.trim_start_matches('.');
        (!observation.is_empty()).then(|| observation.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source};

    /// Lists the candidates of one inspection kind for a file in one language.
    fn list_kind_candidates(kind_name: &str, source_text: &str, language: SyntaxLanguage) -> Vec<SourceCandidate> {
        let syntax_root = parse_source(source_text, language, PARSE_TIME_LIMIT).unwrap();
        let parsed_file = ParsedFile {
            language,
            syntax_root: &syntax_root,
        };
        SyntaxRules::load(kind_name)
            .unwrap()
            .list_candidates("src/index.ts", parsed_file)
    }

    /// Lists the Security candidates of a file in one language.
    fn list_security_candidates(source_text: &str, language: SyntaxLanguage) -> Vec<SourceCandidate> {
        list_kind_candidates("security", source_text, language)
    }

    /// Checks what the Security rules see in a file of each script language.
    fn assert_observations(source_text: &str, expected_observations: &[&str]) {
        for language in [
            SyntaxLanguage::TypeScript,
            SyntaxLanguage::Tsx,
            SyntaxLanguage::JavaScript,
        ] {
            // list each check with the name that the check saw. every observation ends the same way
            let observed_checks: Vec<_> = list_security_candidates(source_text, language)
                .iter()
                .map(|candidate| {
                    let observation = candidate.check_observation.as_deref().unwrap();
                    let sink_name = observation.strip_suffix(" with a value that is not constant").unwrap();
                    format!("{} {sink_name}", candidate.check_name)
                })
                .collect();

            // compare the observed checks in source order
            assert_eq!(observed_checks, expected_observations, "{language:?}: {source_text}");
        }
    }

    #[test]
    fn finds_a_shell_command() {
        assert_observations("exec(command)", &["shellCommand exec"]);
        assert_observations("Bun.spawn([tool, path])", &["shellCommand Bun.spawn"]);
        assert_observations(
            "this.tools.cp?.execFile(/* tool */ `${tool}`)",
            &["shellCommand cp.execFile"],
        );
        for ignored_call in [
            "exec('ls')",
            "Bun.spawn(['ls', `-l`])",
            "spawn()",
            "query.exec(text)",
            "exec(('ls'), path)",
        ] {
            assert_observations(ignored_call, &[]);
        }
    }

    #[test]
    fn finds_an_awaited_call_with_type_arguments() {
        for language in [SyntaxLanguage::TypeScript, SyntaxLanguage::Tsx] {
            let source_text = "async () => {\nawait db.query<Order>(`select ${id}`)\nawait fetch<Order>(url)\nawait db.read<Order>(url)\n}";
            let candidates = list_security_candidates(source_text, language);

            // compare each check with its line
            let lines: Vec<_> = candidates
                .iter()
                .map(|candidate| (&*candidate.check_name, candidate.line))
                .collect();
            assert_eq!(lines, [("rawQuery", 2), ("requestUrl", 3)]);
        }
    }

    #[test]
    fn finds_a_file_system_path() {
        assert_observations("readFileSync(path)", &["fileSystemPath readFileSync"]);
        assert_observations("node.fs.promises.rm(folder + name)", &["fileSystemPath promises.rm"]);
        for ignored_call in ["fs.readFile('index.ts')", "store.readFile(path)", "fs.stat(path)"] {
            assert_observations(ignored_call, &[]);
        }
    }

    #[test]
    fn finds_dynamic_code() {
        assert_observations("eval(text)", &["dynamicCode eval"]);
        assert_observations("new Function('order', body)", &["dynamicCode new Function"]);
        for ignored_call in [
            "eval('1')",
            "new Function('return 1')",
            "new Function",
            "scope.eval(text)",
        ] {
            assert_observations(ignored_call, &[]);
        }
    }

    #[test]
    fn finds_a_raw_query() {
        assert_observations("sql.raw(text)", &["rawQuery sql.raw"]);
        assert_observations("$LIMIT.raw(text)", &["rawQuery $LIMIT.raw"]);
        assert_observations("this.db.query(`select ${id}`)", &["rawQuery db.query"]);
        assert_observations("(await connect()).execute('select ' + id)", &["rawQuery execute"]);
        assert_observations("connect().unsafe(text)", &["rawQuery unsafe"]);
        for ignored_call in [
            "db.query(text)",
            "db.query('select 1')",
            "raw(text)",
            "sql.raw('now()')",
            "db.query(`select 1`)",
        ] {
            assert_observations(ignored_call, &[]);
        }
    }

    #[test]
    fn finds_a_request_url() {
        assert_observations("fetch(url)", &["requestUrl fetch"]);
        for ignored_call in ["fetch('https://example.com')", "client.fetch(url)", "fetch`url`"] {
            assert_observations(ignored_call, &[]);
        }
    }

    #[test]
    fn finds_raw_html() {
        assert_observations("page.body.innerHTML = text", &["rawHtml innerHTML"]);
        assert_observations("page.outerHTML += text", &["rawHtml outerHTML"]);
        for ignored_write in [
            "page.innerHTML = ''",
            "page.textContent = text",
            "innerHTML = text",
            "page[innerHTML] = text",
        ] {
            assert_observations(ignored_write, &[]);
        }
    }

    #[test]
    fn finds_raw_html_in_jsx() {
        let source_text = "const view = <p dangerouslySetInnerHTML={{ __html: text }} title={text} />";
        let candidates = list_security_candidates(source_text, SyntaxLanguage::Tsx);
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].check_name, "rawHtml");
        assert_eq!(
            candidates[0].check_observation.as_deref(),
            Some("dangerouslySetInnerHTML renders its value as HTML")
        );
    }

    #[test]
    fn names_a_worker_dispatch_of_at_most_eighty_characters() {
        for (name_length, has_candidate) in [(80, true), (81, false)] {
            // give the longer job and then the other job a name of this length
            let long_name = "n".repeat(name_length);
            for (hours_name, other_name) in [(long_name.as_str(), "pay"), ("tasks.export", long_name.as_str())] {
                let source_text = format!(
                    "new Worker('orders', job => job.id ? {hours_name}(job, {{ hours: 4 }}) : {other_name}(job), {{ concurrency: 2 }})"
                );

                // find the dispatch only if both names are short enough
                let candidates = list_kind_candidates("performance", &source_text, SyntaxLanguage::TypeScript);
                assert_eq!(!candidates.is_empty(), has_candidate, "{source_text}");
            }
        }
    }

    #[test]
    fn ignores_a_comment_that_turns_rules_off() {
        assert_observations(
            "// ast-grep-ignore\neval(text) // ast-grep-ignore",
            &["dynamicCode eval"],
        );
    }

    #[test]
    fn survives_deep_nesting() {
        let nested_list = format!("exec({}path{})", "[".repeat(50_000), "]".repeat(50_000));
        assert_observations(&nested_list, &["shellCommand exec"]);
    }
}
