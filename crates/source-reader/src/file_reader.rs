//! Reads one file's map entry, its candidates, its package calls and what the file declares as a manifest.

mod manifest_files;
mod script_files;
mod script_uses;
mod source_copies;

use std::collections::HashSet;
use std::rc::Rc;
use std::sync::Arc;

use self::source_copies::SourceCopies;
use crate::component_syntax::component_script::ComponentScript;
use crate::component_syntax::security_checks::path_is_framework_script;
use crate::content_hash::ContentHash;
use crate::csharp_syntax::async_names::parse_csharp;
use crate::csharp_syntax::csharp_file_reader::CSharpFileReader;
use crate::file_reader::script_files::{keep_script_candidates, parse_component};
use crate::file_reading::{FileReading, LinkGroup};
use crate::go_syntax::go_imports::{list_go_imports, to_package_name};
use crate::go_syntax::go_names::GoNames;
use crate::import_resolver::ImportResolver;
use crate::jvm_syntax::read_jvm_facts;
use crate::jvm_syntax::rule_files::JvmRuleFiles;
use crate::jvm_syntax::symbols::list_jvm_symbols;
use crate::language::{FileLanguage, LanguageSupport, SyntaxLanguage, to_file_language};
use crate::name_table::SharedNames;
use crate::package_call_sites::go_call_sites::{GoSyntax, list_go_call_sites};
use crate::packed_rows::RowList;
use crate::php_syntax::php_file_reader::PhpFileReader;
use crate::php_syntax::template_reader::is_template_language;
use crate::python_syntax::{PythonChecks, read_python};
use crate::read_request::InspectionKind;
use crate::read_result::{SourceFile, UnreadReason, remove_repeated_candidates};
use crate::reading_linker::ReadingLinker;
use crate::repository_map::file_imports::{add_go_imports, add_imports};
use crate::repository_map::go_file_names::GoFileNames;
use crate::repository_map::go_symbols::list_go_symbols;
use crate::repository_map::line_symbols::LineSymbols;
use crate::repository_map::map_signals::MapSignals;
use crate::ruby_syntax::ruby_file_reader::RubyFileReader;
use crate::ruby_syntax::ruby_text::{is_generator_template, to_parsed_text};
use crate::ruby_syntax::template_code::read_template_code;
use crate::rules::RuleError;
use crate::rust_syntax::{RustChecks, RustReadOptions, read_rust};
use crate::static_checks::{ParsedFile, StaticChecks};
use crate::swift_syntax::parse_swift;
use crate::swift_syntax::swift_file_reader::SwiftFileReader;
use crate::syntax_tree::{parse_file, to_tree};
use crate::text_rules::text_patterns::TextPatterns;
use crate::typed_languages::packed_facts::pack_facts;

/// Holds what every file is read with.
pub struct FileReader {
    /// Reuse identical syntax across the workers of this read.
    copies: SourceCopies,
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
    /// Reads the Swift files.
    swift_file_reader: SwiftFileReader,
    /// Holds each name of the Java and Kotlin files once.
    jvm_names: SharedNames,
    /// Holds the rule files that the link of the Java and Kotlin files reads.
    jvm_rule_files: JvmRuleFiles,
    /// Reads the PHP files and the templates.
    php_file_reader: PhpFileReader,
    /// Reads the Ruby files and their templates.
    ruby_file_reader: RubyFileReader,
    /// Says whether the inspection kind uses package calls and manifests.
    should_read_packages: bool,
    /// Says whether the inspection kind reads the package uses of C#, Java and Kotlin and the files of Bundler,
    /// Composer, .NET, Maven and Gradle.
    should_read_build_files: bool,
    /// Quality checks package use once per file, while Tech Stack needs every location.
    is_quality: bool,
    /// Lists the files of the stream that belong to another part of a split read.
    pub declaration_paths: HashSet<String>,
    /// Select checks that depend on the component's template.
    inspection_kind: InspectionKind,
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
            copies: SourceCopies::default(),
            static_checks: StaticChecks::load(inspection_kind, &text_patterns)?,
            python_checks: PythonChecks::load(inspection_kind)?,
            rust_checks: RustChecks::load(inspection_kind)?,
            map_signals: MapSignals::load(&text_patterns)?,
            line_symbols: LineSymbols::load(&text_patterns)?,
            import_resolver,
            csharp_file_reader: CSharpFileReader::load(inspection_kind, &text_patterns)?,
            swift_file_reader: SwiftFileReader::load()?,
            jvm_names: SharedNames::default(),
            jvm_rule_files: JvmRuleFiles::load(inspection_kind)?,
            php_file_reader: PhpFileReader::load(inspection_kind)?,
            ruby_file_reader: RubyFileReader::load(inspection_kind)?,
            inspection_kind,
            is_quality: inspection_kind == InspectionKind::Quality,
            declaration_paths: HashSet::new(),
            should_read_packages: matches!(inspection_kind, InspectionKind::Quality | InspectionKind::Upgrades),
            should_read_build_files,
        })
    }

    /// Keeps what a file of another part of a split read declares. Keep the shared target index across batches.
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
        file_reading.source_file.symbols = RowList::pack(&list_jvm_symbols(root_node, source_text));
        let jvm_facts = read_jvm_facts(root_node, source_text, parsed_file.language, &self.jvm_names);
        file_reading.keep_packed_facts(LinkGroup::Jvm, pack_facts(&jvm_facts));
    }

    /// Returns what the links read once every file is read, and drops the rest of the reader.
    pub fn into_reading_linker(self) -> ReadingLinker {
        ReadingLinker {
            php_file_reader: self.php_file_reader,
            composer_projects: self.import_resolver.composer_projects,
            csharp_file_reader: self.csharp_file_reader,
            dotnet_projects: self.import_resolver.dotnet_projects,
            ruby_file_reader: self.ruby_file_reader,
            ruby_projects: self.import_resolver.ruby_projects,
            swift_file_reader: self.swift_file_reader,
            swift_modules: self.import_resolver.swift_modules,
            jvm_names: self.jvm_names,
            jvm_rule_files: self.jvm_rule_files,
            jvm_workspace_builds: self.import_resolver.jvm_workspace_builds,
            should_read_packages: self.should_read_build_files,
        }
    }

    /// Reads one file or says why the file cannot be read.
    pub fn read(&self, path: String, source_text: &str) -> Result<FileReading, UnreadReason> {
        // Collect Swift declarations with the same prepared syntax tree as a full read.
        let declarations_only = self.declaration_paths.contains(&path);
        if declarations_only && !path.ends_with(".swift") {
            return Ok(self.read_declarations(path, source_text));
        }
        let FileLanguage { name, support } = to_file_language(&path);
        let mut file_reading = FileReading {
            has_declared_names_only: declarations_only,
            source_file: SourceFile {
                hash: ContentHash::new(source_text),
                bytes: source_text.len(),
                lines: source_text.matches('\n').count() + 1,
                language: name.into(),
                path,
                ..SourceFile::default()
            },
            ..FileReading::default()
        };
        self.map_signals.add_signals(source_text, &mut file_reading.source_file);

        // read what a manifest declares
        let path = &file_reading.source_file.path;
        file_reading.package_manifest = self.read_manifest(path, source_text).map(Arc::new);

        // read a language with a grammar as syntax and any other language as lines. a manifest alone ends here
        let mut component_script = match support {
            LanguageSupport::Component(framework) => Some(ComponentScript::read(source_text, framework)),
            _ => None,
        };
        let is_generator_template = name == "ruby" && is_generator_template(path, source_text);
        // Resolve shared syntax separately for each path after the file pass.
        let binding = SourceCopies::binding(support, path, is_generator_template, declarations_only);
        if let Some(key) = binding
            && self.copies.apply(key, &mut file_reading)
        {
            self.static_checks.add_release(
                &mut file_reading.candidates,
                &file_reading.source_file.path,
                source_text,
            );
            return Ok(file_reading);
        }
        // Parse prepared text before resolving names for this path.
        let parsed_root = match support {
            _ if is_generator_template => None,
            LanguageSupport::Syntax(SyntaxLanguage::CSharp) => {
                Some((SyntaxLanguage::CSharp, Rc::new(parse_csharp(source_text)?)))
            }
            LanguageSupport::Syntax(SyntaxLanguage::Ruby) => {
                let parsed_text = to_parsed_text(source_text);
                Some((SyntaxLanguage::Ruby, parse_file(&parsed_text, SyntaxLanguage::Ruby)?))
            }
            // Preserve byte positions while preparing Swift control flow.
            LanguageSupport::Syntax(SyntaxLanguage::Swift) => {
                Some((SyntaxLanguage::Swift, Rc::new(parse_swift(source_text)?)))
            }
            LanguageSupport::Syntax(language) => Some((language, parse_file(source_text, language)?)),
            LanguageSupport::Component(_) => component_script
                .as_mut()
                .and_then(|script| Some((script.to_syntax_language()?, script)))
                .map(|(script_language, component_script)| {
                    Ok((script_language, parse_component(component_script, script_language)?))
                })
                .transpose()?,
            LanguageSupport::Lines | LanguageSupport::Page(_) => None,
            LanguageSupport::ManifestRows => return Ok(file_reading),
        };
        let code_text = component_script
            .as_ref()
            .map_or(source_text, |script| script.code.as_str());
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
            // read a Java, Kotlin, C# or Swift file, whose names are linked after the last file
            Some(parsed_file) if parsed_file.language.is_jvm() => {
                self.read_jvm(source_text, parsed_file, &mut file_reading);
            }
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::CSharp => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.csharp_file_reader
                    .read_file(root_node, source_text, &mut file_reading);
            }
            // read a Ruby file. a file with too many facts counts as unread
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Ruby => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.ruby_file_reader
                    .read_file(root_node, source_text, &mut file_reading)?;
            }

            // the reader keeps the facts of a Swift file for the links
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Swift => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.swift_file_reader.read_file(
                    root_node,
                    source_text,
                    &mut file_reading,
                    self.should_read_build_files && !declarations_only,
                );
            }
            // read a PHP file
            Some(parsed_file) if parsed_file.language == SyntaxLanguage::Php => {
                let root_node = to_tree(parsed_file.syntax_root).root_node();
                self.php_file_reader
                    .read_file(root_node, source_text, &mut file_reading);
            }
            // read a script and a component, whose code stands at the lines of its file
            Some(parsed_file) => {
                self.read_script(code_text, parsed_file, component_script.as_ref(), &mut file_reading);
            }
            None if is_generator_template => {}
            // read a page that names C# types and then the lines of any other file
            None if let LanguageSupport::Page(page_language) = support => {
                self.csharp_file_reader
                    .read_page(page_language, source_text, &mut file_reading);
            }
            None => self.read_lines(name, source_text, &mut file_reading)?,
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
                .unpacked_rows
                .retain(|site| seen.insert((site.package_name.clone(), site.api.clone())));
        }
        // Trace literal job submissions in parsed code only. The trace reads no Java, Kotlin, PHP, C#, Ruby or Swift call.
        let has_traced_jobs = |parsed: &ParsedFile<'_>| {
            !parsed.language.is_jvm()
                && !matches!(
                    parsed.language,
                    SyntaxLanguage::Php | SyntaxLanguage::CSharp | SyntaxLanguage::Ruby | SyntaxLanguage::Swift
                )
        };

        // keep the list only for a file that submits a job
        if let Some(parsed) = parsed_file.filter(has_traced_jobs) {
            let root_node = to_tree(parsed.syntax_root).root_node();
            let submitted_jobs = crate::job_dispatch::submitted_jobs(root_node, code_text);
            if !submitted_jobs.is_empty() {
                let jobs_by_key = &mut file_reading.source_file.jobs_by_key;
                jobs_by_key.get_or_insert_default().submitted_jobs = submitted_jobs;
            }
        }

        // Compact repeated locations after enforcing the existing per-file bound.
        file_reading.call_sites.limit_calls(&file_reading.source_file.path);
        if !self.is_quality && is_python_or_rust {
            file_reading.call_sites.group_repeated_calls();
        }
        file_reading.candidates.extend(self.static_checks.list_candidates(
            &file_reading.source_file.path,
            source_text,
            parsed_file,
        ));
        if let Some(parsed) = parsed_file
            && self.inspection_kind == InspectionKind::Security
            && (component_script.is_some()
                || path_is_framework_script(&file_reading.source_file.path, &self.import_resolver))
        {
            crate::component_syntax::security_checks::check_security(
                &mut file_reading,
                component_script.as_ref(),
                code_text,
                to_tree(parsed.syntax_root).root_node(),
            );
        }
        if self.is_quality
            && let Some(script) = &component_script
        {
            keep_script_candidates(&mut file_reading.candidates, script, code_text);
        }
        // Use the existing deduplication rules for other languages.
        if is_python_or_rust {
            remove_repeated_candidates(&mut file_reading.candidates);
        }
        // Save path-independent facts only after a successful, complete walk.
        if let Some(key) = binding {
            self.copies.remember(key, &file_reading);
        }
        Ok(file_reading)
    }

    /// Reads a file with no grammar from its lines.
    fn read_lines(
        &self,
        language_name: &str,
        source_text: &str,
        file_reading: &mut FileReading,
    ) -> Result<(), UnreadReason> {
        // read the code of a Ruby template. the template declares nothing itself
        if let Some(template_code) = read_template_code(language_name, source_text) {
            return self.ruby_file_reader.read_template(&template_code, file_reading);
        }
        file_reading.source_file.symbols = self.line_symbols.list_symbols(source_text).into();

        // read no import from a template, because a text such as `trans('entities.import')` only looks like one of a
        // script
        if is_template_language(language_name) {
            self.php_file_reader
                .read_template(language_name, source_text, file_reading);
        } else {
            let import_specifiers = self.line_symbols.list_specifiers(source_text);
            add_imports(&mut file_reading.source_file, &import_specifiers, &self.import_resolver);
        }

        Ok(())
    }

    /// Reads a Go file's symbols, its imports and the names that the file uses.
    fn read_go(&self, source_text: &str, parsed_file: ParsedFile<'_>, file_reading: &mut FileReading) {
        let root_node = to_tree(parsed_file.syntax_root).root_node();
        let file_path = file_reading.source_file.path.clone();
        let go_import_specs = list_go_imports(root_node, source_text);
        let go_names = GoNames::read(root_node, source_text);
        file_reading.source_file.symbols = list_go_symbols(root_node, source_text).into();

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
            let source_symbols = &file_reading.source_file.symbols.unpacked_rows;
            Box::new(GoFileNames::new(
                package_name.to_owned(),
                &go_names,
                source_symbols,
                go_file_imports.folder_imports,
            ))
        });
    }
}

#[cfg(test)]
mod tests;
