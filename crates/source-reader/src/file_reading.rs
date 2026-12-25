//! Holds what one file says: its map entry, its candidates, its package calls and what it declares as a manifest.

use std::collections::HashMap;
use std::sync::Arc;

use crate::package_call_sites::FileCallSites;
use crate::read_result::{PackageManifest, SourceCandidate, SourceFile, to_calls_on_line};
use crate::repository_map::go_file_names::GoFileNames;
use crate::rust_syntax::file_links::RustLinks;
use crate::shared_text::TextPool;
use crate::typed_languages::facts::FactId;

/// Holds what one file says.
#[derive(Debug, Default)]
pub struct FileReading {
    /// Holds the map entry.
    pub source_file: SourceFile,
    /// Keep row request facts through the framework join.
    pub page_requests: Option<Arc<crate::component_syntax::page_requests::PageRequests>>,
    /// Keep component links until the other files have been read.
    pub framework_links: Option<Box<crate::component_syntax::framework_links::FrameworkLinks>>,
    /// Lists the candidates in line order.
    pub candidates: Vec<SourceCandidate>,
    /// Holds the uses of imported packages.
    pub call_sites: FileCallSites,
    /// Holds the names that a Go file uses. The names link the file to other files once every file is read.
    pub go_names: Option<Box<GoFileNames>>,
    /// Holds what links a Rust file to the other files of its batch.
    pub rust_links: Option<Box<RustLinks>>,
    /// Holds a Java or Kotlin file's packed facts. The facts link the file to other files once every file is read.
    pub jvm_facts: Option<Box<[u8]>>,
    /// Holds the packed facts of a PHP file or a template, which link the file the same way.
    pub php_facts: Option<Box<[u8]>>,
    /// Holds a C# file's packed facts, which link the file the same way.
    pub csharp_facts: Option<Box<[u8]>>,
    /// Lists the names of the C# types that a page names, or nothing for any other file.
    pub page_type_names: Option<Box<[FactId]>>,
    /// Marks a file of another part of a split read. The link takes its declared names and the read returns nothing of
    /// it.
    pub has_declared_names_only: bool,
    /// Holds the file's own declarations if it is a manifest.
    pub package_manifest: Option<Box<PackageManifest>>,
}

/// Holds an operation that a rule of the Python or the Rust walker matched.
pub struct OperationCandidateOptions<'text> {
    /// Names the check.
    pub check_name: &'text str,
    /// Names the subject that the check belongs to.
    pub subject: &'text str,
    /// Names the file's language as the observation writes it.
    pub language_name: &'text str,
    /// Names the operation.
    pub operation_name: &'text str,
    /// Holds the operation's line.
    pub line: usize,
}

impl FileReading {
    /// Lists a candidate for an operation of the walked file, and the operation's line as the signal of its subject.
    pub fn add_operation_candidate(&mut self, options: &OperationCandidateOptions<'_>) {
        match options.subject {
            "databaseQueries" => self.source_file.queries.push(options.line),
            "capacityAndDeploys" => self.source_file.jobs.push(options.line),
            _ => {}
        }

        // name the language and the operation and nothing of the operation's arguments
        let check_observation = format!("{} {}", options.language_name, options.operation_name);
        self.candidates.push(SourceCandidate {
            path: self.source_file.path.as_str().into(),
            line: options.line,
            check_name: options.check_name.into(),
            check_observation: Some(check_observation.as_str().into()),
            subject: options.subject.into(),
            query_location: None,
            has_request_data: false,
        });
    }

    /// Ends the walk of a file: counts the calls on each call site's line and puts the file's lists in order.
    pub fn finish_walk(&mut self, call_counts: &HashMap<usize, usize>) {
        for call_site in &mut self.call_sites.package_call_sites {
            call_site.calls_on_line = to_calls_on_line(call_counts, call_site.line);
        }

        // keep each import once, in a stable order
        let source_file = &mut self.source_file;
        for import_list in [
            &mut source_file.references,
            &mut source_file.unresolved,
            &mut source_file.resolved_packages,
        ] {
            import_list.sort_unstable();
            import_list.dedup();
        }

        // keep each signal line once, whether the walk or the map's patterns found it
        for signal_lines in [&mut source_file.routes, &mut source_file.jobs, &mut source_file.queries] {
            signal_lines.sort_unstable();
            signal_lines.dedup();
        }
    }

    /// Reuse only identical, unresolved facts from this thread. All destinations stay file-specific.
    pub fn share_component_facts(&mut self, earlier: &Self) {
        if let (Some(links), Some(previous)) = (&mut self.framework_links, &earlier.framework_links) {
            links.share_names(previous);
        }
        if self.page_requests == earlier.page_requests {
            self.page_requests.clone_from(&earlier.page_requests);
        }
    }

    /// Shares the texts that the readings of other files repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share the texts of the file's map entry and of its candidates
        self.source_file.share_texts(text_pool);
        self.candidates.shrink_to_fit();
        for source_candidate in &mut self.candidates {
            source_candidate.share_texts(text_pool);
        }

        // share the texts of the file's package call sites
        self.call_sites.package_call_sites.shrink_to_fit();
        for package_call_site in &mut self.call_sites.package_call_sites {
            package_call_site.share_texts(text_pool);
        }

        // share a Go file's names and a Rust file's links. both link the file to the other files
        if let Some(go_names) = &mut self.go_names {
            go_names.share_texts(text_pool);
        }
        if let Some(rust_links) = &mut self.rust_links {
            rust_links.share_texts(text_pool);
        }
    }
}
