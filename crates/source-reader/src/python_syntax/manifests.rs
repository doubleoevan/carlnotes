//! Locate direct dependency declarations without executing configuration.

use crate::read_result::{PackageDependencyDeclaration, PackageManifest};
use crate::repository_path::{to_file_name, to_folder};

/// Index original declaration lines for validated Python metadata.
pub fn python_manifest(path: &str, source: &str) -> Option<PackageManifest> {
    let filename = to_file_name(path);
    let requirements = (filename.starts_with("requirements") || to_file_name(to_folder(path)) == "requirements")
        && (filename.ends_with(".txt") || filename.ends_with(".in"));
    if !requirements && filename != "pyproject.toml" && filename != "Pipfile" {
        return None;
    }
    // Track the current declaration table.
    let mut group = if requirements {
        "requirements"
    } else {
        ""
    };
    let mut requires = Vec::new();
    let mut array_group: Option<String> = None;
    // Skip comments and options before locating requirements.
    for (index, line) in source.lines().enumerate() {
        let line = line.trim();
        if !requirements && line.starts_with('[') {
            group = line.split('#').next().unwrap_or("").trim().trim_matches(['[', ']']);
            array_group = None;
            continue;
        }
        // Discard options and comments before parsing names.
        if line.starts_with(['#', '-']) || line.is_empty() {
            continue;
        }
        // Skip bare archives and VCS URLs before the scheme can become a distribution name.
        if requirements
            && line
                .split_once("://")
                .is_some_and(|(prefix, _)| !prefix.contains(['@', ' ', '\t']))
        {
            continue;
        }
        // Capture the source line before removing markers or extras from a declaration.
        let mut record = |value: &str, declaration_group: &str| {
            let name = value
                .split(|character: char| !character.is_ascii_alphanumeric() && !matches!(character, '-' | '_' | '.'))
                .next()
                .unwrap_or("");
            // Omit empty and interpreter-only constraints.
            if !name.is_empty() && name != "python" && name.len() <= 200 {
                requires.push(PackageDependencyDeclaration {
                    package_name: name.to_owned(),
                    group: declaration_group.to_owned(),
                    line: index + 1,
                });
            }
        };
        // Treat requirements as one declaration per line, including commas in version ranges.
        if requirements {
            record(line, group);
        } else if let Some(active) = array_group.as_deref() {
            if !read_dependency_array(line, |name| record(name, active)) {
                array_group = None;
            }
        } else if let Some((key, value)) = line.split_once('=') {
            let key = key.trim().trim_matches(['\'', '"']);
            // Read table keys only. Fields inside the value are options for that distribution.
            if matches!(
                group,
                "packages" | "dev-packages" | "tool.poetry.dependencies" | "tool.poetry.dev-dependencies"
            ) || (group.starts_with("tool.poetry.group.") && group.ends_with(".dependencies"))
            {
                record(key, group);
            } else if is_dependency_array(group, key)
                && let Some(items) = value.trim_start().strip_prefix('[')
            {
                // Bind a repeated package to its own extra or development group across continuation lines.
                let qualified = match group {
                    "project" | "tool.uv" => group.to_owned(),
                    _ => format!("{group}.{key}"),
                };
                if read_dependency_array(items, |name| record(name, &qualified)) {
                    array_group = Some(qualified);
                }
            }
        }
    }
    Some(PackageManifest::Python {
        path: path.to_owned(),
        requires,
    })
}

/// Distinguish dependency arrays from classifiers, keywords and other multiline values.
fn is_dependency_array(group: &str, key: &str) -> bool {
    match group {
        "project" => key == "dependencies",
        "tool.uv" => key == "dev-dependencies",
        "project.optional-dependencies" | "dependency-groups" | "tool.pdm.dev-dependencies" => true,
        _ => false,
    }
}

/// Read quoted items and return whether the next line continues this array.
fn read_dependency_array(line: &str, mut record: impl FnMut(&str)) -> bool {
    let mut quote = None;
    let mut escaped = false;
    let mut item_start = true;
    for (offset, character) in line.char_indices() {
        // Ignore brackets, comments and commas inside package extras and version constraints.
        if let Some(delimiter) = quote {
            if !escaped && character == delimiter {
                quote = None;
            }
            escaped = !escaped && delimiter == '"' && character == '\\';
            continue;
        }
        // Skip group includes and keep only strings at the start of a new item.
        match character {
            '#' => break,
            ']' => return false,
            ',' => item_start = true,
            '"' | '\'' => {
                // Both opening quote characters occupy one byte.
                if item_start {
                    record(&line[offset + 1..]);
                }
                quote = Some(character);
                item_start = false;
            }
            _ if !character.is_whitespace() => item_start = false,
            _ => {}
        }
    }
    true
}
