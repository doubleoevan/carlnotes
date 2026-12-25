//! Holds the result that the source reader writes on standard output.
//! `packages/contracts/sourceReader.ts` defines the same shapes.

pub mod build_files;
mod candidates;
mod package_manifests;

use std::collections::HashMap;
use std::num::NonZeroU32;

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

pub use candidates::{QueryLocation, SourceCandidate, remove_repeated_candidates};
pub use package_manifests::{
    ComposerManifest, ComposerRequirement, GoReplace, GoRequire, PackageDependencyDeclaration, PackageManifest,
};

use crate::file_reading::FileReading;
use crate::read_request::CONTRACT_VERSION;
use crate::rules::RULES_VERSION;
use crate::shared_text::{SharedText, TextPool};

/// Holds everything that one read found.
#[derive(Debug, Default)]
pub struct ReadResult {
    /// Lists what each file had, in path order. A reading sits in its own allocation, so sorting the list and
    /// joining the threads' lists move pointers.
    pub file_readings: Vec<Box<FileReading>>,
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
        // write the versions, then each file's parts in path order
        let file_readings = &self.file_readings;
        let mut read_result_fields = serializer.serialize_struct("ReadResult", 9)?;
        read_result_fields.serialize_field("version", &CONTRACT_VERSION)?;
        read_result_fields.serialize_field("rulesVersion", &RULES_VERSION)?;
        read_result_fields.serialize_field(
            "files",
            &ListedItems(|| file_readings.iter().map(|file_reading| &file_reading.source_file)),
        )?;
        read_result_fields.serialize_field(
            "candidates",
            &ListedItems(|| file_readings.iter().flat_map(|file_reading| &file_reading.candidates)),
        )?;
        read_result_fields.serialize_field(
            "packageCallSites",
            &ListedItems(|| {
                file_readings
                    .iter()
                    .flat_map(|file_reading| &file_reading.call_sites.package_call_sites)
            }),
        )?;

        // write what the read found across files
        read_result_fields.serialize_field("incompletePackages", &self.incomplete_packages)?;
        read_result_fields.serialize_field(
            "packageManifests",
            &ListedItems(|| {
                file_readings
                    .iter()
                    .filter_map(|file_reading| file_reading.package_manifest.as_ref())
            }),
        )?;
        read_result_fields.serialize_field("unreadPaths", &self.unread_paths)?;
        read_result_fields.serialize_field("peakResidentBytes", &self.peak_resident_bytes)?;
        read_result_fields.end()
    }
}

/// Writes what a function lists as one list.
struct ListedItems<ListItems>(ListItems);

impl<ListItems, Items> Serialize for ListedItems<ListItems>
where
    ListItems: Fn() -> Items,
    Items: Iterator,
    Items::Item: Serialize,
{
    fn serialize<Output: Serializer>(&self, serializer: Output) -> Result<Output::Ok, Output::Error> {
        serializer.collect_seq((self.0)())
    }
}

/// Link a literal job key to its selected Python module.
#[derive(Debug, Serialize)]
pub struct JobHandler {
    /// Keep only the digest of the queue key.
    pub key: String,
    /// Identify the imported module.
    pub path: String,
    /// Mark a sibling that provides no other controls.
    pub exclusive: bool,
}

/// Holds one read file's map entry.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    /// Holds the repository path.
    pub path: String,
    /// Holds the content's SHA-256 digest.
    pub hash: String,
    /// Counts the content's bytes.
    pub bytes: usize,
    /// Counts the content's lines.
    pub lines: usize,
    /// Names the file's language.
    pub language: SharedText,
    /// Lists the declared symbols in line order.
    pub symbols: Vec<SourceSymbol>,
    /// Lists the selected files that this file imports.
    pub references: Vec<SharedText>,
    /// Lists the imports that resolve to nothing known.
    pub unresolved: Vec<SharedText>,
    /// Lists the imports that a manifest or the platform accounts for.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub resolved_packages: Vec<SharedText>,
    /// Marks a Rust file that names a crate which no declaration accounts for, or that has code which this read does
    /// not see, such as the output of a build script.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub has_unknown_package_use: bool,
    /// Lists calls to symbols that other selected files declare.
    pub calls: Vec<SourceCall>,
    /// Record static registrations for the current selection only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub job_handlers: Vec<JobHandler>,
    /// Record submitted job key hashes for the current selection only.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub submitted_jobs: Vec<String>,
    /// Lists the lines that register a route.
    pub routes: Vec<usize>,
    /// Lists the lines that schedule or start a job.
    pub jobs: Vec<usize>,
    /// Lists the lines that run a query.
    pub queries: Vec<usize>,
    /// Lists a hash of each queue name that a queue depth check watches.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub watched_queues: Option<Vec<String>>,
    /// Lists the Performance subjects that a settings file controls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub performance_controls: Option<Vec<String>>,
}

impl SourceFile {
    /// Shares the symbols' names, the imports and the calls that other entries repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share the language that every file names
        text_pool.share(&mut self.language);
        self.symbols.shrink_to_fit();

        // share the symbols' names. the members of a type repeat its name, and many types declare the same methods
        for source_symbol in &mut self.symbols {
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

/// Names the package registry that an import belongs to.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PackageEcosystem {
    /// Marks an npm package.
    Npm,
    /// Marks a Go module.
    Go,
    /// A Python distribution imported by its module name.
    Pypi,
    /// Marks a crate that a `Cargo.toml` declares.
    Cargo,
    /// Marks a Maven artifact that a Java or Kotlin file uses by a package name.
    Maven,
    /// Marks a Composer package that a PHP file uses by a class or a function.
    Composer,
    /// Marks a NuGet package that a C# file uses by a type or an extension method.
    #[serde(rename = "nuget")]
    NuGet,
}

/// Holds one use of an imported package.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageCallSite {
    /// Names the registry.
    pub ecosystem: PackageEcosystem,
    /// Names the package or a Go import's whole path.
    pub package_name: SharedText,
    /// Holds the imported path inside the package.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subpath: Option<SharedText>,
    /// Holds the repository path of the call.
    pub file_path: SharedText,
    /// Holds the local name that the call goes through.
    pub symbol_name: SharedText,
    /// Holds the line of the local name.
    pub line: usize,
    /// Names the package's own api.
    pub api: SharedText,
    /// Marks a fetch call that the platform's own fetch can replace.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub simple_fetch: bool,
    /// Counts the calls that start on the same line.
    pub calls_on_line: usize,
    /// Retain the original offset and line of every additional use in the file.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub additional_lines: Vec<(usize, usize)>,
}

/// Holds what every use of an imported package names.
pub struct PackageCallSiteOptions<'text> {
    /// Names the registry.
    pub ecosystem: PackageEcosystem,
    /// Names the package or a Go import's whole path.
    pub package_name: &'text str,
    /// Holds the repository path of the call.
    pub file_path: &'text str,
    /// Holds the local name that the call goes through.
    pub symbol_name: &'text str,
    /// Holds the line of the local name.
    pub line: usize,
    /// Names the package's own api.
    pub api: &'text str,
}

/// Counts the calls that start on a line. A line missing from the call counts holds one call.
pub fn to_calls_on_line(call_counts: &HashMap<usize, usize>, line: usize) -> usize {
    call_counts.get(&line).copied().unwrap_or(1)
}

impl PackageCallSite {
    /// Returns one use of a package with no subpath, as the only call on its line.
    pub fn new(options: &PackageCallSiteOptions<'_>) -> Self {
        Self {
            // name the package and the file that uses it
            ecosystem: options.ecosystem,
            package_name: options.package_name.into(),
            subpath: None,
            file_path: options.file_path.into(),
            symbol_name: options.symbol_name.into(),
            // use the api once on the line
            line: options.line,
            api: options.api.into(),
            simple_fetch: false,
            calls_on_line: 1,
            additional_lines: Vec::new(),
        }
    }

    /// Shares the call site's texts, which other call sites mostly repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share every text of the call site
        let texts = [
            &mut self.package_name,
            &mut self.file_path,
            &mut self.symbol_name,
            &mut self.api,
        ];
        for text in texts.into_iter().chain(&mut self.subpath) {
            text_pool.share(text);
        }
    }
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
