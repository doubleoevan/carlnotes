//! Holds the rows of the .NET build files as the files write them: a project file, a file that projects import, a
//! `packages.config` and a solution.
//! `packages/contracts/sourceReaderManifests.ts` defines the same shapes.

use serde::Serialize;

/// Holds what a project file, a file that projects import or a `packages.config` declares. No property is resolved and
/// no condition is evaluated. A row holds its condition with those of the elements around it, joined by `And`. An empty
/// condition is one that the reader could not return.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetBuildFile {
    /// Holds the file's path.
    pub path: String,
    /// Names the SDK as written, such as `Microsoft.NET.Sdk.Web`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sdk: Option<String>,
    /// Lists the properties in file order.
    pub properties: Vec<DotnetProperty>,
    /// Lists the package items in file order.
    pub packages: Vec<DotnetPackage>,
    /// Holds the line at which the rows end too early, or nothing if the file was read to its end. The XML can be
    /// broken there, or the reader can be at one of its limits.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_unread_line: Option<usize>,
    /// Lists the parts of the selected build files that count for a project, in the order in which the build reads
    /// them. The project's own file is one of them. The list is empty for any other file.
    pub build_file_parts: Vec<DotnetBuildFilePart>,
    /// Lists the selected project files that a project references.
    pub project_paths: Vec<String>,
    /// Holds what only the resolver of the projects reads.
    #[serde(skip)]
    pub source_items: DotnetSourceItems,
}

/// Holds the lines of a build file that a build reads in one go. An import splits a file in two parts, because the
/// build reads the imported file between them.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetBuildFilePart {
    /// Holds the file's path.
    pub path: String,
    /// Holds the first line of the part, or nothing if the part starts with the file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_line: Option<usize>,
    /// Holds the last line of the part, or nothing if the part ends with the file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_line: Option<usize>,
}

/// Holds one property of a .NET build file.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetProperty {
    /// Names the property.
    pub name: String,
    /// Holds the value as written.
    pub value: String,
    /// Holds the condition that can leave the property out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
    /// Holds the property's line.
    pub line: usize,
}

/// Holds one package item of a .NET build file or one row of a `packages.config`.
#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetPackage {
    /// Says what the item is for.
    pub item_kind: DotnetPackageItemKind,
    /// Says what the item does with the package.
    pub action: DotnetItemAction,
    /// Names the package.
    pub package_name: String,
    /// Holds the version as written. A property such as `$(SerilogVersion)` stays a property. An empty text is a
    /// version that a condition of its own can leave out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Holds the version that a project sets in place of the central version.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version_override: Option<String>,
    /// Names the parts of the package that a project keeps to itself, such as `all`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_assets: Option<String>,
    /// Holds the condition that can leave the item out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
    /// Holds the item's line.
    pub line: usize,
}

/// Says what a package item is for.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DotnetPackageItemKind {
    /// Marks a package that a project uses.
    #[default]
    PackageReference,
    /// Marks a package that each project uses.
    GlobalPackageReference,
    /// Marks the version of a package that projects name with no version of their own.
    PackageVersion,
}

/// Says what an item of a .NET build file does.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DotnetItemAction {
    /// Marks an item that adds an entry.
    #[default]
    Include,
    /// Marks an item that changes an earlier entry.
    Update,
    /// Marks an item that removes an earlier entry.
    Remove,
}

/// Holds the items of a .NET build file that say which source files and which names a project has.
#[derive(Debug, Default, Eq, PartialEq)]
pub struct DotnetSourceItems {
    /// Lists the imported files in file order.
    pub imports: Vec<DotnetImport>,
    /// Lists the referenced projects as written.
    pub project_references: Vec<String>,
    /// Lists the source files that the file names, as written.
    pub compiled_sources: Vec<String>,
    /// Lists the usings that count in each source file of a project.
    pub usings: Vec<DotnetUsing>,
}

/// Holds one file that a .NET build file imports.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct DotnetImport {
    /// Holds the path as written.
    pub path: String,
    /// Counts the properties that the file sets before the import.
    pub property_count: usize,
    /// Holds the import's line.
    pub line: usize,
}

/// Holds one `<Using>` item of a .NET build file.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct DotnetUsing {
    /// Names the namespace or the type.
    pub full_name: String,
    /// Holds the name that the item gives a type.
    pub alias: Option<String>,
    /// Marks a using that brings in the members of a type.
    pub is_static: bool,
    /// Marks an item that takes a using away.
    pub is_removed: bool,
}

/// Holds the projects of a `.sln` or `.slnx` file.
#[derive(Debug, Default, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetSolution {
    /// Holds the file's path.
    pub path: String,
    /// Lists the paths of the solution's project files.
    pub project_paths: Vec<String>,
}
