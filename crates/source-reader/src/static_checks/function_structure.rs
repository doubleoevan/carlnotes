//! Finds long functions and deeply nested statements. A pattern cannot count lines or nesting levels.

use std::collections::HashMap;

use serde::Deserialize;
use tree_sitter::Node;

use crate::language::SyntaxLanguage;
use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, parse_rule_file};
use crate::shared_text::SharedText;
use crate::static_checks::ParsedFile;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_tree};

/// Holds the rule of one language as its file writes it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FunctionStructureRule {
    /// Names the check.
    check_name: String,
    /// Names the subject that the check belongs to.
    subject: String,
    /// Holds how many lines a function can have.
    line_limit: usize,
    /// Holds the nesting level that is a candidate.
    nesting_limit: usize,
    /// Lists the syntax that is a function.
    functions: Vec<NamedSyntax>,
    /// Lists the statements that nest what is inside them.
    nested_statements: Vec<NamedSyntax>,
}

/// Names one kind of syntax.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NamedSyntax {
    /// Holds the grammar's name for the kind.
    kind: String,
    /// Holds the kind that has to contain the syntax.
    parent: Option<String>,
    /// Holds the kind that continues a chain if it contains the syntax, as `else` does for an `if`.
    unless_parent: Option<String>,
    /// Holds the operator that the syntax has to have.
    operator: Option<String>,
    /// Holds the kind that the syntax's own name has to have.
    name_kind: Option<String>,
    /// Holds the name that a candidate shows.
    name: String,
}

/// Says what a kind of syntax is to the check.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum SyntaxRole {
    /// Marks a function.
    Function,
    /// Marks a statement that nests what is inside it.
    NestedStatement,
}

/// Holds one language's rule with its syntax by kind.
struct LanguageStructure {
    /// Holds the rule.
    rule: FunctionStructureRule,
    /// Holds the role of each kind that the rule names.
    roles_by_kind: HashMap<String, SyntaxRole>,
    /// Holds the parent kind under which a kind adds no nesting level.
    chain_parents_by_kind: HashMap<String, String>,
}

/// Holds the check for every language that has it.
pub struct FunctionStructure {
    /// Holds the rule of TypeScript and JavaScript.
    script_structure: Option<LanguageStructure>,
    /// Holds the rule of Go.
    go_structure: Option<LanguageStructure>,
    /// Measure Python functions and methods.
    python_structure: Option<LanguageStructure>,
    /// Holds the rule of Rust.
    rust_structure: Option<LanguageStructure>,
    /// Holds the rule of Java.
    java_structure: Option<LanguageStructure>,
    /// Holds the rule of Kotlin.
    kotlin_structure: Option<LanguageStructure>,
}

impl FunctionStructure {
    /// Loads the rules of an inspection kind's folder. A kind without the check has none.
    pub fn load(rules_folder: &str) -> Result<Self, RuleError> {
        let load_structure = |language_folder: &str| {
            parse_rule_file(&format!("{rules_folder}/{language_folder}/functionStructure.yml"))
                .map(|structure_rule| structure_rule.map(LanguageStructure::new))
        };
        Ok(Self {
            script_structure: load_structure("typescript")?,
            go_structure: load_structure("go")?,
            python_structure: load_structure("python")?,
            rust_structure: load_structure("rust")?,
            java_structure: load_structure("java")?,
            kotlin_structure: load_structure("kotlin")?,
        })
    }

    /// Lists a file's long functions and deeply nested statements.
    pub fn list_candidates(&self, path: &str, parsed_file: ParsedFile<'_>) -> Vec<SourceCandidate> {
        let language_structure = match parsed_file.language {
            SyntaxLanguage::Go => &self.go_structure,
            SyntaxLanguage::Python => &self.python_structure,
            SyntaxLanguage::Rust => &self.rust_structure,
            SyntaxLanguage::Java => &self.java_structure,
            SyntaxLanguage::Kotlin => &self.kotlin_structure,
            _ => &self.script_structure,
        };
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        language_structure
            .as_ref()
            .map(|language_structure| language_structure.list_candidates(path, root_node))
            .unwrap_or_default()
    }
}

impl LanguageStructure {
    /// Indexes a rule's syntax by kind.
    fn new(rule: FunctionStructureRule) -> Self {
        // pair each syntax entry with its role
        let functions = rule
            .functions
            .iter()
            .map(|syntax_entry| (syntax_entry, SyntaxRole::Function));
        let nested_statements = rule
            .nested_statements
            .iter()
            .map(|syntax_entry| (syntax_entry, SyntaxRole::NestedStatement));

        // keep one role for each kind. a kind has one role no matter how many names the kind can show
        let roles_by_kind = functions
            .chain(nested_statements)
            .map(|(syntax, syntax_role)| (syntax.kind.clone(), syntax_role))
            .collect();

        // keep the parent that makes a statement continue a chain, as `else` does for an `if`
        let chain_parents_by_kind = rule
            .nested_statements
            .iter()
            .filter_map(|syntax| Some((syntax.kind.clone(), syntax.unless_parent.clone()?)))
            .collect();
        Self {
            rule,
            roles_by_kind,
            chain_parents_by_kind,
        }
    }

    /// Lists the long functions and deeply nested statements of a tree.
    fn list_candidates(&self, path: &str, root_node: Node<'_>) -> Vec<SourceCandidate> {
        let mut candidates = Vec::new();
        let mut open_kinds_and_depths: Vec<(&str, usize)> = Vec::new();

        // keep the depth of each open node
        for walk_step in SyntaxWalk::new(root_node) {
            let WalkStep::Enter(node) = walk_step else {
                open_kinds_and_depths.pop();
                continue;
            };
            let (parent_kind, parent_depth) = open_kinds_and_depths.last().copied().unwrap_or(("", 0));
            let syntax_role = self.roles_by_kind.get(node.kind()).copied().filter(|_| node.is_named());

            // a statement that continues a chain nests no deeper than the statement before it
            let chain_parent = self.chain_parents_by_kind.get(node.kind());
            let continues_chain = chain_parent.is_some_and(|chain_parent| chain_parent == parent_kind);
            let is_nested_statement = syntax_role == Some(SyntaxRole::NestedStatement) && !continues_chain;
            let nesting_depth = parent_depth + usize::from(is_nested_statement);

            // count the lines of a function and the nested statements around a statement
            let is_long_function = syntax_role == Some(SyntaxRole::Function)
                && to_end_line(node) - to_line(node) + 1 > self.rule.line_limit;
            let is_deeply_nested = is_nested_statement && nesting_depth == self.rule.nesting_limit;
            if is_long_function || is_deeply_nested {
                candidates.push(SourceCandidate {
                    path: path.into(),
                    line: to_line(node),
                    check_name: self.rule.check_name.as_str().into(),
                    check_observation: self.to_syntax_name(node, parent_kind).as_deref().map(SharedText::from),
                    subject: self.rule.subject.as_str().into(),
                });
            }
            open_kinds_and_depths.push((node.kind(), nesting_depth));
        }
        candidates
    }

    /// Names a node by the first entry that fits it.
    fn to_syntax_name(&self, node: Node<'_>, parent_kind: &str) -> Option<String> {
        let to_field_kind = |field_name| node.child_by_field_name(field_name).map(|field_node| field_node.kind());
        let (operator_kind, name_kind) = (to_field_kind("operator"), to_field_kind("name"));

        // take the first entry that fits. the entries are in order and a narrower entry comes first
        self.rule
            .functions
            .iter()
            .chain(&self.rule.nested_statements)
            // every condition that the entry names has to hold
            .find(|syntax_entry| {
                syntax_entry.kind == node.kind()
                    && syntax_entry.parent.as_ref().is_none_or(|parent| parent == parent_kind)
                    && (syntax_entry.operator.is_none() || syntax_entry.operator.as_deref() == operator_kind)
                    && (syntax_entry.name_kind.is_none() || syntax_entry.name_kind.as_deref() == name_kind)
            })
            // the name is what a candidate shows
            .map(|syntax_entry| syntax_entry.name.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source};

    /// Lists the observation and the line of each candidate of a TypeScript file.
    fn to_observations(source_text: &str) -> Vec<(String, usize)> {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Tsx, PARSE_TIME_LIMIT).unwrap();
        let parsed_file = ParsedFile {
            language: SyntaxLanguage::Tsx,
            syntax_root: &syntax_root,
        };
        FunctionStructure::load("quality")
            .unwrap()
            .list_candidates("src/index.tsx", parsed_file)
            .into_iter()
            .map(|candidate| (candidate.check_observation.unwrap().to_string(), candidate.line))
            .collect()
    }

    #[test]
    fn counts_a_function_past_eighty_lines() {
        let lines = "\n".repeat(79);
        for (source_text, name) in [
            ("function load() {BODY}", "FunctionDeclaration"),
            ("const load = () => {BODY}", "ArrowFunctionExpression"),
            ("class Store { load() {BODY} }", "ClassMethod"),
            ("class Store { #load() {BODY} }", "ClassPrivateMethod"),
            ("const store = { load() {BODY} }", "ObjectMethod"),
        ] {
            assert_eq!(to_observations(&source_text.replace("BODY", &lines)), []);
            let long_text = source_text.replace("BODY", &format!("{lines}\n"));
            assert_eq!(to_observations(&long_text), [(name.to_owned(), 1)]);
        }
    }

    #[test]
    fn marks_the_fourth_level_once() {
        let three_levels = "if (a) {\nfor (const b of c) {\nwhile (d) {\nBODY\n}\n}\n}";
        assert_eq!(to_observations(&three_levels.replace("BODY", "run()")), []);
        for (statement, name) in [
            ("try { if (e) {} } catch {}", "TryStatement"),
            ("for (const e of f) {}", "ForOfStatement"),
            ("for (const e in f) {}", "ForInStatement"),
            ("do {} while (e)", "DoWhileStatement"),
            ("switch (e) {}", "SwitchStatement"),
        ] {
            assert_eq!(
                to_observations(&three_levels.replace("BODY", statement)),
                [(name.to_owned(), 4)]
            );
        }
    }

    #[test]
    fn nests_an_else_if_and_keeps_the_level_inside_a_function() {
        assert_eq!(
            to_observations("if (a) {\n} else if (b) {\n} else if (c) {\n} else if (d) {\n}"),
            [("IfStatement".to_owned(), 4)]
        );
        assert_eq!(
            to_observations("if (a) { if (b) { if (c) {\nrows.map(() => { if (d) {} })\n} } }"),
            [("IfStatement".to_owned(), 2)]
        );
    }
}
