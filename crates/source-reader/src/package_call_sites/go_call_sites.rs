//! Lists the uses that a Go file makes of the modules that the file imports.
//!
//! A use is a name behind the import's own name. The use is a call, a value or a literal of a type.
//! A type that only appears in a declaration is not a use because the type runs nothing.

use std::collections::{HashMap, HashSet};

use tree_sitter::Node;

use crate::go_syntax::go_imports::{GoImportName, GoImportSpec, to_assumed_package_name};
use crate::go_syntax::go_names::{GoNameRole, GoNames};
use crate::package_call_sites::FileCallSites;
use crate::package_call_sites::unread_packages::list_unread_ranges;
use crate::read_result::{PackageCallSite, PackageEcosystem, to_calls_on_line};
use crate::syntax_tree::{SyntaxWalk, WalkStep, to_text};

/// Holds a parsed Go file and the names that the file uses.
#[derive(Clone, Copy)]
pub struct GoSyntax<'file, 'tree> {
    /// Holds the file's repository path.
    pub path: &'file str,
    /// Holds the file's text.
    pub source_text: &'file str,
    /// Holds the tree's root.
    pub root: Node<'tree>,
    /// Holds the names that the file uses.
    pub names: &'file GoNames<'file>,
}

/// Lists a file's uses of the modules outside the repository.
pub fn list_go_call_sites(go_syntax: &GoSyntax<'_, '_>, module_imports: &[GoImportSpec]) -> FileCallSites {
    let mut call_sites = FileCallSites::default();
    let mut unused_import_paths_by_name: HashMap<&str, &str> = HashMap::new();
    for module_import in module_imports {
        match &module_import.name {
            GoImportName::Package => unused_import_paths_by_name.insert(
                to_assumed_package_name(&module_import.import_path),
                &module_import.import_path,
            ),
            GoImportName::Alias(alias) => unused_import_paths_by_name.insert(alias, &module_import.import_path),
            // nothing shows which of the file's names come from the package
            GoImportName::Dot => {
                call_sites.add_incomplete_package(PackageEcosystem::Go, &module_import.import_path, go_syntax.path);
                None
            }
            GoImportName::Blank => None,
        };
    }

    // list each use behind an import's name
    let import_paths_by_name = unused_import_paths_by_name.clone();
    for name_use in &go_syntax.names.uses {
        let Some((qualifier, import_path)) = name_use
            .qualifier
            .and_then(|qualifier| import_paths_by_name.get_key_value(qualifier))
        else {
            continue;
        };

        // mark the import used and skip a type. a type runs nothing
        unused_import_paths_by_name.remove(qualifier);
        if name_use.role == GoNameRole::Type {
            continue;
        }

        // list any other use as a call site
        call_sites.package_call_sites.push(PackageCallSite {
            ecosystem: PackageEcosystem::Go,
            package_name: (*import_path).into(),
            subpath: None,
            file_path: go_syntax.path.into(),
            symbol_name: (*qualifier).into(),
            line: name_use.line,
            api: name_use.name.into(),
            simple_fetch: false,
            additional_lines: Vec::new(),
            calls_on_line: to_calls_on_line(&go_syntax.names.call_counts, name_use.line),
        });
    }

    // Go rejects an unused import. a name with no use is a wrong guess or is in text that the grammar could not read
    for import_path in unused_import_paths_by_name.values() {
        call_sites.add_incomplete_package(PackageEcosystem::Go, import_path, go_syntax.path);
    }
    for import_path in list_unread_imports(go_syntax, &import_paths_by_name) {
        call_sites.add_incomplete_package(PackageEcosystem::Go, import_path, go_syntax.path);
    }
    call_sites
}

/// Lists the imports whose name appears in a statement that the grammar could not read, outside the uses listed there.
fn list_unread_imports<'import>(
    go_syntax: &GoSyntax<'_, '_>,
    import_paths_by_name: &HashMap<&str, &'import str>,
) -> HashSet<&'import str> {
    let unread_ranges = list_unread_ranges(go_syntax.root);
    if unread_ranges.is_empty() {
        return HashSet::new();
    }

    // a listed use hides nothing
    let listed_use_node_ids: HashSet<usize> = go_syntax
        .names
        .uses
        .iter()
        .filter(|name_use| name_use.qualifier.is_some() && name_use.role != GoNameRole::Type)
        .map(|name_use| name_use.node_id)
        .collect();

    // any other appearance of an import's name in unread text can be a use
    SyntaxWalk::new(go_syntax.root)
        .filter_map(|walk_step| match walk_step {
            WalkStep::Enter(node) if matches!(node.kind(), "identifier" | "package_identifier") => Some(node),
            _ => None,
        })
        .filter(|node| !listed_use_node_ids.contains(&node.id()))
        .filter(|node| unread_ranges.iter().any(|range| range.contains(&node.start_byte())))
        .filter_map(|node| import_paths_by_name.get(to_text(node, go_syntax.source_text)).copied())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::go_syntax::go_imports::list_go_imports;
    use crate::language::SyntaxLanguage;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Lists the call sites of a file whose imports are all modules outside the repository.
    fn read_call_sites(source_text: &str) -> FileCallSites {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Go, PARSE_TIME_LIMIT).unwrap();
        let root_node = to_tree(&syntax_root).root_node();
        let imports = list_go_imports(root_node, source_text);
        let go_syntax = GoSyntax {
            path: "main.go",
            source_text,
            root: root_node,
            names: &GoNames::read(root_node, source_text),
        };
        list_go_call_sites(&go_syntax, &imports)
    }

    /// Checks each use of a file as its import path, its local name, its api and its line.
    fn assert_calls(source_text: &str, expected_calls: &[&str]) {
        let call_sites = read_call_sites(source_text);
        let calls: Vec<_> = call_sites
            .package_call_sites
            .iter()
            .map(|call_site| {
                format!(
                    "{} {}.{}:{}",
                    call_site.package_name, call_site.symbol_name, call_site.api, call_site.line
                )
            })
            .collect();

        // check that every use is listed and that no package is incomplete
        assert_eq!(calls, expected_calls);
        assert!(call_sites.incomplete_packages.is_empty(), "{source_text}");
    }

    /// Names the packages whose calls in a file cannot all be listed.
    fn to_incomplete_packages(source_text: &str) -> Vec<String> {
        let incomplete_packages = read_call_sites(source_text).incomplete_packages;
        incomplete_packages
            .into_iter()
            .map(|incomplete_package| incomplete_package.package_name)
            .collect()
    }

    #[test]
    fn lists_an_aliased_import() {
        assert_calls(
            "package main\nimport mux \"github.com/go-chi/chi/v5\"\nfunc run() {\n\tmux.NewRouter()\n}\n",
            &["github.com/go-chi/chi/v5 mux.NewRouter:4"],
        );
    }

    #[test]
    fn assumes_the_name_before_a_major_version() {
        assert_calls(
            "package main\nimport \"github.com/go-chi/chi/v5\"\nvar routes chi.Router = chi.NewRouter()\n\
             var first = chi.Route{}\n",
            &[
                "github.com/go-chi/chi/v5 chi.NewRouter:3",
                "github.com/go-chi/chi/v5 chi.Route:4",
            ],
        );
    }

    #[test]
    fn skips_a_shadowed_name() {
        assert_calls(
            "package main\nimport \"github.com/go-chi/chi/v5\"\nfunc run() {\n\tchi := chi.NewRouter()\n\tchi.Use(log)\n}\n",
            &["github.com/go-chi/chi/v5 chi.NewRouter:4"],
        );
    }

    #[test]
    fn counts_the_calls_of_one_line() {
        let call_sites = read_call_sites(
            "package main\nimport \"example.com/units\"\nfunc run() {\n\tunits.Add(units.One(), 2)\n}\n",
        );
        let call_counts: Vec<_> = call_sites
            .package_call_sites
            .iter()
            .map(|call_site| call_site.calls_on_line)
            .collect();
        assert_eq!(call_counts, [2, 2]);
    }

    #[test]
    fn says_which_packages_it_cannot_follow() {
        // a blank import has no uses to list
        assert!(to_incomplete_packages("package main\nimport _ \"github.com/lib/pq\"\n").is_empty());
        assert_eq!(
            to_incomplete_packages("package main\nimport . \"example.com/units\"\nvar one = One()\n"),
            ["example.com/units"]
        );
        // the package of this path calls itself `lru`
        assert_eq!(
            to_incomplete_packages("package main\nimport \"example.com/golang-lru\"\nvar cache = lru.New()\n"),
            ["example.com/golang-lru"]
        );
        assert_eq!(
            to_incomplete_packages(
                "package main\nimport \"example.com/units\"\nvar one = units.One()\nfunc run() {\n\tx := ((units . [\n}\n"
            ),
            ["example.com/units"]
        );
    }
}
