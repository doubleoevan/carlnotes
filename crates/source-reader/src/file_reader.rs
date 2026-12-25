//! Reads one file's map entry, its candidates, its package calls and what the file declares as a manifest.

use std::collections::HashSet;
use std::rc::Rc;

use crate::content_hash::to_content_hash;
use crate::csharp_syntax::async_names::parse_csharp;
use crate::csharp_syntax::csharp_file_reader::CSharpFileReader;
use crate::file_reading::FileReading;
use crate::go_syntax::go_imports::{list_go_imports, to_package_name};
use crate::go_syntax::go_names::GoNames;
use crate::import_resolver::ImportResolver;
use crate::jvm_syntax::read_jvm_facts;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::jvm_syntax::symbols::list_jvm_symbols;
use crate::language::{FileLanguage, LanguageSupport, SyntaxLanguage, to_file_language};
use crate::name_table::SharedNames;
use crate::package_call_sites::go_call_sites::{GoSyntax, list_go_call_sites};
use crate::package_call_sites::imported_calls::{ScriptSyntax, list_imported_calls};
use crate::package_call_sites::script_call_sites::list_script_call_sites;
use crate::package_manifests::composer_json::read_composer_json;
use crate::package_manifests::go_mod::{read_go_mod, read_go_work};
use crate::package_manifests::gradle_build::read_gradle_build;
use crate::package_manifests::gradle_settings::read_gradle_settings;
use crate::package_manifests::gradle_version_catalog::read_gradle_version_catalog;
use crate::package_manifests::maven_pom::read_maven_pom;
use crate::package_manifests::package_json::PackageJson;
use crate::php_syntax::php_file_reader::PhpFileReader;
use crate::php_syntax::template_reader::is_template_language;
use crate::python_syntax::{PythonChecks, manifests::python_manifest, read_python};
use crate::read_request::InspectionKind;
use crate::read_result::{PackageManifest, SourceFile, UnreadReason, remove_repeated_candidates};
use crate::reading_linker::ReadingLinker;
use crate::repository_map::file_imports::{add_calls, add_go_imports, add_imports};
use crate::repository_map::go_file_names::GoFileNames;
use crate::repository_map::go_symbols::list_go_symbols;
use crate::repository_map::line_symbols::LineSymbols;
use crate::repository_map::map_signals::MapSignals;
use crate::repository_map::script_symbols::list_script_symbols;
use crate::repository_path::to_file_name;
use crate::rules::RuleError;
use crate::rust_syntax::manifests::cargo_manifest;
use crate::rust_syntax::{RustChecks, RustReadOptions, read_rust};
use crate::static_checks::{ParsedFile, StaticChecks};
use crate::syntax_tree::{parse_file, to_tree};
use crate::text_rules::text_patterns::TextPatterns;
use crate::typed_languages::packed_facts::pack_facts;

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
    /// Reads the C# files and the pages that name their types.
    csharp_file_reader: CSharpFileReader,
    /// Holds each name of the Java and Kotlin files once.
    jvm_names: SharedNames,
    /// Holds the rule files that the link of the Java and Kotlin files reads.
    jvm_rule_files: JvmRuleFiles,
    /// Reads the PHP files and the templates.
    php_file_reader: PhpFileReader,
    /// Says whether the inspection kind uses package calls and manifests.
    should_read_packages: bool,
    /// Says whether the inspection kind reads the package uses of C#, Java and Kotlin and the files of Composer, .NET,
    /// Maven and Gradle.
    should_read_build_files: bool,
    /// Quality checks package use once per file, while Tech Stack needs every location.
    is_quality: bool,
    /// Lists the files of the stream that belong to another part of a split read.
    pub declaration_paths: HashSet<String>,
}

impl FileReader {
    /// Loads the rules of an inspection kind.
    pub fn new(inspection_kind: InspectionKind, mut import_resolver: ImportResolver) -> Result<Self, RuleError> {
        // keep the rows of the build files for Tech Stack alone
        let should_read_build_files = inspection_kind == InspectionKind::Upgrades;
        if !should_read_build_files {
            import_resolver.dotnet_projects.drop_manifests();
        }

        // load the rules
        let text_patterns = TextPatterns::load()?;
        Ok(Self {
            static_checks: StaticChecks::load(inspection_kind, &text_patterns)?,
            python_checks: PythonChecks::load(inspection_kind)?,
            rust_checks: RustChecks::load(inspection_kind)?,
            map_signals: MapSignals::load(&text_patterns)?,
            line_symbols: LineSymbols::load(&text_patterns)?,
            import_resolver,
            csharp_file_reader: CSharpFileReader::load(inspection_kind, &text_patterns)?,
            jvm_names: SharedNames::default(),
            jvm_rule_files: JvmRuleFiles::load(inspection_kind)?,
            php_file_reader: PhpFileReader::load(inspection_kind)?,
            is_quality: inspection_kind == InspectionKind::Quality,
            declaration_paths: HashSet::new(),
            should_read_packages: matches!(inspection_kind, InspectionKind::Quality | InspectionKind::Upgrades),
            should_read_build_files,
        })
    }

    /// Keeps what a file of another part of a split read declares. Only the link of the C# files asks for it.
    fn read_declarations(&self, path: String, source_text: &str) -> FileReading {
        let is_csharp = to_file_language(&path).support == LanguageSupport::Syntax(SyntaxLanguage::CSharp);
        let mut file_reading = FileReading {
            source_file: SourceFile {
                path,
                ..SourceFile::default()
            },
            has_declared_names_only: true,
            ..FileReading::default()
        };
        if is_csharp {
            self.csharp_file_reader
                .read_declarations(source_text, &mut file_reading);
        }
        file_reading
    }

    /// Reads a Java or Kotlin file's symbols and keeps its facts for the link.
    fn read_jvm(&self, source_text: &str, parsed_file: ParsedFile<'_>, file_reading: &mut FileReading) {
        // list the file's symbols and pack the facts that the link reads once every file is read
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        file_reading.source_file.symbols = list_jvm_symbols(root_node, source_text);
        let jvm_facts = read_jvm_facts(root_node, source_text, parsed_file.language, &self.jvm_names);
        file_reading.jvm_facts = Some(pack_facts(&jvm_facts));
    }

    /// Returns what the links read once every file is read, and drops the rest of the reader.
    pub fn into_reading_linker(self) -> ReadingLinker {
        ReadingLinker {
            php_file_reader: self.php_file_reader,
            composer_projects: self.import_resolver.composer_projects,
            csharp_file_reader: self.csharp_file_reader,
            dotnet_projects: self.import_resolver.dotnet_projects,
            jvm_names: self.jvm_names,
            jvm_rule_files: self.jvm_rule_files,
            jvm_workspace_builds: self.import_resolver.jvm_workspace_builds,
            should_read_packages: self.should_read_build_files,
        }
    }

    /// Reads one file or says why the file cannot be read.
    pub fn read(&self, path: String, source_text: &str) -> Result<FileReading, UnreadReason> {
        if self.declaration_paths.contains(&path) {
            return Ok(self.read_declarations(path, source_text));
        }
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

        // read what a manifest declares. a build file is read only for a kind that uses its rows
        let path = &file_reading.source_file.path;
        let package_manifest = self
            .should_read_packages
            .then(|| self.read_package_manifest(path, source_text));
        // read the rows of a PHP, .NET, Maven or Gradle build file
        let build_file = self.should_read_build_files.then(|| {
            let dotnet_projects = &self.import_resolver.dotnet_projects;
            read_jvm_build_file(path, source_text)
                .or_else(|| read_composer_json(path, source_text))
                .or_else(|| dotnet_projects.take_manifest(path))
        });
        file_reading.package_manifest = package_manifest.flatten().or(build_file.flatten()).map(Box::new);

        // read a language with a grammar as syntax and any other language as lines. a manifest alone ends here
        let parsed_root = match support {
            LanguageSupport::Syntax(SyntaxLanguage::CSharp) => {
                Some((SyntaxLanguage::CSharp, Rc::new(parse_csharp(source_text)?)))
            }
            LanguageSupport::Syntax(language) => Some((language, parse_file(source_text, language)?)),
            LanguageSupport::Lines | LanguageSupport::Page(_) => None,
            LanguageSupport::ManifestRows => return Ok(file_reading),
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
            // read a Java, Kotlin or C# file, whose names are linked after the last file
            Some(parsed_file) if parsed_file.language.is_jvm() => {
                self.read_jvm(source_text, parsed_file, &mut file_reading);
            }
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::CSharp => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.csharp_file_reader
                    .read_file(root_node, source_text, &mut file_reading);
            }
            // read a PHP file, a script, a page that names C# types and then the lines of any other file
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Php => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.php_file_reader
                    .read_file(root_node, source_text, &mut file_reading);
            }
            Some(parsed_file) => self.read_script(source_text, parsed_file, &mut file_reading),
            None if let LanguageSupport::Page(page_language) = support => {
                self.csharp_file_reader
                    .read_page(page_language, source_text, &mut file_reading);
            }
            None => {
                file_reading.source_file.symbols = self.line_symbols.list_symbols(source_text);

                // read no import from a template, because a text such as `trans('entities.import')` only looks like one
                // of a script
                if is_template_language(name) {
                    self.php_file_reader.read_template(name, source_text, &mut file_reading);
                } else {
                    let import_specifiers = self.line_symbols.list_specifiers(source_text);
                    add_imports(&mut file_reading.source_file, &import_specifiers, &self.import_resolver);
                }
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
        // Trace literal job submissions in parsed code only. The trace reads no Java, Kotlin, PHP or C# call.
        let has_traced_jobs = |parsed: &ParsedFile<'_>| {
            !parsed.language.is_jvm() && !matches!(parsed.language, SyntaxLanguage::Php | SyntaxLanguage::CSharp)
        };
        if let Some(parsed) = parsed_file.filter(has_traced_jobs) {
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
            remove_repeated_candidates(&mut file_reading.candidates);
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
            Box::new(GoFileNames::new(
                package_name.to_owned(),
                &go_names,
                symbols,
                go_file_imports.folder_imports,
            ))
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

/// Reads what a Maven or Gradle build file declares or nothing if the file is no build file.
fn read_jvm_build_file(path: &str, source_text: &str) -> Option<PackageManifest> {
    match to_file_name(path) {
        "pom.xml" => read_maven_pom(path, source_text),
        "build.gradle" | "build.gradle.kts" => read_gradle_build(path, source_text),
        "settings.gradle" | "settings.gradle.kts" => read_gradle_settings(path, source_text),
        "libs.versions.toml" => read_gradle_version_catalog(path, source_text),
        _ => None,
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
        assert_eq!(file.source_file.symbols[1].start_line.map(u32::from), Some(3));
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
    fn reads_a_blade_template_as_lines() {
        let template_path = "resources/views/orders/index.blade.php";
        let source_text = "@php\n$rows = Order::all();\n@endphp\n@foreach ($orders as $order)\n{{ $order->total }}\n@endforeach\n\
                           <?php foreach ($rows as $row) { DB::select('select 1'); } ?>\n";
        let template_file = read_file(&[template_path, "app/Models/Order.php"], source_text).source_file;

        // expect no symbols, no calls and no signals of the map
        assert_eq!(&*template_file.language, "blade");
        assert_eq!(to_file_language(template_path).support, LanguageSupport::Lines);
        assert_eq!((template_file.symbols.len(), template_file.calls.len()), (0, 0));
        assert!(template_file.routes.is_empty() && template_file.jobs.is_empty() && template_file.queries.is_empty());
    }

    #[test]
    fn reads_a_drupal_module_as_php() {
        let module_path = "modules/shop/shop.module";
        let module_file = read_file(&[module_path], "<?php\n\nfunction shop_theme() {}\n").source_file;
        assert_eq!(&*module_file.language, "php");
        assert!(matches!(
            to_file_language(module_path).support,
            LanguageSupport::Syntax(SyntaxLanguage::Php)
        ));
        assert_eq!(module_file.symbols[0].describe_symbol(), "Function shop_theme 3-3-3");
    }

    #[test]
    fn reads_no_script_import_from_a_template() {
        for template_path in ["resources/views/import.blade.php", "templates/import.html.twig"] {
            let source_text = "<h1>{{ trans('entities.import') }}</h1>\n<p>{{ trans('entities.import_desc') }}</p>\n";
            let template_file = read_file(&[template_path], source_text).source_file;
            assert!(
                template_file.unresolved.is_empty(),
                "{template_path}: {:?}",
                template_file.unresolved
            );
        }
    }

    #[test]
    fn reads_a_php_file_as_syntax() {
        let source_text =
            "<?php\nclass OrderController\n{\n    public function index() { return Cache::get('orders'); }\n}\n";
        let source_file = read_file(&["app/Http/Controllers/OrderController.php"], source_text).source_file;
        assert_eq!((source_file.lines, &*source_file.language), (6, "php"));
        assert_eq!(source_file.symbols.len(), 2);
        assert!(source_file.routes.is_empty());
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
