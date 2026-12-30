//! Holds the result that the source reader writes on standard output.
//! `packages/contracts/sourceReader.ts` defines the same shapes.

pub mod build_files;
mod candidates;
pub mod gem_manifest;
mod listed_parts;
mod package_call_sites;
mod package_manifests;
mod row_packing;

use std::num::NonZeroU32;

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

pub use candidates::{QueryLocation, SourceCandidate, remove_repeated_candidates};
use listed_parts::{ListedReadingPart, ReadingPart};
pub use package_call_sites::{PackageCallSite, PackageCallSiteOptions, PackageEcosystem, to_calls_on_line};
pub use package_manifests::{
    ComposerManifest, ComposerRequirement, GoReplace, GoRequire, PackageDependencyDeclaration, PackageManifest,
};

use crate::content_hash::ContentHash;
use crate::file_reading::FileReading;
use crate::packed_readings::PackedReadings;
use crate::packed_rows::RowList;
use crate::read_request::CONTRACT_VERSION;
use crate::rules::RULES_VERSION;
use crate::shared_text::{SharedText, TextPool};

/// Holds everything that one read found.
#[derive(Debug, Default)]
pub struct ReadResult {
    /// Keep file-local hints separate from linked candidates.
    pub local_hints: Vec<(crate::read_request::InspectionKind, SourceCandidate)>,
    /// Lists the readings that are not packed, in path order. A reading sits in its own allocation, so sorting the list
    /// and joining the threads' lists move pointers.
    pub file_readings: Vec<Box<FileReading>>,
    /// Lists the packed readings, in path order. Each file with facts for the link has one.
    pub packed_readings: PackedReadings,
    /// Lists the packages whose calls in a file cannot all be listed.
    pub incomplete_packages: Vec<IncompletePackage>,
    /// Lists the files that could not be read.
    pub unread_paths: Vec<UnreadPath>,
    /// Holds the highest resident memory of this process.
    pub peak_resident_bytes: u64,
}

/// Writes the contract's lists straight from the files' readings. Each entry stays in memory once.
impl Serialize for ReadResult {
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        let to_list = |reading_part| ListedReadingPart {
            read_result: self,
            reading_part,
        };

        // write the versions, then each file's parts in path order
        let mut read_result_fields =
            serializer.serialize_struct("ReadResult", 9 + usize::from(!self.local_hints.is_empty()))?;
        read_result_fields.serialize_field("version", &CONTRACT_VERSION)?;
        read_result_fields.serialize_field("rulesVersion", &RULES_VERSION)?;
        read_result_fields.serialize_field("files", &to_list(ReadingPart::SourceFile))?;
        read_result_fields.serialize_field("candidates", &to_list(ReadingPart::Candidates))?;
        read_result_fields.serialize_field("packageCallSites", &to_list(ReadingPart::PackageCallSites))?;

        // Preserve the original result when no additional rules matched.
        if !self.local_hints.is_empty() {
            read_result_fields.serialize_field("localHints", &self.local_hints)?;
        }

        // write what the read found across files
        read_result_fields.serialize_field("incompletePackages", &self.incomplete_packages)?;
        read_result_fields.serialize_field("packageManifests", &to_list(ReadingPart::PackageManifest))?;
        read_result_fields.serialize_field("unreadPaths", &self.unread_paths)?;
        read_result_fields.serialize_field("peakResidentBytes", &self.peak_resident_bytes)?;
        read_result_fields.end()
    }
}

/// Holds the jobs that a file starts or handles by a key.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobsByKey {
    /// Record static registrations for the current selection only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub job_handlers: Vec<JobHandler>,
    /// Record submitted job key hashes for the current selection only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub submitted_jobs: Vec<String>,
}

/// Holds what a file sets for the queues, the retries and the deploys of the whole repository.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedControls {
    /// Lists a hash of each queue name that a queue depth check watches.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub watched_queues: Option<Vec<String>>,
    /// Lists the Performance subjects that a settings file controls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub performance_controls: Option<Vec<String>>,
}

/// Link a literal job key to its selected Python module.
#[derive(Clone, Debug, Serialize)]
pub struct JobHandler {
    /// Keep only the digest of the queue key.
    pub key: String,
    /// Identify the imported module.
    pub path: String,
    /// Mark a sibling that provides no other controls.
    pub exclusive: bool,
}

/// Preserve script evidence for entry reviews outside the repository map.
#[derive(Clone, Debug, Serialize)]
pub struct ScriptUses {
    /// List local modules whose values the file uses.
    pub helpers: Vec<String>,
    /// List helpers whose errors the file handles.
    pub handled: Vec<String>,
    /// Identify each top-level receiver and its statement's line range.
    pub receivers: Vec<(String, usize, usize)>,
}

/// Holds one read file's map entry.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    /// Holds the repository path.
    pub path: String,
    /// Holds the content's SHA-256 digest.
    pub hash: ContentHash,
    /// Counts the content's bytes.
    pub bytes: usize,
    /// Counts the content's lines.
    pub lines: usize,
    /// Names the file's language.
    pub language: SharedText,
    /// Lists the declared symbols in line order.
    pub symbols: RowList<SourceSymbol>,
    /// Lists the selected files that this file imports.
    pub references: Vec<SharedText>,
    /// Lists the imports that resolve to nothing known.
    pub unresolved: Vec<SharedText>,
    /// Lists the imports that a manifest or the platform accounts for.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub resolved_packages: Vec<SharedText>,
    /// Keep imported module names separate from discovery and resolved package calls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub swift_imports: Option<Box<[String]>>,
    /// Keep script facts separate from discovery calls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub script_uses: Option<Box<ScriptUses>>,
    /// Marks a Rust file that names a crate which no declaration accounts for, or that has code which this read does
    /// not see, such as the output of a build script.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub has_unknown_package_use: bool,
    /// Lists calls to symbols that other selected files declare.
    pub calls: Vec<SourceCall>,
    /// Holds the jobs that the file starts or handles by a key. Few files have one, so the lists stand apart.
    #[serde(flatten)]
    pub jobs_by_key: Option<Box<JobsByKey>>,
    /// Lists the lines that register a route.
    pub routes: Vec<usize>,
    /// Lists the lines that schedule or start a job.
    pub jobs: Vec<usize>,
    /// Lists the lines that run a query.
    pub queries: Vec<usize>,
    /// Holds what the file sets for the whole repository. Few files set anything.
    #[serde(flatten)]
    pub shared_controls: Option<Box<SharedControls>>,
}

impl SourceFile {
    /// Shares the symbols' names, the imports and the calls that other entries repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share the language that every file names
        text_pool.share(&mut self.language);
        self.symbols.unpacked_rows.shrink_to_fit();

        // share the symbols' names. the members of a type repeat its name, and many types declare the same methods
        for source_symbol in &mut self.symbols.unpacked_rows {
            text_pool.share(&mut source_symbol.name);
            if let Some(container_name) = &mut source_symbol.container {
                text_pool.share(container_name);
            }
        }

        // share the imports. many entries name the same files and packages
        let import_lists = [&mut self.references, &mut self.unresolved, &mut self.resolved_packages];
        for import_list in import_lists {
            import_list.shrink_to_fit();
            for imported_name in import_list {
                text_pool.share(imported_name);
            }
        }

        // share the names and paths that the calls repeat
        self.calls.shrink_to_fit();
        for source_call in &mut self.calls {
            text_pool.share(&mut source_call.name);
            text_pool.share(&mut source_call.path);
        }
    }
}

/// Holds one declared symbol and the lines that the symbol spans.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSymbol {
    /// Holds the declared name.
    pub name: SharedText,
    /// Says what the symbol is.
    pub kind: SymbolKind,
    /// Names the symbol that contains this symbol.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container: Option<SharedText>,
    /// Holds the first line of the comment or decorator that leads the declaration.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_line: Option<NonZeroU32>,
    /// Holds the declaration's first line.
    pub line: u32,
    /// Holds the declaration's last line.
    pub end_line: u32,
    /// Says whether other files can import the symbol.
    pub exported: bool,
}

#[cfg(test)]
impl SourceSymbol {
    /// Writes the symbol as its kind, its container, its name, its range and whether it is private. The range has the
    /// first line, the declaration's own line and the last line.
    pub fn describe_symbol(&self) -> String {
        let container_text = self.container.as_deref();
        let container_text = container_text.map_or_else(String::new, |container_name| format!("{container_name}."));
        let start_line = self.start_line.map_or(self.line, u32::from);

        // only a private symbol says so
        let privacy_text = if self.exported {
            ""
        } else {
            " private"
        };
        format!(
            "{:?} {container_text}{} {start_line}-{}-{}{privacy_text}",
            self.kind, self.name, self.line, self.end_line
        )
    }
}

/// Limits the name of a container. Each member of a class repeats it, so one long name could fill the whole result.
const MAXIMUM_CONTAINER_BYTES: usize = 128;

/// Names the symbol that contains another symbol, or nothing for a name past the limit.
pub fn to_container_text(container_name: Option<&str>) -> Option<SharedText> {
    let short_name = container_name.filter(|container_name| container_name.len() <= MAXIMUM_CONTAINER_BYTES);
    short_name.map(SharedText::from)
}

/// Keeps a symbol's start line only if the start line comes before the declaration's own line.
pub fn to_start_line(start_line: usize, line: usize) -> Option<NonZeroU32> {
    NonZeroU32::new(to_line_number(start_line)).filter(|_| start_line < line)
}

/// Returns a line as a symbol holds it. A read holds millions of symbols, so each line takes four bytes.
pub fn to_line_number(line: usize) -> u32 {
    u32::try_from(line).unwrap_or(u32::MAX)
}

/// Says what a declared symbol is, in every language.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SymbolKind {
    /// Marks a function.
    Function,
    /// Marks a function that belongs to a type or an object.
    Method,
    /// Marks a class.
    Class,
    /// Marks an interface.
    Interface,
    /// Marks a type alias.
    Type,
    /// Marks an enum.
    Enum,
    /// Marks a variable, a constant or a field.
    Variable,
    /// Marks a struct.
    Struct,
    /// Marks a trait.
    Trait,
    /// Marks a Rust `impl` block.
    Impl,
    /// Marks a Ruby module.
    Module,
}

/// Holds one call to a symbol that another selected file declares.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct SourceCall {
    /// Names the called symbol.
    pub name: SharedText,
    /// Holds the path of the file that the symbol is imported from.
    pub path: SharedText,
    /// Holds the call's line.
    pub line: usize,
}

/// Names a package whose calls in one file cannot all be listed.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncompletePackage {
    /// Names the registry.
    pub ecosystem: PackageEcosystem,
    /// Names the package.
    pub package_name: String,
    /// Holds the repository path of the file.
    pub file_path: String,
}

/// Names a file that could not be read and why.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct UnreadPath {
    /// Holds the repository path.
    pub path: String,
    /// Says why the file could not be read.
    pub reason: UnreadReason,
}

/// Says why one file has no map entry.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UnreadReason {
    /// Marks a file that passed its own parse time limit.
    ParseTimeLimit,
    /// Marks a file that stopped a rule or the parser.
    ParseFailure,
    /// Marks content that is not UTF-8 text.
    InvalidText,
    /// Marks a file that the stream cut short.
    TruncatedStream,
}
