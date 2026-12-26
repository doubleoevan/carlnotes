//! Lists the package call sites of a TypeScript or JavaScript file from the calls that the file makes to its imports.

use std::collections::HashMap;

use crate::component_syntax::imported_tags::ImportedTag;
use crate::package_call_sites::FileCallSites;
use crate::package_call_sites::imported_calls::{CalledMember, ImportedCall, ScriptSyntax};
use crate::package_call_sites::node_fetch::{NODE_FETCH, has_unlisted_fetch_use, is_simple_fetch};
use crate::package_call_sites::unread_packages::list_unread_packages;
use crate::read_result::{PackageCallSite, PackageCallSiteOptions, PackageEcosystem, to_calls_on_line};
use crate::script_syntax::script_imports::ImportedExport;
use crate::shared_text::SharedText;

/// Lists a file's package call sites.
pub fn list_script_call_sites(
    script_syntax: &ScriptSyntax<'_, '_>,
    imported_calls: &[ImportedCall<'_, '_, '_>],
    call_counts: &HashMap<usize, usize>,
) -> FileCallSites {
    let mut call_sites = FileCallSites::default();
    for imported_call in imported_calls {
        let Some(SpecifierPackage { package_name, subpath }) =
            to_specifier_package(&imported_call.imported_name.specifier)
        else {
            continue;
        };

        // name what the package is called through
        let api = match imported_call.member {
            CalledMember::Unknown => {
                call_sites.add_incomplete_package(PackageEcosystem::Npm, package_name, script_syntax.path);
                continue;
            }
            CalledMember::Named(member_name) => member_name,
            CalledMember::Itself => to_export_name(imported_call, subpath),
        };
        call_sites.package_call_sites.push(PackageCallSite {
            subpath: subpath.map(SharedText::from),
            simple_fetch: is_simple_fetch(script_syntax, imported_call),
            calls_on_line: to_calls_on_line(call_counts, imported_call.line),
            ..PackageCallSite::new(&PackageCallSiteOptions {
                ecosystem: PackageEcosystem::Npm,
                package_name,
                file_path: script_syntax.path,
                symbol_name: imported_call.symbol_name,
                line: imported_call.line,
                api,
            })
        });
    }

    // mark node-fetch incomplete if the file uses it outside a listed call
    if has_unlisted_fetch_use(script_syntax) {
        call_sites.add_incomplete_package(PackageEcosystem::Npm, NODE_FETCH, script_syntax.path);
    }

    for package_name in list_unread_packages(script_syntax, imported_calls) {
        call_sites.add_incomplete_package(PackageEcosystem::Npm, package_name, script_syntax.path);
    }
    call_sites
}

/// Adds the tags of a component that stand for a package's component. The uses keep the order of their lines. A tag
/// whose import leads to a file of the repository uses no package.
pub fn add_tag_call_sites(
    call_sites: &mut FileCallSites,
    imported_tags: &[ImportedTag<'_>],
    imported_files: &HashMap<String, String>,
    file_path: &str,
) {
    // count the tags on each line
    let mut tag_counts: HashMap<usize, usize> = HashMap::new();
    for imported_tag in imported_tags {
        *tag_counts.entry(imported_tag.line).or_default() += 1;
    }

    let package_tags = imported_tags
        .iter()
        .filter(|imported_tag| !imported_files.contains_key(&imported_tag.imported_name.specifier));
    let tag_call_sites = package_tags.filter_map(|imported_tag| {
        let specifier_package = to_specifier_package(&imported_tag.imported_name.specifier)?;
        Some(PackageCallSite {
            subpath: specifier_package.subpath.map(SharedText::from),
            calls_on_line: to_calls_on_line(&tag_counts, imported_tag.line),
            ..PackageCallSite::new(&PackageCallSiteOptions {
                ecosystem: PackageEcosystem::Npm,
                package_name: specifier_package.package_name,
                file_path,
                symbol_name: imported_tag.symbol_name,
                line: imported_tag.line,
                api: imported_tag.to_component_name(),
            })
        })
    });

    let open_call_sites = &mut call_sites.package_call_sites.unpacked_rows;
    open_call_sites.extend(tag_call_sites);
    open_call_sites.sort_by_key(|call_site| call_site.line);
}

/// Holds a package's name and the path that a specifier takes inside the package.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SpecifierPackage<'text> {
    /// Names the package.
    pub package_name: &'text str,
    /// Holds the path inside the package.
    pub subpath: Option<&'text str>,
}

/// Splits a specifier into its package and the path inside the package. A scoped package owns the first two segments.
pub fn to_specifier_package(specifier: &str) -> Option<SpecifierPackage<'_>> {
    let segment_count = if specifier.starts_with('@') {
        2
    } else {
        1
    };

    // the rest of the specifier is a path inside the package
    let name_end = specifier
        .match_indices('/')
        .nth(segment_count - 1)
        .map_or(specifier.len(), |(slash_index, _)| slash_index);
    let (package_name, subpath) = specifier.split_at(name_end);
    let subpath = subpath.strip_prefix('/').filter(|subpath| !subpath.is_empty());
    (!package_name.is_empty() && !package_name.starts_with('.')).then_some(SpecifierPackage { package_name, subpath })
}

/// Names the export that a direct call goes to.
fn to_export_name<'call>(imported_call: &'call ImportedCall<'_, '_, '_>, subpath: Option<&'call str>) -> &'call str {
    match &imported_call.imported_name.export {
        ImportedExport::Named(export_name) if export_name != "default" => export_name,
        _ => subpath
            .and_then(|subpath| subpath.rsplit('/').next())
            .unwrap_or(imported_call.symbol_name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::language::SyntaxLanguage;
    use crate::package_call_sites::imported_calls::list_imported_calls;
    use crate::repository_map::file_imports::MAXIMUM_CALLS;
    use crate::syntax_tree::{PARSE_TIME_LIMIT, parse_source, to_tree};

    /// Lists a file's call sites.
    fn read_call_sites(source_text: &str) -> FileCallSites {
        let syntax_root = parse_source(source_text, SyntaxLanguage::Tsx, PARSE_TIME_LIMIT).unwrap();
        let script_syntax = ScriptSyntax::read("src/read.tsx", source_text, to_tree(&syntax_root).root_node());
        let (imported_calls, call_counts) = list_imported_calls(&script_syntax);
        list_script_call_sites(&script_syntax, &imported_calls, &call_counts)
    }

    #[test]
    fn keeps_the_first_calls_of_a_file_and_marks_the_package_incomplete() {
        // read a file with one call more than the limit
        let call_lines = "page();\n".repeat(MAXIMUM_CALLS + 1);
        let mut call_sites = read_call_sites(&format!("import {{ page }} from \"pages\"\n{call_lines}"));
        call_sites.limit_calls("src/read.tsx");

        // check that the last call is dropped and that its package is marked incomplete
        assert_eq!(call_sites.package_call_sites.unpacked_rows.len(), MAXIMUM_CALLS);
        assert_eq!(call_sites.incomplete_packages.len(), 1);
    }

    /// Lists each call site as its local name, its api and its line.
    fn to_calls(source_text: &str) -> Vec<(String, String, usize)> {
        read_call_sites(source_text)
            .package_call_sites
            .unpacked_rows
            .into_iter()
            .map(|call_site| {
                (
                    call_site.symbol_name.to_string(),
                    call_site.api.to_string(),
                    call_site.line,
                )
            })
            .collect()
    }

    /// Names the packages whose calls cannot all be listed.
    fn to_incomplete_packages(source_text: &str) -> Vec<String> {
        read_call_sites(source_text)
            .incomplete_packages
            .into_iter()
            .map(|incomplete_package| incomplete_package.package_name)
            .collect()
    }

    /// Checks a file's calls.
    fn assert_calls(source_text: &str, calls: &[(&str, &str, usize)]) {
        let expected_calls: Vec<_> = calls
            .iter()
            .map(|(symbol_name, api, line)| ((*symbol_name).to_owned(), (*api).to_owned(), *line))
            .collect();
        assert_eq!(to_calls(source_text), expected_calls);
    }

    #[test]
    fn reads_a_call_with_type_arguments_under_an_operator() {
        assert_calls(
            "import { page, read } from 'pages'\nasync function run() {\n await page<Order>(1)\n if (!read.one<Order>(1)) {}\n\
             return 1 + page<number>(2)\n}",
            &[("page", "page", 3), ("read", "one", 4), ("page", "page", 5)],
        );
    }

    #[test]
    fn follows_aliases_and_never_a_local_shadow() {
        assert_calls(
            &[
                "import {page as list, type Type} from \"pages\"",
                "const show = list",
                "show()",
                "{ const show = () => 1; show() }",
                "function other({ list }) { list() }",
                "try {} catch (list) { list() }",
                "const {page: view} = require(\"pages\")",
                "view()",
                "const pages = require(\"pages\")",
                "pages.page?.()",
                "pages[page]()",
                "function local(require) { const wrong = require(\"pages\"); wrong.page() }",
                "Type()",
            ]
            .join("\n"),
            &[("show", "page", 3), ("view", "page", 8), ("pages", "page", 10)],
        );
    }

    #[test]
    fn follows_a_long_alias_chain_and_deep_scopes_once() {
        // read a long alias chain and a call under many blocks. each alias resolves once and the call finds the import
        let aliases: String = (1..2_000)
            .map(|index| format!("const page{index} = page{}\n", index - 1))
            .collect();
        let blocks = "{".repeat(2_000) + "page1999()" + &"}".repeat(2_000);
        let source_text = format!("import {{ page as page0 }} from 'pages'\n{aliases}{blocks}");
        assert_calls(&source_text, &[("page1999", "page", 2_001)]);
    }

    #[test]
    fn resolves_names_in_every_kind_of_scope() {
        // each line declares the imported name again. no call of the line goes to the package
        for source_text in [
            "const read = ({ page }) => page()",
            "const read = ([page = 1]) => page()",
            "const read = (...page) => page()",
            "const read = page => page()",
            "function read() { var page = 1; { page() } }",
            "function read() { page(); if (url) { var page = 1 } }",
            "class Reader { read(page) { return page() } }",
            "for (const page of pages) page()",
            "for (let page = 1; ; ) page()",
            "const read = function page() { page() }",
            "{ function page() {} page() }",
            "{ class page {} new page() }",
            "switch (url) { case 1: const page = 1; page() }",
        ] {
            assert_calls(&format!("import {{ page }} from \"pages\"\n{source_text}"), &[]);
        }
    }

    #[test]
    fn leaves_out_a_name_something_assigns_to() {
        assert_calls("let pages = require(\"pages\")\npages.page()", &[]);
        assert_calls("import { page } from \"pages\"\npage = other\npage()", &[]);
    }

    #[test]
    fn names_the_export_or_the_last_part_of_the_path() {
        assert_calls(
            "import wait from \"lodash/debounce\"\nimport { page as next } from \"@org/lib/client\"\nimport * as lib from              \"@org/lib\"\nwait()\nnext()\nlib.read()\nnew lib.Client()",
            &[
                ("wait", "debounce", 4),
                ("next", "page", 5),
                ("lib", "read", 6),
                ("lib", "Client", 7),
            ],
        );
        let call_sites = read_call_sites("import { page } from \"@org/lib/client/next\"\npage()")
            .package_call_sites
            .unpacked_rows;
        assert_eq!(call_sites[0].package_name, "@org/lib");
        assert_eq!(call_sites[0].subpath.as_deref(), Some("client/next"));
    }

    #[test]
    fn follows_an_alias_of_a_later_declaration() {
        assert_calls(
            "function run() { const local = pages; local.page() }\nconst pages = require(\"pages\")",
            &[("local", "page", 1)],
        );
    }

    #[test]
    fn hides_only_a_replaced_member() {
        let source_text =
            "const pages = require(\"pages\"); const alias = pages; alias.page = local; pages.page(); pages.read()";
        assert_calls(source_text, &[("pages", "read", 1)]);
        assert_eq!(to_incomplete_packages(source_text), ["pages"]);
    }

    #[test]
    fn counts_every_call_on_a_line() {
        let call_sites = read_call_sites("import { page } from \"pages\"\npage(other())\npage()")
            .package_call_sites
            .unpacked_rows;
        assert_eq!(
            call_sites
                .iter()
                .map(|call_site| call_site.calls_on_line)
                .collect::<Vec<_>>(),
            [2, 1]
        );
    }

    #[test]
    fn marks_a_fetch_the_platform_can_replace() {
        for (use_text, is_simple) in [
            ("const response = await get(url); return response.text()", true),
            ("return (await get(url)).json()", true),
            ("get(url)", true),
            ("const response = await get(url); return response.buffer()", false),
            ("const response = await get(url); return response", false),
            (
                "const response = await get(url, options); return response.text()",
                false,
            ),
            ("try { await get(url) } catch {}", false),
            ("return get(url)", false),
        ] {
            let source_text =
                format!("import get from \"node-fetch\"\nasync function read(url: string) {{ {use_text} }}");
            let call_sites = read_call_sites(&source_text);

            // the call is listed whether or not the platform's fetch can replace the call
            assert_eq!(call_sites.package_call_sites.unpacked_rows.len(), 1, "{use_text}");
            assert_eq!(
                call_sites.package_call_sites.unpacked_rows[0].simple_fetch, is_simple,
                "{use_text}"
            );
            assert!(call_sites.incomplete_packages.is_empty(), "{use_text}");
        }
    }

    #[test]
    fn marks_a_fetch_its_calls_do_not_show() {
        for source_text in [
            "require(\"node-fetch\")(url, {agent})",
            "import request from \"node-fetch\"\npassToClient(request)",
            "import request from \"node-fetch\"\nexport { request }",
            "const library = await import(\"node-fetch\")",
            "const library = await import(`node-fetch`)",
            "const library = require(`node-fetch`)",
            "import request = require(\"node-fetch\"); request(url, {agent})",
            "export * from \"node-fetch\"",
            "export {default as request} from \"node-fetch\"",
        ] {
            assert_eq!(to_incomplete_packages(source_text), ["node-fetch"], "{source_text}");
        }
    }

    #[test]
    fn splits_a_specifier_into_its_package() {
        assert_eq!(to_specifier_package("./local"), None);
        assert_eq!(to_specifier_package(""), None);
        assert_eq!(
            to_specifier_package("node:fs").map(|specifier_package| specifier_package.package_name),
            Some("node:fs")
        );
    }
}
