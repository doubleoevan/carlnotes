//! Collect module-qualified calls from the prepared tree. The pipeline verifies which package exports each module.

use std::collections::HashSet;

use tree_sitter::Node;

use crate::file_reading::FileReading;
use crate::name_table::SharedNames;
use crate::read_result::{PackageCallSite, PackageCallSiteOptions, PackageEcosystem, SourceSymbol};
use crate::swift_syntax::swift_reader::SwiftReading;
use crate::syntax_tree::{SyntaxWalk, WalkStep, first_syntax_child, to_line, to_text};

/// Retain a bound on both candidate sites and symbol lookups for an untrusted source file.
const MAXIMUM_SWIFT_CALLS: usize = 4096;

/// Collect explicit imports and ignore names shadowed by declarations in the same file.
pub(super) fn record_calls(
    root: Node<'_>,
    text: &str,
    names: &SharedNames,
    reading: &SwiftReading,
    file: &mut FileReading,
) {
    let imports: HashSet<String> = {
        let table = names.lock_names();
        // Match the root module even on a selective import.
        reading
            .file_facts
            .imports
            .iter()
            .map(|import| table.text(import.name).split('.').next().unwrap_or_default().to_owned())
            .collect()
    };
    // Stop when the file names no package modules.
    if imports.is_empty() {
        return;
    }
    // Include unqualified uses of imported Swift types in local Skill matching.
    let mut modules: Vec<String> = imports.iter().filter(|name| !name.is_empty()).cloned().collect();
    modules.sort_unstable();
    file.source_file.swift_imports = Some(modules.into_boxed_slice());
    // Match call nodes only. Comments, strings and free names cannot supply a receiver.
    let mut sites = Vec::new();
    let mut remaining_symbols = 1_000_000usize;
    // Collect file declarations that can shadow an imported module.
    let local_names: HashSet<&str> = reading
        .symbols
        .iter()
        .filter(|symbol| symbol.container.is_none())
        .map(|symbol| &*symbol.name)
        .collect();
    // Inspect each node once.
    for step in SyntaxWalk::new(root) {
        let WalkStep::Enter(node) = step else {
            continue;
        };
        // Inspect calls only.
        if node.kind() != "call_expression" {
            continue;
        }
        let Some(callee) = first_syntax_child(node) else {
            continue;
        };
        // Bound even rejected paths, including the receivers of long call chains.
        if callee.end_byte() - callee.start_byte() > 512 {
            continue;
        }
        let qualified = to_text(callee, text);
        // Require a literal module path with no argument expressions.
        let Some((module, api)) = qualified.split_once('.') else {
            continue;
        };
        if !imports.contains(module) || api.len() > 256 || !api.split('.').all(is_name) {
            continue;
        }
        // Skip local declarations that shadow an import.
        if local_names.contains(module) || reading.local_receivers.contains(&callee.start_byte()) {
            continue;
        }
        // Count all symbol visits, including calls with no enclosing symbol.
        let Some(remaining) = remaining_symbols.checked_sub(reading.symbols.len()) else {
            mark_incomplete(file, &imports);
            break;
        };
        remaining_symbols = remaining;
        // Find the smallest symbol enclosing this call.
        let line = to_line(node);
        let Some(owner) = enclosing_symbol(&reading.symbols, line) else {
            continue;
        };
        // Keep the imported module separate from the later repository binding.
        let options = PackageCallSiteOptions {
            ecosystem: PackageEcosystem::Swift,
            package_name: module,
            file_path: &file.source_file.path,
            symbol_name: &owner.name,
            line,
            api,
        };
        sites.push(PackageCallSite::new(&options));
        if sites.len() >= MAXIMUM_SWIFT_CALLS {
            // Stop at the per-file call limit.
            mark_incomplete(file, &imports);
            break;
        }
    }
    file.call_sites.package_call_sites.unpacked_rows.extend(sites);
}

/// Mark every import when the walk stops before the remaining modules can be checked.
fn mark_incomplete(file: &mut FileReading, imports: &HashSet<String>) {
    for module in imports {
        file.call_sites
            .add_incomplete_package(PackageEcosystem::Swift, module, &file.source_file.path);
    }
}

/// Recognize only unescaped names whose receiver is explicit.
fn is_name(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|letter| letter.is_alphanumeric() || letter == '_')
}

/// Use the narrowest declaration at the call.
fn enclosing_symbol(symbols: &[SourceSymbol], line: usize) -> Option<&SourceSymbol> {
    let line = u32::try_from(line).ok()?;
    symbols
        .iter()
        .filter(|symbol| symbol.line <= line && line <= symbol.end_line)
        .min_by_key(|symbol| symbol.end_line - symbol.line)
}
