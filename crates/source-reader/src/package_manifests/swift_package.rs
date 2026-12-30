//! Reads a `Package.swift` without running it: what the package depends on, which products it offers and which
//! targets it builds. The manifest is Swift code. Constants, lists that grow with `append` or `+=`, `map` over a fixed
//! list, loops and small helpers are followed. Include both branches of an unknown condition.

mod manifest_code;
mod manifest_nodes;
mod manifest_values;
#[cfg(test)]
mod tests;

use crate::package_manifests::swift_package::manifest_code::ManifestCode;
use crate::package_manifests::swift_package::manifest_values::{ManifestCall, ManifestValue};
use crate::swift_syntax::parse_swift;
use crate::syntax_tree::to_tree;

/// Holds what a package says about itself.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftPackage {
    /// Holds the version of the first line, `// swift-tools-version:6.0`.
    pub tools_version: Option<String>,
    /// Holds the package's name.
    pub name: Option<String>,
    /// Lists the packages that it declares.
    pub dependencies: Vec<SwiftPackageDependency>,
    /// Lists the products that other packages can use.
    pub products: Vec<SwiftProduct>,
    /// Lists the targets. Each one is a module.
    pub targets: Vec<SwiftTarget>,
    /// Says whether a list holds something that only a run could tell.
    pub has_unknown_parts: bool,
}

/// Holds one declared package.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftPackageDependency {
    /// Says where the package comes from.
    pub source: SwiftPackageSource,
    /// Holds the versions that fit.
    pub requirement: SwiftRequirement,
    /// Holds the name that the manifest gives it.
    pub name: Option<String>,
    /// Counts the lines of the manifest from 1.
    pub line: u32,
}

/// Says where a package comes from.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SwiftPackageSource {
    /// A repository's address.
    Repository(String),
    /// A folder relative to the manifest's folder.
    Folder(String),
    /// A name in a package registry, such as `mona.LinkedList`.
    Registry(String),
}

/// Says which versions of a package fit.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SwiftRequirement {
    /// Everything below the next major version.
    UpToNextMajor(String),
    /// Everything below the next minor version.
    UpToNextMinor(String),
    /// One version.
    Exact(String),
    /// From the first version to the second one. The last field says whether the second one fits too.
    Range(String, String, bool),
    /// A branch, which has no version.
    Branch(String),
    /// A commit, which has no version.
    Revision(String),
    /// Nothing that the manifest's text tells.
    Unknown,
}

/// Holds one product.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftProduct {
    /// Holds the product's name, which is often not the name of its module.
    pub name: String,
    /// Holds the word that declares it: `library`, `executable` or `plugin`.
    pub kind: String,
    /// Lists its targets.
    pub targets: Vec<String>,
}

/// Holds one target.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftTarget {
    /// Holds the target's name.
    pub name: String,
    /// Holds the word that declares it: `target`, `executableTarget`, `testTarget`, `macro`, `plugin`,
    /// `systemLibrary` or `binaryTarget`.
    pub kind: String,
    /// Holds its folder relative to the manifest's folder, if the manifest names one.
    pub path: Option<String>,
    /// Lists the only files and folders below its folder that belong to it.
    pub sources: Vec<String>,
    /// Lists the files and folders below its folder that don't.
    pub exclude: Vec<String>,
    /// Lists what it builds on.
    pub dependencies: Vec<SwiftTargetDependency>,
}

/// Holds one thing that a target builds on.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwiftTargetDependency {
    /// Holds the name of a target or of a product.
    pub name: String,
    /// Holds the package of the product, if the manifest names it.
    pub package: Option<String>,
}

/// Reads a manifest. Returns nothing if the text creates no `Package`.
pub fn read_swift_package(source_text: &str) -> Option<SwiftPackage> {
    let syntax_root = parse_swift(source_text).ok()?;

    // follow the statements of the file and take the package that they leave
    let mut manifest_code = ManifestCode::new(source_text);
    manifest_code.run_file(to_tree(&syntax_root).root_node());
    let package_call = manifest_code.take_package()?;

    let mut swift_package = SwiftPackage {
        tools_version: read_tools_version(source_text),
        name: package_call.text("name"),
        has_unknown_parts: manifest_code.has_unknown_parts(),
        ..SwiftPackage::default()
    };

    // read the three lists that say what the package holds
    for (list_name, value) in package_call.labeled_values() {
        if !matches!(list_name, "dependencies" | "products" | "targets") {
            continue;
        }

        // leave out an item that is no call, such as a name that the manifest does not explain
        for list_item in value.list_items() {
            let ManifestValue::Call(call) = list_item else {
                swift_package.has_unknown_parts |= matches!(list_item, ManifestValue::Unknown);
                continue;
            };

            // keep the part, and say so if only a run could tell its name
            swift_package.has_unknown_parts |= has_unknown_name(call);
            match list_name {
                "dependencies" => swift_package.dependencies.extend(to_package_dependency(call)),
                "products" => swift_package.products.extend(to_product(call)),
                _ => swift_package.targets.extend(to_target(call)),
            }
        }
    }

    // a target can stand in both sides of a condition
    keep_first_of_each_name(&mut swift_package);
    Some(swift_package)
}

/// Says whether only a run could tell the name or the place of a declared part.
fn has_unknown_name(call: &ManifestCall) -> bool {
    ["name", "url", "path", "id"]
        .into_iter()
        .filter_map(|label| call.value(label))
        .any(|value| matches!(value, ManifestValue::Unknown))
}

/// Reads the version of the comment that every manifest starts with.
fn read_tools_version(source_text: &str) -> Option<String> {
    let version_line = source_text.lines().take(20).find(|line| {
        line.trim_start().starts_with("//") && line.to_ascii_lowercase().contains("swift-tools-version")
    })?;

    // take the digits and dots behind the colon
    let version_start = version_line
        .find(':')
        .map_or(version_line.len(), |colon_index| colon_index + 1);

    // read nothing for a comment that names no version
    let version_text: String = version_line[version_start..]
        .trim_start()
        .chars()
        .take_while(|character| character.is_ascii_digit() || *character == '.')
        .collect();
    (!version_text.is_empty()).then_some(version_text)
}

/// Keeps the first product and the first target of each name.
fn keep_first_of_each_name(swift_package: &mut SwiftPackage) {
    let mut seen_products = std::collections::HashSet::new();
    swift_package
        .products
        .retain(|product| seen_products.insert((product.kind.clone(), product.name.clone())));

    // a target has its name alone, whatever its kind is
    let mut seen_targets = std::collections::HashSet::new();
    swift_package
        .targets
        .retain(|target| seen_targets.insert(target.name.clone()));
}

/// Reads a `.package(…)`.
fn to_package_dependency(call: &ManifestCall) -> Option<SwiftPackageDependency> {
    if !call.name.eq_ignore_ascii_case("package") {
        return None;
    }

    // tell a repository, a folder and a registry apart by the label
    let source = call
        .text("url")
        .map(SwiftPackageSource::Repository)
        .or_else(|| call.text("path").map(SwiftPackageSource::Folder))
        .or_else(|| call.text("id").map(SwiftPackageSource::Registry))?;

    // a folder has no versions
    let requirement = match source {
        SwiftPackageSource::Folder(_) => SwiftRequirement::Unknown,
        _ => to_requirement(call),
    };
    Some(SwiftPackageDependency {
        source,
        requirement,
        name: call.text("name"),
        line: call.line,
    })
}

/// Read the supported version requirements of a SwiftPM dependency.
fn to_requirement(call: &ManifestCall) -> SwiftRequirement {
    for (label, value) in call.arguments() {
        // the forms with a label: `from: "1.0.0"`, `exact: "1.0.0"`, `branch: "main"`, `revision: "…"`
        if let Some(text) = value.to_version_text() {
            match label {
                Some("from") => return SwiftRequirement::UpToNextMajor(text),
                Some("exact") => return SwiftRequirement::Exact(text),
                Some("branch") => return SwiftRequirement::Branch(text),
                Some("revision") => return SwiftRequirement::Revision(text),
                Some("majorVersion") => return SwiftRequirement::UpToNextMajor(format!("{text}.0.0")),
                _ => continue,
            }
        }
        match value {
            // a range of two versions
            ManifestValue::Range(lower_bound, upper_bound, is_closed) => {
                if let (Some(lower_text), Some(upper_text)) =
                    (lower_bound.to_version_text(), upper_bound.to_version_text())
                {
                    return SwiftRequirement::Range(lower_text, upper_text, *is_closed);
                }
            }
            // the forms with a word: `.upToNextMinor(from: "1.0.0")`, `.exact("1.0.0")`, `.branch("main")`
            ManifestValue::Call(requirement_call) if label.is_none() => {
                let Some(text) = requirement_call
                    .arguments()
                    .find_map(|(_, value)| value.to_version_text())
                else {
                    continue;
                };
                match requirement_call.name.as_str() {
                    "upToNextMajor" => return SwiftRequirement::UpToNextMajor(text),
                    "upToNextMinor" => return SwiftRequirement::UpToNextMinor(text),
                    "exact" | "exactItem" => return SwiftRequirement::Exact(text),
                    "branch" | "branchItem" => return SwiftRequirement::Branch(text),
                    "revision" | "revisionItem" => return SwiftRequirement::Revision(text),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    SwiftRequirement::Unknown
}

/// Reads a `.library(…)`, an `.executable(…)` or a `.plugin(…)`.
fn to_product(call: &ManifestCall) -> Option<SwiftProduct> {
    if !matches!(
        call.name.as_str(),
        "library" | "executable" | "plugin" | "iOSApplication"
    ) {
        return None;
    }
    Some(SwiftProduct {
        name: call.text("name")?,
        kind: call.name.clone(),
        targets: call.texts("targets"),
    })
}

/// Reads a target. The first tools versions wrote `Target(…)`.
fn to_target(call: &ManifestCall) -> Option<SwiftTarget> {
    let kind = match call.name.as_str() {
        "Target" => "target",
        "target" | "executableTarget" | "testTarget" | "macro" | "plugin" | "systemLibrary" | "binaryTarget" => {
            &call.name
        }
        _ => return None,
    };

    // join what the target builds on
    let mut dependencies: Vec<SwiftTargetDependency> = Vec::new();
    let listed_values = call
        .value("dependencies")
        .into_iter()
        .flat_map(ManifestValue::list_items);
    for dependency in listed_values.filter_map(to_target_dependency) {
        // one name in the manifest can stand for a text and for a dependency with that text
        let known_dependency = dependencies
            .iter_mut()
            .find(|known_dependency| known_dependency.name == dependency.name);
        let Some(known_dependency) = known_dependency else {
            dependencies.push(dependency);
            continue;
        };

        // keep the package that either of them names
        known_dependency.package = known_dependency.package.take().or(dependency.package);
    }

    // take the folder and the files that the manifest names
    Some(SwiftTarget {
        name: call.text("name")?,
        kind: kind.to_owned(),
        path: call.text("path"),
        sources: call.texts("sources"),
        exclude: call.texts("exclude"),
        dependencies,
    })
}

/// Reads one dependency of a target: a text, `.product(name:package:)`, `.target(name:)` or `.byName(name:)`.
fn to_target_dependency(value: &ManifestValue) -> Option<SwiftTargetDependency> {
    match value {
        ManifestValue::Text(name) => Some(SwiftTargetDependency {
            name: name.clone(),
            package: None,
        }),
        ManifestValue::Call(call) => {
            // look for the first text with no label
            let first_text = || {
                call.arguments()
                    .filter(|(label, _)| label.is_none())
                    .find_map(|(_, value)| value.to_text())
            };

            // the name can stand with its label or without it
            Some(SwiftTargetDependency {
                name: call.text("name").or_else(first_text)?,
                package: call.text("package"),
            })
        }
        _ => None,
    }
}
