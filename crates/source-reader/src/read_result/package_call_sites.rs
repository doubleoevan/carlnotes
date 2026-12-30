//! Holds the uses of imported packages as the source reader writes them.

use std::collections::HashMap;

use serde::Serialize;

use crate::shared_text::{SharedText, TextPool};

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
    /// Marks a gem that a Ruby file uses by a constant or a method.
    Rubygems,
    /// Marks a Swift package that a Swift file uses by a module's name.
    Swift,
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
pub fn to_calls_on_line(call_counts: &HashMap<usize, usize>, call_line: usize) -> usize {
    call_counts.get(&call_line).copied().unwrap_or(1)
}

impl PackageCallSite {
    /// Returns one use of a package with no subpath, as the only call on its line.
    pub fn new(call_site_options: &PackageCallSiteOptions<'_>) -> Self {
        Self {
            // name the package and the file that uses it
            ecosystem: call_site_options.ecosystem,
            package_name: call_site_options.package_name.into(),
            subpath: None,
            file_path: call_site_options.file_path.into(),
            symbol_name: call_site_options.symbol_name.into(),
            // use the api once on the line
            line: call_site_options.line,
            api: call_site_options.api.into(),
            simple_fetch: false,
            calls_on_line: 1,
            additional_lines: Vec::new(),
        }
    }

    /// Shares the call site's texts, which other call sites mostly repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share every text of the call site
        let call_site_texts = [
            &mut self.package_name,
            &mut self.file_path,
            &mut self.symbol_name,
            &mut self.api,
        ];
        for call_site_text in call_site_texts.into_iter().chain(&mut self.subpath) {
            text_pool.share(call_site_text);
        }
    }
}
