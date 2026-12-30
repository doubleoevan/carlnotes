//! Reads TypeScript and JavaScript files, and the scripts of Vue and Svelte components.

use std::collections::HashSet;
use std::rc::Rc;
use std::time::Instant;

use ast_grep_core::AstGrep;

use super::FileReader;
use super::script_uses::script_uses;
use crate::component_syntax::component_script::ComponentScript;
use crate::component_syntax::framework_links::read_links;
use crate::component_syntax::imported_tags::list_imported_tags;
use crate::component_syntax::page_requests::read_requests;
use crate::component_syntax::reactive_symbols::add_reactive_symbols;
use crate::component_syntax::security_checks::path_is_framework_script;
use crate::file_reading::FileReading;
use crate::language::SyntaxLanguage;
use crate::package_call_sites::imported_calls::{ScriptSyntax, list_imported_calls};
use crate::package_call_sites::script_call_sites::{add_tag_call_sites, list_script_call_sites};
use crate::read_request::InspectionKind;
use crate::read_result::{SourceCandidate, UnreadReason};
use crate::repository_map::file_imports::{add_calls, add_imports, add_tag_calls};
use crate::repository_map::script_symbols::list_script_symbols;
use crate::static_checks::ParsedFile;
use crate::syntax_tree::{PARSE_TIME_LIMIT, SyntaxDocument, parse_file, parse_source, to_tree};

impl FileReader {
    /// Reads a TypeScript or JavaScript file's symbols, imports and calls.
    pub(super) fn read_script(
        &self,
        source_text: &str,
        parsed_file: ParsedFile<'_>,
        component_script: Option<&ComponentScript>,
        file_reading: &mut FileReading,
    ) {
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        let file_path = file_reading.source_file.path.clone();
        let script_syntax = ScriptSyntax::read(&file_path, source_text, root_node);
        let (imported_calls, call_counts) = list_imported_calls(&script_syntax);
        file_reading.source_file.symbols = list_script_symbols(root_node, source_text).into();

        // list the calls to other files and to packages
        let imported_files = add_imports(
            &mut file_reading.source_file,
            &script_syntax.imports.specifiers,
            &self.import_resolver,
        );
        add_calls(&mut file_reading.source_file, &imported_calls, &imported_files);
        // Keep review evidence out of discovery and candidate selection.
        if self.inspection_kind == InspectionKind::Upgrades {
            file_reading.source_file.script_uses = script_uses(&script_syntax, &imported_files);
        }
        if self.should_read_packages {
            file_reading.call_sites = list_script_call_sites(&script_syntax, &imported_calls, &call_counts);
        }

        read_links(
            &script_syntax,
            component_script,
            &self.import_resolver,
            file_reading,
            self.should_read_packages,
        );

        if self.inspection_kind == InspectionKind::Performance
            && (component_script.is_some() || path_is_framework_script(&file_path, &self.import_resolver))
        {
            read_requests(root_node, source_text, component_script, file_reading);
        }
        // a tag of a component's template uses the import that has its name
        if let Some(component_script) = component_script {
            let imported_tags = list_imported_tags(&script_syntax, component_script);
            add_reactive_symbols(
                root_node,
                source_text,
                &mut file_reading.source_file.symbols.unpacked_rows,
            );
            component_script.finish_symbols(&file_path, &mut file_reading.source_file.symbols.unpacked_rows);
            add_tag_calls(&mut file_reading.source_file, &imported_tags, &imported_files);
            if self.should_read_packages {
                add_tag_call_sites(
                    &mut file_reading.call_sites,
                    &imported_tags,
                    &imported_files,
                    &file_path,
                );
            }
        }
    }
}

/// Parses the script of a component, or its scripts alone if an expression of the template breaks the tree.
pub(super) fn parse_component(
    component_script: &mut ComponentScript,
    script_language: SyntaxLanguage,
) -> Result<Rc<AstGrep<SyntaxDocument>>, UnreadReason> {
    // Give one file a single time allowance across both parses.
    let started_at = Instant::now();
    let syntax_root = parse_file(&component_script.code, script_language)?;

    // parse the scripts alone if an expression of the template breaks the tree
    if to_tree(&syntax_root).root_node().has_error()
        && !component_script.script_blocks.is_empty()
        && let Some(script_code) = component_script.scripts_only()
        && script_code != component_script.code
    {
        // Prefer a clean script tree over a recovered tree that loses a declaration.
        let time_left = PARSE_TIME_LIMIT.saturating_sub(started_at.elapsed());
        let script_tree = parse_source(&script_code, script_language, time_left)?;
        if !to_tree(&script_tree).root_node().has_error() {
            component_script.code = script_code;
            return Ok(Rc::new(script_tree));
        }
    }

    // keep the first tree in every other case
    Ok(syntax_root)
}

/// Drops the function structure candidates of a component that start outside its scripts.
pub(super) fn keep_script_candidates(
    source_candidates: &mut Vec<SourceCandidate>,
    component_script: &ComponentScript,
    code_text: &str,
) {
    // Exclude functions synthesized for template events and loop scopes.
    let mut script_lines = HashSet::new();
    let mut first_line = 1;
    let mut previous_end = 0;
    for script_block in &component_script.script_blocks {
        first_line += code_text.as_bytes()[previous_end..script_block.start]
            .iter()
            .filter(|source_byte| **source_byte == b'\n')
            .count();
        // Count the lines inside this script block.
        let last_line = first_line
            + code_text.as_bytes()[script_block.clone()]
                .iter()
                .filter(|source_byte| **source_byte == b'\n')
                .count();
        // Keep only functions that begin inside a script.
        script_lines.extend(first_line..=last_line);
        previous_end = script_block.end;
        first_line = last_line;
    }
    source_candidates.retain(|source_candidate| {
        source_candidate.check_name != "functionStructure" || script_lines.contains(&source_candidate.line)
    });
}
