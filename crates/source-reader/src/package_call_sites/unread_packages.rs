//! Finds the packages whose calls can be hidden in text that the grammar could not read.

use std::cmp::Reverse;
use std::collections::{BTreeSet, HashSet};
use std::ops::Range;

use tree_sitter::Node;

use crate::package_call_sites::imported_calls::{ImportedCall, ScriptSyntax};
use crate::package_call_sites::script_call_sites::to_specifier_package;
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_string_value};

/// Lists packages with a use in a statement that the grammar could not read, which can hide a call or an import.
pub fn list_unread_packages<'syntax>(
    script_syntax: &'syntax ScriptSyntax<'_, '_>,
    imported_calls: &[ImportedCall<'_, '_, '_>],
) -> BTreeSet<&'syntax str> {
    let mut package_names = BTreeSet::new();
    let unread_ranges = list_unread_ranges(script_syntax.root);
    if unread_ranges.is_empty() {
        return package_names;
    }

    // a listed call hides nothing
    let called_symbol_node_ids: HashSet<usize> = imported_calls
        .iter()
        .map(|imported_call| imported_call.symbol_node.id())
        .collect();

    // walk the nodes and the unread ranges together
    let mut next_ranges = unread_ranges.iter().peekable();
    for walk_step in SyntaxWalk::new(script_syntax.root) {
        let WalkStep::Enter(node) = walk_step else {
            continue;
        };

        // the ranges and the nodes are both in source order
        while next_ranges.next_if(|range| range.end <= node.start_byte()).is_some() {}
        let Some(unread_range) = next_ranges.peek() else {
            break;
        };

        // look at the names inside unread text alone. a type's name hides nothing
        let is_listed_or_type = called_symbol_node_ids.contains(&node.id()) || node.kind() == "type_identifier";
        if is_listed_or_type || !unread_range.contains(&node.start_byte()) {
            continue;
        }

        // a name can be a call to an import. a string after an import's keyword can be the import's specifier
        let bound_import = script_syntax
            .scopes
            .to_binding(node)
            .and_then(|binding| script_syntax.imports.to_import(binding));
        let specifier = match bound_import {
            Some((_, imported_name)) => Some(imported_name.specifier.as_str()),
            None if follows_import_keyword(node, script_syntax.source_text) => {
                to_string_value(node, script_syntax.source_text)
            }
            None => None,
        };
        package_names.extend(
            specifier
                .and_then(to_specifier_package)
                .map(|specifier_package| specifier_package.package_name),
        );
    }
    package_names
}

/// Says whether a node stands where an import writes its specifier.
fn follows_import_keyword(node: Node<'_>, source_text: &str) -> bool {
    let text_before = source_text.get(..node.start_byte()).unwrap_or_default().trim_end();
    ["from", "import"].iter().any(|keyword| text_before.ends_with(keyword))
}

/// Lists in source order the statements with text that the grammar could not read. The statements do not overlap.
pub fn list_unread_ranges(root_node: Node<'_>) -> Vec<Range<usize>> {
    let mut unread_ranges: Vec<Range<usize>> = Vec::new();
    if !root_node.has_error() {
        return unread_ranges;
    }
    let mut open_statements = Vec::new();
    for walk_step in SyntaxWalk::new(root_node) {
        match walk_step {
            WalkStep::Enter(node) if is_statement(node) => open_statements.push(node),
            WalkStep::Leave(node) if is_statement(node) => {
                open_statements.pop();
            }
            // unread text hides what its whole statement does. a type makes no call
            WalkStep::Enter(node) if node.is_error() => {
                let unread_node = open_statements.last().copied().unwrap_or(node);
                let is_type_declaration =
                    matches!(unread_node.kind(), "type_alias_declaration" | "interface_declaration");
                // list the range of the whole statement unless it declares a type
                if !is_type_declaration {
                    unread_ranges.push(unread_node.byte_range());
                }
            }
            _ => {}
        }
    }

    // a statement inside another unread statement adds nothing
    unread_ranges.sort_by_key(|range| (range.start, Reverse(range.end)));
    unread_ranges.dedup_by(|inner_range, outer_range| inner_range.start < outer_range.end);
    unread_ranges
}

/// Says whether a node is a statement, a declaration or a class member.
fn is_statement(node: Node<'_>) -> bool {
    ["_statement", "_declaration", "_definition"]
        .iter()
        .any(|suffix| node.kind().ends_with(suffix))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::package_call_sites::imported_calls::list_imported_calls;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Checks the lines of a file's listed calls and the packages with calls that the file can hide.
    fn assert_unread(source_text: &str, call_lines: &[usize], package_names: &[&str]) {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Tsx, PARSE_TIME_LIMIT).unwrap();
        let script_syntax = ScriptSyntax::read("src/read.tsx", source_text, to_tree(&syntax_root).root_node());
        let (imported_calls, _) = list_imported_calls(&script_syntax);

        // compare the call lines and the packages
        let found_call_lines: Vec<_> = imported_calls.iter().map(|imported_call| imported_call.line).collect();
        let unread_packages: Vec<_> = list_unread_packages(&script_syntax, &imported_calls)
            .into_iter()
            .collect();
        assert_eq!(found_call_lines, call_lines, "{source_text}");
        assert_eq!(unread_packages, package_names, "{source_text}");
    }

    #[test]
    fn finds_an_import_used_in_unread_text() {
        assert_unread(
            "import { page } from 'pages'\nimport { view } from '@org/lib/client'\npage()\nconst next = { view",
            &[3],
            &["@org/lib"],
        );

        // a tuple's optional member hides the call around it
        assert_unread(
            "import { signal } from 'pages'\nconst ready = signal<[string?]>('ready')\nsignal()",
            &[3],
            &["pages"],
        );
    }

    #[test]
    fn finds_an_import_that_the_error_swallowed() {
        assert_unread("import { page from 'pages'\npage()", &[], &["pages"]);
    }

    #[test]
    fn leaves_out_a_type_and_a_listed_call() {
        assert_unread("import { page } from 'pages'\ntype Rows = { in?: page.Rows }", &[], &[]);
        assert_unread(
            "import { page } from 'pages'\nfunction run(a: import('c').D[]) {\n page()\n}",
            &[3],
            &[],
        );
    }

    #[test]
    fn reads_a_file_with_an_error_at_its_root() {
        // read an array of an imported type in a type argument. the grammar cannot read this text
        let source_text =
            "import { table } from 'pages'\nconst rows = table({ a: json().$type<{ b: import('c').D[]\n e?: f }>() })";
        let syntax_root = parse_source(source_text, SyntaxLanguage::Tsx, PARSE_TIME_LIMIT).unwrap();
        assert!(to_tree(&syntax_root).root_node().is_error());
        assert_unread(source_text, &[], &["pages"]);
    }
}
