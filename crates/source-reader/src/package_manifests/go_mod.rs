//! Reads what a `go.mod` and a `go.work` declare. Both hold one directive a line, or several in parentheses.

use crate::read_result::{GoReplace, GoRequire, PackageManifest};
use crate::repository_path::{join_path, to_folder};

/// Holds one directive of a Go manifest.
#[derive(Debug, Eq, PartialEq)]
struct GoDirective<'text> {
    /// Names the directive, such as `require`.
    verb: &'text str,
    /// Lists the directive's values without quotes.
    values: Vec<&'text str>,
    /// Holds the comment at the line's end.
    comment: &'text str,
    /// Holds the directive's line.
    line: usize,
}

/// Reads a `go.mod`.
pub fn read_go_mod(go_mod_path: &str, go_mod_text: &str) -> PackageManifest {
    let mut module_path = None;
    let mut go_version = None;
    let mut toolchain = None;
    let mut requires = Vec::new();
    let mut replaces = Vec::new();

    // read one directive at a time in file order
    for directive in list_directives(go_mod_text) {
        let first_value = directive.values.first().map(|value| (*value).to_owned());
        match directive.verb {
            "module" => module_path = first_value,
            "go" => go_version = first_value,
            "toolchain" => toolchain = first_value,
            "require" => requires.extend(to_go_require(&directive)),
            "replace" => replaces.extend(to_go_replace(&directive)),
            _ => {}
        }
    }
    PackageManifest::GoMod {
        path: go_mod_path.to_owned(),
        module_path,
        go_version,
        toolchain,
        requires,
        replaces,
    }
}

/// Reads a `go.work` with each module folder relative to the repository.
pub fn read_go_work(go_work_path: &str, go_work_text: &str) -> PackageManifest {
    let mut go_version = None;
    let mut toolchain = None;
    let mut uses = Vec::new();

    // read each directive that has a value
    for directive in list_directives(go_work_text) {
        let Some(first_value) = directive.values.first() else {
            continue;
        };
        match directive.verb {
            "go" => go_version = Some((*first_value).to_owned()),
            "toolchain" => toolchain = Some((*first_value).to_owned()),
            "use" => uses.extend(join_path(to_folder(go_work_path), first_value)),
            _ => {}
        }
    }
    PackageManifest::GoWork {
        path: go_work_path.to_owned(),
        go_version,
        toolchain,
        uses,
    }
}

/// Lists the local replacements of a Go manifest as a module path and a folder of the repository.
pub fn list_local_replacements(manifest_path: &str, manifest_text: &str) -> Vec<(String, String)> {
    list_directives(manifest_text)
        // keep each replacement by a folder of the repository and drop each replacement by another module
        .iter()
        .filter(|directive| directive.verb == "replace")
        .filter_map(to_go_replace)
        .filter(|replace| is_local_path(&replace.replacement))
        .filter_map(|replace| {
            Some((
                replace.package_name,
                join_path(to_folder(manifest_path), &replace.replacement)?,
            ))
        })
        .collect()
}

/// Says whether a replacement is a folder instead of another module.
fn is_local_path(replacement: &str) -> bool {
    matches!(replacement, "." | "..") || replacement.starts_with("./") || replacement.starts_with("../")
}

/// Reads a required module.
fn to_go_require(directive: &GoDirective<'_>) -> Option<GoRequire> {
    let [module_path, version] = directive.values.as_slice() else {
        return None;
    };
    Some(GoRequire {
        package_name: (*module_path).to_owned(),
        version: (*version).to_owned(),
        indirect: directive.comment == "indirect" || directive.comment.starts_with("indirect;"),
        line: directive.line,
    })
}

/// Reads a replaced module: `old [version] => new [version]`.
fn to_go_replace(directive: &GoDirective<'_>) -> Option<GoReplace> {
    let arrow_index = directive.values.iter().position(|value| *value == "=>")?;
    let (replaced_arguments, replacement_arguments) = directive.values.split_at(arrow_index);
    Some(GoReplace {
        package_name: (*replaced_arguments.first()?).to_owned(),
        version: replaced_arguments.get(1).map(|version| (*version).to_owned()),
        replacement: (*replacement_arguments.get(1)?).to_owned(),
        replacement_version: replacement_arguments.get(2).map(|version| (*version).to_owned()),
        line: directive.line,
    })
}

/// Splits a manifest into its directives.
fn list_directives(text: &str) -> Vec<GoDirective<'_>> {
    let mut directives = Vec::new();
    let mut open_verb = None;
    for (line_index, line_text) in text.lines().enumerate() {
        // split the code from the comment. a comment starts anywhere on a line
        let (code, comment) = line_text.split_once("//").unwrap_or((line_text, ""));
        let mut words = code.split_whitespace().peekable();
        if words.peek() == Some(&")") {
            open_verb = None;
            continue;
        }

        // take the verb of the open group or of the line. a line outside parentheses starts with its own verb
        let Some(verb) = open_verb.or_else(|| words.next()) else {
            continue;
        };
        if words.peek() == Some(&"(") {
            open_verb = Some(verb);
            continue;
        }

        // add a directive that has values. a value can be quoted
        let values: Vec<_> = words.map(|word| word.trim_matches(['"', '`'])).collect();
        if !values.is_empty() {
            directives.push(GoDirective {
                verb,
                values,
                comment: comment.trim(),
                line: line_index + 1,
            });
        }
    }
    directives
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Holds a manifest with every directive that the source reader follows.
    const GO_MOD: &str = "module example.com/freight // the api\n\ngo 1.24.0\ntoolchain go1.24.3\n\nrequire (\n\t\
                          github.com/go-chi/chi/v5 v5.1.0\n\tgolang.org/x/sys v0.1.0 // indirect\n)\n\nrequire \
                          \"github.com/lib/pq\" v1.10.9\n\nreplace example.com/shared => ../shared\n\nreplace (\n\t\
                          github.com/lib/pq v1.10.9 => github.com/acme/pq v1.0.0\n)\n";

    #[test]
    fn reads_a_module_manifest() {
        let PackageManifest::GoMod {
            module_path,
            go_version,
            toolchain,
            requires,
            replaces,
            ..
        } = read_go_mod("api/go.mod", GO_MOD)
        else {
            panic!("expected a go.mod");
        };

        // check the module, go and toolchain lines
        assert_eq!(module_path.as_deref(), Some("example.com/freight"));
        assert_eq!(go_version.as_deref(), Some("1.24.0"));
        assert_eq!(toolchain.as_deref(), Some("go1.24.3"));

        // check the required and the replaced modules
        assert_eq!(
            requires
                .iter()
                .map(|require| (
                    require.package_name.as_str(),
                    require.version.as_str(),
                    require.indirect,
                    require.line
                ))
                .collect::<Vec<_>>(),
            [
                ("github.com/go-chi/chi/v5", "v5.1.0", false, 7),
                ("golang.org/x/sys", "v0.1.0", true, 8),
                ("github.com/lib/pq", "v1.10.9", false, 11),
            ]
        );
        assert_eq!(
            replaces.iter().map(|replace| replace.line).collect::<Vec<_>>(),
            [13, 16]
        );
        assert_eq!(replaces[1].replacement_version.as_deref(), Some("v1.0.0"));
    }

    #[test]
    fn keeps_local_replacements_inside_the_repository() {
        assert_eq!(
            list_local_replacements("api/go.mod", GO_MOD),
            [("example.com/shared".to_owned(), "shared".to_owned())]
        );
        assert!(list_local_replacements("go.mod", GO_MOD).is_empty());
    }

    #[test]
    fn reads_a_workspace_manifest() {
        let PackageManifest::GoWork { uses, go_version, .. } =
            read_go_work("services/go.work", "go 1.24\n\nuse (\n\t./api\n\t../shared\n)\nuse .\n")
        else {
            panic!("expected a go.work");
        };

        // check that every folder is relative to the repository
        assert_eq!(uses, ["services/api", "shared", "services"]);
        assert_eq!(go_version.as_deref(), Some("1.24"));
    }
}
