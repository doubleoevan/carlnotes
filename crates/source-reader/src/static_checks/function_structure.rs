//! Finds long functions and deeply nested statements. A pattern cannot count lines or nesting levels.

use std::collections::HashMap;

use serde::Deserialize;
use tree_sitter::{Language, Node};

use crate::language::SyntaxLanguage;
use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, parse_rule_file};
use crate::shared_text::SharedText;
use crate::static_checks::ParsedFile;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_end_line, to_line, to_tree};

/// Names the rule folder of each language that has the check.
const RULE_FOLDERS: [(SyntaxLanguage, &str); 11] = [
    (SyntaxLanguage::TypeScript, "typescript"),
    (SyntaxLanguage::Tsx, "typescript"),
    (SyntaxLanguage::JavaScript, "typescript"),
    (SyntaxLanguage::Go, "go"),
    (SyntaxLanguage::Python, "python"),
    (SyntaxLanguage::Rust, "rust"),
    (SyntaxLanguage::Java, "java"),
    (SyntaxLanguage::Kotlin, "kotlin"),
    (SyntaxLanguage::Php, "php"),
    (SyntaxLanguage::CSharp, "csharp"),
    (SyntaxLanguage::Ruby, "ruby"),
];

/// Holds the fewest bytes that a statement adds around the statement inside it, as `if(a)` does.
const SHORTEST_STATEMENT_BYTES: usize = 5;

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
    /// Says that only the statements inside a function count as nested. A Ruby file that lists routes nests its blocks
    /// outside every function.
    #[serde(default)]
    nests_only_in_functions: bool,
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

/// Holds a node whose children the walk reads.
#[derive(Clone, Copy)]
struct OpenNode<'tree> {
    /// Holds the node.
    node: Node<'tree>,
    /// Counts the nested statements around the children.
    nesting_depth: usize,
    /// Says whether a function holds the children.
    is_in_function: bool,
}

/// Holds one language's rule with its syntax by the numbers that the grammar gives the kinds. The check looks at every
/// node of a file, and a number is found faster than a kind's name.
struct LanguageStructure {
    /// Holds the rule.
    rule: FunctionStructureRule,
    /// Holds the role of each kind by the kind's number.
    syntax_roles: Vec<Option<SyntaxRole>>,
    /// Holds the parent kind under which a kind adds no nesting level.
    chain_parents: HashMap<u16, u16>,
}

/// Holds the check for every language that has it.
pub struct FunctionStructure {
    /// Holds the rule of each language. An inspection kind without the check has none.
    language_structures: HashMap<SyntaxLanguage, LanguageStructure>,
}

impl FunctionStructure {
    /// Loads the rules of an inspection kind's folder.
    pub fn load(rules_folder: &str) -> Result<Self, RuleError> {
        let mut language_structures = HashMap::new();
        for (syntax_language, language_folder) in RULE_FOLDERS {
            let rule_path = format!("{rules_folder}/{language_folder}/functionStructure.yml");

            // keep a rule for each of TypeScript, TSX and JavaScript, because their grammars give one kind different
            // numbers
            if let Some(structure_rule) = parse_rule_file(&rule_path)? {
                let language_structure = LanguageStructure::new(structure_rule, &syntax_language.to_parser_language());
                language_structures.insert(syntax_language, language_structure);
            }
        }
        Ok(Self { language_structures })
    }

    /// Lists a file's long functions and deeply nested statements.
    pub fn list_candidates(&self, path: &str, parsed_file: ParsedFile<'_>) -> Vec<SourceCandidate> {
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        self.language_structures
            .get(&parsed_file.language)
            .map(|language_structure| language_structure.list_candidates(path, root_node))
            .unwrap_or_default()
    }
}

impl LanguageStructure {
    /// Indexes a rule's syntax by the numbers of its kinds.
    fn new(rule: FunctionStructureRule, parser_language: &Language) -> Self {
        let to_kind_number = |kind_name: &str| parser_language.id_for_node_kind(kind_name, true);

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
        let mut syntax_roles = vec![None; parser_language.node_kind_count()];
        for (named_syntax, syntax_role) in functions.chain(nested_statements) {
            syntax_roles[usize::from(to_kind_number(&named_syntax.kind))] = Some(syntax_role);
        }

        // keep the parent that makes a statement continue a chain, as `else` does for an `if`
        let to_chain_parent = |named_syntax: &NamedSyntax| {
            let chain_parent = named_syntax.unless_parent.as_deref()?;
            Some((to_kind_number(&named_syntax.kind), to_kind_number(chain_parent)))
        };
        let chain_parents = rule.nested_statements.iter().filter_map(to_chain_parent).collect();
        Self {
            rule,
            syntax_roles,
            chain_parents,
        }
    }

    /// Lists the long functions and deeply nested statements of a tree.
    fn list_candidates(&self, path: &str, root_node: Node<'_>) -> Vec<SourceCandidate> {
        let mut candidates = Vec::new();
        let mut open_nodes: Vec<OpenNode<'_>> = Vec::new();

        // keep the depth of each open node
        let mut syntax_walk = SyntaxWalk::new(root_node);
        while let Some(walk_step) = syntax_walk.next() {
            let WalkStep::Enter(node) = walk_step else {
                open_nodes.pop();
                continue;
            };

            // start at the depth of the node around this one
            let outer_node = open_nodes.last().copied();
            let parent_node = outer_node.map(|outer_node| outer_node.node);
            let mut open_node = OpenNode {
                node,
                nesting_depth: outer_node.map_or(0, |outer_node| outer_node.nesting_depth),
                is_in_function: outer_node.is_some_and(|outer_node| outer_node.is_in_function),
            };

            // skip a node with no role, as most nodes are. skip its parts too if the node is too short for a candidate
            let Some(syntax_role) = self.syntax_roles.get(usize::from(node.kind_id())).copied().flatten() else {
                match self.can_hold_candidate(&open_node) {
                    true => open_nodes.push(open_node),
                    false => syntax_walk.skip_node(),
                }
                continue;
            };

            // a statement that continues a chain nests no deeper than the statement before it
            let chain_parent = self.chain_parents.get(&node.kind_id()).copied();
            let parent_kind = parent_node.map(|parent_node| parent_node.kind_id());
            let continues_chain = chain_parent.is_some() && chain_parent == parent_kind;
            let counts_nested_statements = open_node.is_in_function || !self.rule.nests_only_in_functions;
            let is_nested_statement =
                syntax_role == SyntaxRole::NestedStatement && !continues_chain && counts_nested_statements;
            open_node.nesting_depth += usize::from(is_nested_statement);
            open_node.is_in_function |= syntax_role == SyntaxRole::Function;

            // count the lines of a function and the nested statements around a statement
            let is_long_function =
                syntax_role == SyntaxRole::Function && to_end_line(node) - to_line(node) + 1 > self.rule.line_limit;
            let is_deeply_nested = is_nested_statement && open_node.nesting_depth == self.rule.nesting_limit;
            if is_long_function || is_deeply_nested {
                candidates.push(SourceCandidate {
                    path: path.into(),
                    line: to_line(node),
                    check_name: self.rule.check_name.as_str().into(),
                    check_observation: self.to_syntax_name(node, parent_node).as_deref().map(SharedText::from),
                    subject: self.rule.subject.as_str().into(),
                    query_location: None,
                    has_request_data: false,
                });
            }
            open_nodes.push(open_node);
        }
        candidates
    }

    /// Says whether a node is long enough for the statements that are missing up to the nesting limit, or for a function
    /// past the line limit.
    fn can_hold_candidate(&self, open_node: &OpenNode<'_>) -> bool {
        let missing_levels = self.rule.nesting_limit.saturating_sub(open_node.nesting_depth);
        let shortest_candidate = match missing_levels {
            0 => self.rule.line_limit,
            _ => (missing_levels * SHORTEST_STATEMENT_BYTES).min(self.rule.line_limit),
        };
        open_node.node.byte_range().len() >= shortest_candidate
    }

    /// Names a node by the first entry that fits it.
    fn to_syntax_name(&self, node: Node<'_>, parent_node: Option<Node<'_>>) -> Option<String> {
        let to_field_kind = |field_name| node.child_by_field_name(field_name).map(|field_node| field_node.kind());
        let (operator_kind, name_kind) = (to_field_kind("operator"), to_field_kind("name"));
        let parent_kind = parent_node.map(|parent_node| parent_node.kind());

        // take the first entry that fits. the entries are in order and a narrower entry comes first
        self.rule
            .functions
            .iter()
            .chain(&self.rule.nested_statements)
            // every condition that the entry names has to hold
            .find(|syntax_entry| {
                syntax_entry.kind == node.kind()
                    && (syntax_entry.parent.is_none() || syntax_entry.parent.as_deref() == parent_kind)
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
