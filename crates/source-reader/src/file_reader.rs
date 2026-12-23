//! Reads one file's map entry, its candidates, its package calls and what the file declares as a manifest.

use std::collections::HashMap;

use crate::content_hash::to_content_hash;
use crate::go_syntax::go_imports::{list_go_imports, to_package_name};
use crate::go_syntax::go_names::GoNames;
use crate::import_resolver::ImportResolver;
use crate::language::{FileLanguage, LanguageSupport, SyntaxLanguage, to_file_language};
use crate::package_call_sites::FileCallSites;
use crate::package_call_sites::go_call_sites::{GoSyntax, list_go_call_sites};
use crate::package_call_sites::imported_calls::{ScriptSyntax, list_imported_calls};
use crate::package_call_sites::script_call_sites::list_script_call_sites;
use crate::package_manifests::go_mod::{read_go_mod, read_go_work};
use crate::package_manifests::package_json::PackageJson;
use crate::python_syntax::{PythonChecks, manifests::python_manifest, read_python};
use crate::read_request::InspectionKind;
use crate::read_result::{PackageManifest, SourceCandidate, SourceFile, UnreadReason, to_calls_on_line};
use crate::repository_map::file_imports::{add_calls, add_go_imports, add_imports};
use crate::repository_map::go_file_names::GoFileNames;
use crate::repository_map::go_symbols::list_go_symbols;
use crate::repository_map::line_symbols::LineSymbols;
use crate::repository_map::map_signals::MapSignals;
use crate::repository_map::script_symbols::list_script_symbols;
use crate::repository_path::to_file_name;
use crate::rules::RuleError;
use crate::rust_syntax::file_links::RustLinks;
use crate::rust_syntax::manifests::cargo_manifest;
use crate::rust_syntax::{RustChecks, RustReadOptions, read_rust};
use crate::shared_text::TextPool;
use crate::static_checks::{ParsedFile, StaticChecks};
use crate::syntax_tree::{parse_file, to_tree};
use crate::text_rules::text_patterns::TextPatterns;

/// Holds what every file is read with.
pub struct FileReader {
    /// Holds the inspection kind's static checks.
    static_checks: StaticChecks,
    /// Check Python operations with their resolved bindings.
    python_checks: PythonChecks,
    /// Holds the Rust rules of the inspection kind.
    rust_checks: RustChecks,
    /// Holds the patterns of the map's signals.
    map_signals: MapSignals,
    /// Holds the patterns for a language without a grammar.
    line_symbols: LineSymbols,
    /// Resolves imports against the selection.
    import_resolver: ImportResolver,
    /// Says whether the inspection kind uses package calls and manifests.
    should_read_packages: bool,
    /// Quality checks package use once per file, while Tech Stack needs every location.
    is_quality: bool,
}

/// Holds what one file says.
#[derive(Debug, Default)]
pub struct FileReading {
    /// Holds the map entry.
    pub source_file: SourceFile,
    /// Lists the candidates in line order.
    pub candidates: Vec<SourceCandidate>,
    /// Holds the uses of imported packages.
    pub call_sites: FileCallSites,
    /// Holds the names that a Go file uses. The names link the file to other files once every file is read.
    pub go_names: Option<GoFileNames>,
    /// Holds what links a Rust file to the other files of its batch.
    pub rust_links: Option<RustLinks>,
    /// Holds the file's own declarations if it is a manifest.
    pub package_manifest: Option<PackageManifest>,
}

/// Holds an operation that a rule of the Python or the Rust walker matched.
pub struct OperationCandidateOptions<'text> {
    /// Names the check.
    pub check_name: &'text str,
    /// Names the subject that the check belongs to.
    pub subject: &'text str,
    /// Names the file's language as the observation writes it.
    pub language_name: &'text str,
    /// Names the operation.
    pub operation_name: &'text str,
    /// Holds the operation's line.
    pub line: usize,
}

impl FileReading {
    /// Lists a candidate for an operation of the walked file, and the operation's line as the signal of its subject.
    pub fn add_operation_candidate(&mut self, options: &OperationCandidateOptions<'_>) {
        match options.subject {
            "databaseQueries" => self.source_file.queries.push(options.line),
            "capacityAndDeploys" => self.source_file.jobs.push(options.line),
            _ => {}
        }

        // name the language and the operation and nothing of the operation's arguments
        let check_observation = format!("{} {}", options.language_name, options.operation_name);
        self.candidates.push(SourceCandidate {
            path: self.source_file.path.clone(),
            line: options.line,
            check_name: options.check_name.to_owned(),
            check_observation: Some(check_observation),
            subject: options.subject.to_owned(),
        });
    }

    /// Ends the walk of a file: counts the calls on each call site's line and puts the file's lists in order.
    pub fn finish_walk(&mut self, call_counts: &HashMap<usize, usize>) {
        for call_site in &mut self.call_sites.package_call_sites {
            call_site.calls_on_line = to_calls_on_line(call_counts, call_site.line);
        }

        // keep each import once, in a stable order
        let source_file = &mut self.source_file;
        for import_list in [
            &mut source_file.references,
            &mut source_file.unresolved,
            &mut source_file.resolved_packages,
        ] {
            import_list.sort_unstable();
            import_list.dedup();
        }

        // keep each signal line once, whether the walk or the map's patterns found it
        for signal_lines in [&mut source_file.routes, &mut source_file.jobs, &mut source_file.queries] {
            signal_lines.sort_unstable();
            signal_lines.dedup();
        }
    }

    /// Shares the texts that the readings of other files repeat.
    pub fn share_texts(&mut self, text_pool: &mut TextPool) {
        // share the texts of the file's map entry and of its package call sites
        self.source_file.share_texts(text_pool);
        self.call_sites.package_call_sites.shrink_to_fit();
        for package_call_site in &mut self.call_sites.package_call_sites {
            package_call_site.share_texts(text_pool);
        }

        // share a Go file's names and a Rust file's links. both link the file to the other files
        if let Some(go_names) = &mut self.go_names {
            go_names.share_texts(text_pool);
        }
        if let Some(rust_links) = &mut self.rust_links {
            rust_links.share_texts(text_pool);
        }
    }
}

impl FileReader {
    /// Loads the rules of an inspection kind.
    pub fn new(inspection_kind: InspectionKind, import_resolver: ImportResolver) -> Result<Self, RuleError> {
        let text_patterns = TextPatterns::load()?;
        Ok(Self {
            static_checks: StaticChecks::load(inspection_kind, &text_patterns)?,
            python_checks: PythonChecks::load(inspection_kind)?,
            rust_checks: RustChecks::load(inspection_kind)?,
            map_signals: MapSignals::load(&text_patterns)?,
            line_symbols: LineSymbols::load(&text_patterns)?,
            import_resolver,
            is_quality: inspection_kind == InspectionKind::Quality,
            should_read_packages: matches!(inspection_kind, InspectionKind::Quality | InspectionKind::Upgrades),
        })
    }

    /// Reads one file or says why the file cannot be read.
    pub fn read(&self, path: String, source_text: &str) -> Result<FileReading, UnreadReason> {
        let FileLanguage { name, support } = to_file_language(&path);
        let mut file_reading = FileReading {
            source_file: SourceFile {
                hash: to_content_hash(source_text),
                bytes: source_text.len(),
                lines: source_text.matches('\n').count() + 1,
                language: name.into(),
                path,
                ..SourceFile::default()
            },
            ..FileReading::default()
        };
        self.map_signals.add_signals(source_text, &mut file_reading.source_file);
        if self.should_read_packages {
            file_reading.package_manifest = self.read_package_manifest(&file_reading.source_file.path, source_text);
        }

        // read a language with a grammar as syntax and any other language as lines
        let parsed_root = match support {
            LanguageSupport::Syntax(language) => Some((language, parse_file(source_text, language)?)),
            LanguageSupport::Lines => None,
        };
        let parsed_file = parsed_root.as_ref().map(|(language, syntax_root)| ParsedFile {
            language: *language,
            syntax_root,
        });
        match parsed_file {
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Python => {
                let root = to_tree(parsed_file.syntax_root).root_node();
                read_python(
                    root,
                    source_text,
                    &mut file_reading,
                    &self.import_resolver,
                    &self.python_checks,
                    self.should_read_packages,
                );
            }
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Go => {
                self.read_go(source_text, parsed_file, &mut file_reading);
            }
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Rust => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                let read_options = RustReadOptions {
                    import_resolver: &self.import_resolver,
                    rust_checks: &self.rust_checks,
                    should_read_packages: self.should_read_packages,
                    should_read_test_code: self.is_quality,
                };
                read_rust(root_node, source_text, &mut file_reading, &read_options);
            }
            Some(parsed_file) => self.read_script(source_text, parsed_file, &mut file_reading),
            None => {
                file_reading.source_file.symbols = self.line_symbols.list_symbols(source_text);
                let import_specifiers = self.line_symbols.list_specifiers(source_text);
                add_imports(&mut file_reading.source_file, &import_specifiers, &self.import_resolver);
            }
        }

        // limit the package calls, then list the candidates from the same tree
        let is_python_or_rust = matches!(
            support,
            LanguageSupport::Syntax(SyntaxLanguage::Python | SyntaxLanguage::Rust)
        );
        if self.is_quality && is_python_or_rust {
            // Preserve one use per imported API before the per-file call limit.
            let mut seen = std::collections::HashSet::new();
            file_reading
                .call_sites
                .package_call_sites
                .retain(|site| seen.insert((site.package_name.clone(), site.api.clone())));
        }
        // Trace literal job submissions in parsed code only.
        if let Some(parsed) = parsed_file {
            file_reading.source_file.submitted_jobs =
                crate::job_dispatch::submitted_jobs(to_tree(parsed.syntax_root).root_node(), source_text);
        }
        file_reading.call_sites.limit_calls(&file_reading.source_file.path);
        // Compact repeated locations after enforcing the existing per-file bound.
        if !self.is_quality && is_python_or_rust {
            file_reading.call_sites.group_repeated_calls();
        }
        file_reading.candidates.extend(self.static_checks.list_candidates(
            &file_reading.source_file.path,
            source_text,
            parsed_file,
        ));
        if is_python_or_rust {
            file_reading.candidates.sort_by_key(|candidate| candidate.line);
            file_reading.candidates.dedup();
        }
        Ok(file_reading)
    }

    /// Reads a TypeScript or JavaScript file's symbols, imports and calls.
    fn read_script(&self, source_text: &str, parsed_file: ParsedFile<'_>, file_reading: &mut FileReading) {
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        let file_path = file_reading.source_file.path.clone();
        let script_syntax = ScriptSyntax::read(&file_path, source_text, root_node);
        let (imported_calls, call_counts) = list_imported_calls(&script_syntax);
        file_reading.source_file.symbols = list_script_symbols(root_node, source_text);

        // list the calls to other files and to packages
        let imported_files = add_imports(
            &mut file_reading.source_file,
            &script_syntax.imports.specifiers,
            &self.import_resolver,
        );
        add_calls(&mut file_reading.source_file, &imported_calls, &imported_files);
        if self.should_read_packages {
            file_reading.call_sites = list_script_call_sites(&script_syntax, &imported_calls, &call_counts);
        }
    }

    /// Reads a Go file's symbols, its imports and the names that the file uses.
    fn read_go(&self, source_text: &str, parsed_file: ParsedFile<'_>, file_reading: &mut FileReading) {
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        let file_path = file_reading.source_file.path.clone();
        let go_import_specs = list_go_imports(root_node, source_text);
        let go_names = GoNames::read(root_node, source_text);
        file_reading.source_file.symbols = list_go_symbols(root_node, source_text);

        // list the imports and the uses of other modules
        let go_file_imports = add_go_imports(&mut file_reading.source_file, &go_import_specs, &self.import_resolver);
        if self.should_read_packages {
            let go_syntax = GoSyntax {
                path: &file_path,
                source_text,
                root: root_node,
                names: &go_names,
            };
            file_reading.call_sites = list_go_call_sites(&go_syntax, &go_file_imports.module_imports);
        }

        // keep the names that the repository's other files can declare
        file_reading.go_names = to_package_name(root_node, source_text).map(|package_name| {
            let symbols = &file_reading.source_file.symbols;
            GoFileNames::new(
                package_name.to_owned(),
                &go_names,
                symbols,
                go_file_imports.folder_imports,
            )
        });
    }

    /// Reads what a manifest declares or nothing if the file is not a manifest.
    fn read_package_manifest(&self, manifest_path: &str, source_text: &str) -> Option<PackageManifest> {
        match to_file_name(manifest_path) {
            "package.json" => PackageJson::parse(source_text).map(|package_json| PackageManifest::PackageJson {
                path: manifest_path.to_owned(),
                requires: package_json.requires,
            }),
            "go.mod" => Some(read_go_mod(manifest_path, source_text)),
            "go.work" => Some(read_go_work(manifest_path, source_text)),
            // the resolver already read every `Cargo.toml` with its workspace root
            "Cargo.toml" => cargo_manifest(manifest_path, &self.import_resolver),
            _ => python_manifest(manifest_path, source_text),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository_map::file_imports::MAXIMUM_CALLS;

    /// Reads one file of a selection.
    fn read_file(paths: &[&str], source_text: &str) -> FileReading {
        let selected_paths: Vec<String> = paths.iter().map(|path| (*path).to_owned()).collect();
        let import_resolver = ImportResolver::new(&selected_paths, &[]);
        FileReader::new(InspectionKind::Quality, import_resolver)
            .unwrap()
            .read(selected_paths[0].clone(), source_text)
            .unwrap()
    }

    /// Writes each call as its name, its path and its line.
    fn to_call_names(file_reading: &FileReading) -> Vec<String> {
        let calls = file_reading.source_file.calls.iter();
        calls
            .map(|call| format!("{} {}:{}", call.name, call.path, call.line))
            .collect()
    }

    #[test]
    fn reads_python_bindings_and_limits_method_ranges() {
        let file = read_file(
            &["src/app.py", "src/items.py"],
            "from items import fetch as load\nclass Shop:\n    @cached\n    async def list(self):\n        return load()\n\ndef helper(load):\n    return load()\n",
        );
        assert_eq!(to_call_names(&file), ["fetch src/items.py:5"]);
        assert_eq!(file.source_file.symbols[1].start_line, Some(3));
        assert_eq!(file.source_file.symbols[1].end_line, 5);
    }

    #[test]
    fn reads_a_script() {
        let file_reading = read_file(
            &["src/index.ts", "src/store.ts", "src/money.ts"],
            "import { findOrders as find } from './store'\nimport * as money from './money'\nimport hono from 'hono'\n\
             import other from './other'\nfind()\nmoney.format(5)\nhono()\nexport function run() {}\n",
        );
        let source_file = &file_reading.source_file;
        assert_eq!((source_file.lines, &*source_file.language), (9, "typescript"));
        assert_eq!(source_file.references, ["src/money.ts", "src/store.ts"]);
        assert_eq!(source_file.unresolved, ["./other", "hono"]);
        assert_eq!(source_file.symbols.len(), 1);
        assert_eq!(
            to_call_names(&file_reading),
            ["findOrders src/store.ts:5", "format src/money.ts:6"]
        );
        assert_eq!(file_reading.call_sites.package_call_sites.len(), 1);
    }

    #[test]
    fn limits_the_calls_of_one_file() {
        let call_lines = "find()\n".repeat(MAXIMUM_CALLS + 100);
        let source_text = format!("import {{ find }} from './store'\n{call_lines}");
        let file_reading = read_file(&["src/index.ts", "src/store.ts"], &source_text);
        assert_eq!(file_reading.source_file.calls.len(), MAXIMUM_CALLS);
    }

    #[test]
    fn reads_a_file_without_a_grammar() {
        let file_reading = read_file(
            &["lib/index.lua", "lib/store.lua"],
            "local store = require('./store')\nfunction run()\nend",
        );
        assert_eq!(file_reading.source_file.language, "lua");
        assert_eq!(file_reading.source_file.symbols[0].name, "run");
        assert_eq!(file_reading.source_file.unresolved, ["./store"]);
    }
}
