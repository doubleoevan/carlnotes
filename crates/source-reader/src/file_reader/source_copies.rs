//! Reuse packed syntax across identical files in a single read. Link each copy against its own project.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::content_hash::ContentHash;
use crate::file_reading::{FileReading, LinkGroup};
use crate::language::{LanguageSupport, SyntaxLanguage};
use crate::packed_rows::RowList;
use crate::read_result::{PackageCallSite, SourceCandidate, SourceSymbol};

/// Distinguish grammars and declaration-only reads from regular reads.
pub(super) type Binding = (SyntaxLanguage, bool);

/// Hold pre-link facts without retaining a parser tree or depending on a file's directory.
struct SyntaxCopy {
    /// Restore imports before resolving their owners in each workspace.
    swift_imports: Option<Box<[String]>>,
    /// Retain declaration ranges in their packed form.
    symbols: RowList<SourceSymbol>,
    /// Select the linker that owns the packed names.
    group: LinkGroup,
    /// Keep the per-file portion of the shared name table.
    facts: Box<[u8]>,
    /// Preserve C#'s syntax-derived replacements for text signals.
    signals: Option<[Vec<usize>; 3]>,
    /// Rebind syntax hints to the current path.
    candidates: Vec<SourceCandidate>,
    /// Rebind imported package calls to the current path.
    calls: Vec<PackageCallSite>,
}

/// Bound the extra storage by bytes and count.
#[derive(Default)]
struct StoredCopies {
    /// Bind each entry to the grammar and the complete source hash.
    entries: HashMap<(Binding, ContentHash), SyntaxCopy>,
    /// Account for variable-size rows and packed bytes.
    bytes: usize,
}

/// Share only the facts of files whose links are resolved after every file has been read.
#[derive(Default)]
pub(super) struct SourceCopies(Mutex<StoredCopies>);

impl SourceCopies {
    /// Exclude templates, whose interpretation depends on their location and surrounding markup.
    pub(super) fn binding(
        support: LanguageSupport,
        path: &str,
        generator: bool,
        declarations: bool,
    ) -> Option<Binding> {
        let LanguageSupport::Syntax(language) = support else {
            return None;
        };
        let eligible = language.is_jvm()
            || matches!(
                language,
                SyntaxLanguage::Swift | SyntaxLanguage::CSharp | SyntaxLanguage::Php
            )
            || (language == SyntaxLanguage::Ruby && path.ends_with(".rb") && !generator);
        eligible.then_some((language, declarations))
    }

    /// Restore local observations while leaving project membership and imports to the linker.
    pub(super) fn apply(&self, key: Binding, file: &mut FileReading) -> bool {
        let Ok(copies) = self.0.lock() else {
            return false;
        };
        // Look up syntax only for the exact input and language.
        let Some(copy) = copies.entries.get(&(key, file.source_file.hash)) else {
            return false;
        };
        file.source_file.symbols = copy.symbols.clone();
        file.source_file.swift_imports.clone_from(&copy.swift_imports);
        file.keep_packed_facts(copy.group, copy.facts.clone());
        // Preserve the original map lines for all languages except C#.
        if let Some([routes, jobs, queries]) = &copy.signals {
            file.source_file.routes.clone_from(routes);
            file.source_file.jobs.clone_from(jobs);
            file.source_file.queries.clone_from(queries);
        }
        // Rewrite every location, including imported Swift calls.
        let path = &file.source_file.path;
        file.call_sites.package_call_sites.unpacked_rows = copy.calls.clone();
        for call in &mut file.call_sites.package_call_sites.unpacked_rows {
            call.file_path = path.as_str().into();
        }
        // Attach each local hint to its new source path.
        file.candidates = copy.candidates.clone();
        for candidate in &mut file.candidates {
            candidate.path = path.as_str().into();
        }
        true
    }

    /// Refuse incomplete inputs and hints containing evidence at another location.
    pub(super) fn remember(&self, key: Binding, file: &FileReading) {
        let Some(link) = &file.link_facts else {
            return;
        };
        // Skip reuse when the cache is unavailable.
        let Ok(mut copies) = self.0.lock() else {
            return;
        };
        let source = &file.source_file;
        let identity = (key, source.hash);
        if copies.entries.len() >= 512 || copies.entries.contains_key(&identity) {
            return;
        }
        // Bound each entry, including calls and observations.
        let calls = &file.call_sites.package_call_sites.unpacked_rows;
        if calls.len() > 128
            || !file.call_sites.incomplete_packages.is_empty()
            // Reject observations that carry another path.
            || file
                .candidates
                .iter()
                .any(|candidate| candidate.query_location.is_some() || *candidate.path != source.path)
        {
            return;
        }
        // Bound retained facts and allow space for the symbol ranges and operation text.
        let size = link.packed_facts.len() + source.bytes * 2 + (file.candidates.len() + calls.len()) * 1024;
        if copies.bytes + size > 16_000_000 {
            return;
        }
        // Recompute path-sensitive release checks for each file.
        let signals = (key.0 == SyntaxLanguage::CSharp)
            .then(|| [source.routes.clone(), source.jobs.clone(), source.queries.clone()]);
        let candidates = file
            .candidates
            .iter()
            .filter(|candidate| candidate.check_name != "release")
            .cloned()
            .collect();
        // Reserve the retained bytes before sharing this syntax.
        copies.bytes += size;
        copies.entries.insert(
            identity,
            SyntaxCopy {
                symbols: source.symbols.clone(),
                swift_imports: source.swift_imports.clone(),
                group: link.link_group,
                facts: link.packed_facts.clone(),
                signals,
                candidates,
                calls: calls.clone(),
            },
        );
    }
}
