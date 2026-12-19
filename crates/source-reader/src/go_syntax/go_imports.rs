//! Lists a Go file's imports and the name that each import goes by.

use tree_sitter::Node;

use crate::syntax_tree::{SyntaxWalk, WalkStep, to_string_value, to_text};

/// Holds one import of a file.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GoImportSpec {
    /// Holds the imported path.
    pub import_path: String,
    /// Says which name the file gives the import.
    pub name: GoImportName,
}

/// Says how a file names an import.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GoImportName {
    /// Uses the name that the package gives itself.
    Package,
    /// Uses a name of the file's own.
    Alias(String),
    /// Puts the package's names among the file's own, as `import .` does.
    Dot,
    /// Runs the package and uses no name, as `import _` does.
    Blank,
}

/// Names the package that a file belongs to.
pub fn to_package_name<'text>(root_node: Node<'_>, source_text: &'text str) -> Option<&'text str> {
    let mut cursor = root_node.walk();
    root_node
        .children(&mut cursor)
        .find(|node| node.kind() == "package_clause")
        .and_then(|clause_node| clause_node.named_child(0))
        .map(|name_node| to_text(name_node, source_text))
}

/// Lists a file's imports in source order.
pub fn list_go_imports(root_node: Node<'_>, source_text: &str) -> Vec<GoImportSpec> {
    let mut cursor = root_node.walk();
    root_node
        .children(&mut cursor)
        .filter(|node| node.kind() == "import_declaration")
        .flat_map(SyntaxWalk::new)
        .filter_map(|walk_step| match walk_step {
            WalkStep::Enter(node) if node.kind() == "import_spec" => to_import_spec(node, source_text),
            _ => None,
        })
        .collect()
}

/// Reads one import.
fn to_import_spec(node: Node<'_>, source_text: &str) -> Option<GoImportSpec> {
    let import_path = to_string_value(node.child_by_field_name("path")?, source_text)?;
    let import_name = match node.child_by_field_name("name") {
        None => GoImportName::Package,
        Some(name_node) => match to_text(name_node, source_text) {
            "." => GoImportName::Dot,
            "_" => GoImportName::Blank,
            alias => GoImportName::Alias(alias.to_owned()),
        },
    };
    Some(GoImportSpec {
        import_path: import_path.to_owned(),
        name: import_name,
    })
}

/// Returns the name that goimports assumes a package gives itself.
pub fn to_assumed_package_name(import_path: &str) -> &str {
    // take the path's last part that is not a major version
    let mut path_parts = import_path.rsplit('/');
    let last_part = path_parts.next().unwrap_or(import_path);
    let name_part = if is_major_version(last_part) {
        path_parts.next().unwrap_or(last_part)
    } else {
        last_part
    };

    // drop a `go-` prefix and end at the first character that a name cannot hold. `stripe-go` becomes `stripe`
    let name_part = name_part.strip_prefix("go-").unwrap_or(name_part);
    let name_end = name_part
        .find(|character: char| !character.is_alphanumeric() && character != '_')
        .unwrap_or(name_part.len());
    &name_part[..name_end]
}

/// Says whether a part of a path is a major version, such as `v5`.
fn is_major_version(path_part: &str) -> bool {
    path_part
        .strip_prefix('v')
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    #[test]
    fn reads_every_form_of_import() {
        let source_text = "// the gateway\npackage gateway\nimport \"fmt\"\nimport (\n\tmux \"github.com/go-chi/chi/v5\"\n\
                           \t_ \"github.com/lib/pq\"\n\t. `example.com/units`\n)\n";
        let syntax_root = parse_source(source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();
        let root_node = to_tree(&syntax_root).root_node();
        assert_eq!(to_package_name(root_node, source_text), Some("gateway"));

        // compare the path and the name of each import
        let imports: Vec<_> = list_go_imports(root_node, source_text)
            .into_iter()
            .map(|import| (import.import_path, import.name))
            .collect();
        assert_eq!(
            imports,
            [
                ("fmt".to_owned(), GoImportName::Package),
                (
                    "github.com/go-chi/chi/v5".to_owned(),
                    GoImportName::Alias("mux".to_owned())
                ),
                ("github.com/lib/pq".to_owned(), GoImportName::Blank),
                ("example.com/units".to_owned(), GoImportName::Dot),
            ]
        );
    }

    #[test]
    fn assumes_a_package_name() {
        for (import_path, package_name) in [
            ("net/http", "http"),
            ("github.com/go-chi/chi/v5", "chi"),
            ("math/rand/v2", "rand"),
            ("gopkg.in/yaml.v3", "yaml"),
            ("github.com/mattn/go-sqlite3", "sqlite3"),
            ("github.com/stripe/stripe-go/v76", "stripe"),
            ("example.com/value", "value"),
            ("v2", "v2"),
        ] {
            assert_eq!(to_assumed_package_name(import_path), package_name, "{import_path}");
        }
    }
}
