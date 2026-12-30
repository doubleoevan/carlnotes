//! Runs the static checks of one inspection kind on a file.

pub mod changing_value;
pub mod function_structure;
pub mod syntax_rules;

use std::collections::HashSet;

use ast_grep_core::AstGrep;

use crate::language::SyntaxLanguage;
use crate::read_request::InspectionKind;
use crate::read_result::SourceCandidate;
use crate::rules::{RuleError, to_rules_folder};
use crate::static_checks::function_structure::FunctionStructure;
use crate::static_checks::syntax_rules::SyntaxRules;
use crate::syntax_tree::SyntaxDocument;
use crate::text_rules::TextRules;
use crate::text_rules::text_patterns::TextPatterns;

/// Holds every rule of one inspection kind.
pub struct StaticChecks {
    /// Holds the rules that read lines.
    text_rules: TextRules,
    /// Holds the rules that read syntax.
    syntax_rules: SyntaxRules,
    /// Holds the function size and nesting check.
    function_structure: FunctionStructure,
}

/// Holds a parsed file and its language.
#[derive(Clone, Copy)]
pub struct ParsedFile<'file> {
    /// Names the language.
    pub language: SyntaxLanguage,
    /// Holds the tree with the file's text.
    pub syntax_root: &'file AstGrep<SyntaxDocument>,
}

impl StaticChecks {
    /// Rerun the only path-dependent check for a linked file whose syntax was already read.
    pub fn add_release(&self, candidates: &mut Vec<SourceCandidate>, path: &str, source: &str) {
        let mut release = self.text_rules.list_candidates(path, source, Some("release"));
        if !release.is_empty() {
            release.append(candidates);
            release.sort_by_key(|candidate| candidate.line);
            // Keep one copy of a hint seen by both passes.
            let mut seen = HashSet::new();
            release.retain(|candidate| seen.insert(candidate.clone()));
            *candidates = release;
        }
    }

    /// Loads the rules of an inspection kind.
    pub fn load(inspection_kind: InspectionKind, text_patterns: &TextPatterns) -> Result<Self, RuleError> {
        let rules_folder = to_rules_folder(inspection_kind);
        Ok(Self {
            text_rules: TextRules::load(&format!("{rules_folder}/text"), text_patterns)?,
            syntax_rules: SyntaxRules::load(rules_folder)?,
            function_structure: FunctionStructure::load(rules_folder)?,
        })
    }

    /// Lists a file's candidates in line order, each distinct candidate once.
    pub fn list_candidates(
        &self,
        path: &str,
        source_text: &str,
        parsed_file: Option<ParsedFile<'_>>,
    ) -> Vec<SourceCandidate> {
        // take only the release check from the text of a language with its own walk. the walk supplies every other check
        let has_own_walk = parsed_file.is_some_and(|parsed_file| {
            let is_walked_language = matches!(
                parsed_file.language,
                SyntaxLanguage::Python
                    | SyntaxLanguage::Rust
                    | SyntaxLanguage::Php
                    | SyntaxLanguage::CSharp
                    | SyntaxLanguage::Ruby
                    | SyntaxLanguage::Swift
            );
            is_walked_language || parsed_file.language.is_jvm()
        });
        let only_check_name = has_own_walk.then_some("release");
        let mut candidates = self.text_rules.list_candidates(path, source_text, only_check_name);

        // add what the file's syntax shows
        if let Some(parsed_file) = parsed_file {
            // Prefer a worker dispatch's syntax evidence to the generic text match on the same line.
            let syntax_candidates = self.syntax_rules.list_candidates(path, parsed_file);
            let dispatch_lines: HashSet<_> = syntax_candidates
                .iter()
                .filter(|candidate| candidate.check_name == "workerQueue" && candidate.check_observation.is_some())
                .map(|candidate| candidate.line)
                .collect();
            // Keep ordinary registrations where the syntax rule had no evidence.
            if !dispatch_lines.is_empty() {
                candidates.retain(|candidate| {
                    candidate.check_name != "workerQueue" || !dispatch_lines.contains(&candidate.line)
                });
            }
            candidates.extend(syntax_candidates);
            candidates.extend(self.function_structure.list_candidates(path, parsed_file));
        }

        // sort the candidates by line. the sort keeps the rule order of one line
        candidates.sort_by_key(|candidate| candidate.line);

        // keep the first of equal candidates. a rule and its twin for another grammar can both match
        let mut listed_candidates = HashSet::with_capacity(candidates.len());
        candidates.retain(|candidate| listed_candidates.insert(candidate.clone()));
        candidates
    }
}
