//! Names each file's language and says how the source reader supports the language.

use ast_grep_language::{LanguageExt, SupportLang};
use tree_sitter::Language;

use crate::component_syntax::component_script::ComponentFramework;
use crate::repository_path::to_file_name;

/// Says how the source reader reads a language.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LanguageSupport {
    /// Reads syntax with a grammar for symbols, imports, calls and syntax rules.
    Syntax(SyntaxLanguage),
    /// Reads a component's scripts and its template as one script. A component in a language with no grammar is read
    /// as lines.
    Component(ComponentFramework),
    /// Reads lines with text rules.
    Lines,
    /// Reads lines with text rules, and the types of C# files that the page names.
    Page(PageLanguage),
    /// Reads only the rows that the file declares as a manifest. The file is never parsed. Its map entry holds no
    /// symbols, imports or calls, and the file has no candidates.
    ManifestRows,
}

/// Names a kind of page or window whose code a C# file holds.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PageLanguage {
    /// Reads `.cshtml` and `.razor`.
    Razor,
    /// Reads `.xaml` and `.axaml`.
    Xaml,
    /// Reads `.aspx`, `.ascx` and `.master`.
    WebForms,
}

/// Names a language that the source reader has a grammar for.
#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
pub enum SyntaxLanguage {
    /// Reads `.ts`, `.mts` and `.cts`.
    TypeScript,
    /// Reads `.tsx`.
    Tsx,
    /// Reads `.js`, `.jsx`, `.mjs` and `.cjs`.
    JavaScript,
    /// Reads `.go`.
    Go,
    /// Reads Python modules and package initializers.
    Python,
    /// Reads `.rs`.
    Rust,
    /// Reads `.java`.
    Java,
    /// Reads `.kt` and `.kts`.
    Kotlin,
    /// Reads `.php`, `.phtml` and the endings of Drupal's PHP files, such as `.module`.
    Php,
    /// Reads `.cs`.
    CSharp,
}

impl SyntaxLanguage {
    /// Returns the language in ast-grep, which the ast-grep rules need. C# has none, because the crate has its own C#
    /// grammar.
    pub fn to_ast_grep_language(self) -> Option<SupportLang> {
        match self {
            Self::TypeScript => Some(SupportLang::TypeScript),
            Self::Tsx => Some(SupportLang::Tsx),
            Self::JavaScript => Some(SupportLang::JavaScript),
            Self::Go => Some(SupportLang::Go),
            Self::Python => Some(SupportLang::Python),
            Self::Rust => Some(SupportLang::Rust),
            Self::Java => Some(SupportLang::Java),
            Self::Kotlin => Some(SupportLang::Kotlin),
            Self::Php => Some(SupportLang::Php),
            Self::CSharp => None,
        }
    }

    /// Returns the grammar's own language, which the parser and the field numbers come from. The PHP grammar of
    /// ast-grep reads no HTML outside `<?php`, so a PHP page needs the other grammar of the same crate.
    pub fn to_parser_language(self) -> Language {
        match (self, self.to_ast_grep_language()) {
            (Self::Php, _) => tree_sitter_php::LANGUAGE_PHP.into(),
            (_, Some(grammar)) => grammar.get_ts_language(),
            (_, None) => tree_sitter_c_sharp::LANGUAGE.into(),
        }
    }

    /// Says whether the language is Java or Kotlin.
    pub fn is_jvm(self) -> bool {
        matches!(self, Self::Java | Self::Kotlin)
    }
}

/// Holds a file's language name and how the source reader supports the language.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct FileLanguage {
    /// Holds the name that the map entry shows.
    pub name: &'static str,
    /// Says how the language is read.
    pub support: LanguageSupport,
}

/// Picks a file's language from its name.
pub fn to_file_language(path: &str) -> FileLanguage {
    // read a Gradle build script in Kotlin as a manifest
    let file_name = to_file_name(path).to_ascii_lowercase();
    if file_name.ends_with(".gradle.kts") {
        return FileLanguage {
            name: "kotlin",
            support: LanguageSupport::ManifestRows,
        };
    }

    // read a Blade template as lines. the PHP grammar reads one as a single text and reports no error
    if file_name.ends_with(".blade.php") {
        return FileLanguage {
            name: "blade",
            support: LanguageSupport::Lines,
        };
    }

    // pick a language with a grammar by the file's extension
    let extension = file_name.rsplit_once('.').map_or("", |(_, extension)| extension);
    let syntax_language = match extension {
        "ts" | "mts" | "cts" => Some(("typescript", SyntaxLanguage::TypeScript)),
        "tsx" => Some(("tsx", SyntaxLanguage::Tsx)),
        "js" | "jsx" | "mjs" | "cjs" => Some(("javascript", SyntaxLanguage::JavaScript)),
        "py" => Some(("python", SyntaxLanguage::Python)),
        "go" => Some(("go", SyntaxLanguage::Go)),
        "rs" => Some(("rust", SyntaxLanguage::Rust)),
        "java" => Some(("java", SyntaxLanguage::Java)),
        "kt" | "kts" => Some(("kotlin", SyntaxLanguage::Kotlin)),
        "php" | "phtml" | "module" | "install" | "theme" | "profile" | "engine" | "inc" => {
            Some(("php", SyntaxLanguage::Php))
        }
        "cs" => Some(("csharp", SyntaxLanguage::CSharp)),
        _ => None,
    };
    if let Some((language_name, language)) = syntax_language {
        return FileLanguage {
            name: language_name,
            support: LanguageSupport::Syntax(language),
        };
    }

    // read a page of .NET as lines, with the C# types that it names
    let page_language = match extension {
        "cshtml" | "razor" => Some(("razor", PageLanguage::Razor)),
        "xaml" | "axaml" => Some(("xaml", PageLanguage::Xaml)),
        "aspx" | "ascx" | "master" => Some(("webforms", PageLanguage::WebForms)),
        _ => None,
    };
    if let Some((language_name, language)) = page_language {
        return FileLanguage {
            name: language_name,
            support: LanguageSupport::Page(language),
        };
    }

    // read a component as a script, and every other language as lines
    let support = match extension {
        "vue" => LanguageSupport::Component(ComponentFramework::Vue),
        "svelte" => LanguageSupport::Component(ComponentFramework::Svelte),
        _ => LanguageSupport::Lines,
    };
    FileLanguage {
        name: to_line_language_name(&file_name, extension),
        support,
    }
}

/// Names a language that the source reader has no grammar for.
fn to_line_language_name(file_name: &str, extension: &str) -> &'static str {
    match extension {
        // programming languages
        "rb" => "ruby",
        "scala" => "scala",
        "swift" => "swift",
        "m" | "mm" => "objective-c",
        "c" | "h" => "c",
        "cc" | "cpp" | "cxx" | "hpp" => "cpp",
        "fs" => "fsharp",
        "ex" | "exs" => "elixir",
        "erl" => "erlang",
        "clj" => "clojure",
        "dart" => "dart",
        "lua" => "lua",
        "zig" => "zig",
        "sh" | "bash" | "zsh" => "shell",
        "pl" => "perl",
        "r" => "r",
        // pages and styles
        "vue" => "vue",
        "svelte" => "svelte",
        "astro" => "astro",
        "twig" => "twig",
        "html" => "html",
        "css" => "css",
        "scss" => "scss",
        "sass" => "sass",
        "less" => "less",
        // settings and schemas
        "json" | "jsonc" => "json",
        "yaml" | "yml" => "yaml",
        "toml" => "toml",
        "ini" | "cfg" | "conf" | "properties" => "ini",
        "xml" | "csproj" | "props" | "targets" | "projitems" | "slnx" | "config" => "xml",
        "gradle" => "gradle",
        "mod" => "go-module",
        "sql" => "sql",
        "graphql" | "gql" => "graphql",
        "proto" => "protobuf",
        "prisma" => "prisma",
        "thrift" => "thrift",
        "avsc" => "avro",
        // documents, and files named for their tool
        "md" | "mdx" => "markdown",
        _ if file_name.starts_with("dockerfile") || extension == "dockerfile" => "dockerfile",
        _ if file_name.starts_with("procfile") => "procfile",
        _ => "text",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_grammar_by_extension() {
        for (path, language) in [
            ("src/index.ts", SyntaxLanguage::TypeScript),
            ("src/index.MTS", SyntaxLanguage::TypeScript),
            ("src/App.tsx", SyntaxLanguage::Tsx),
            ("src/App.jsx", SyntaxLanguage::JavaScript),
            ("cmd/main.go", SyntaxLanguage::Go),
            ("jobs/worker.py", SyntaxLanguage::Python),
            ("src/main/java/com/acme/Order.java", SyntaxLanguage::Java),
            ("src/main/kotlin/com/acme/Order.kt", SyntaxLanguage::Kotlin),
            ("scripts/release.main.kts", SyntaxLanguage::Kotlin),
            ("app/Models/Order.php", SyntaxLanguage::Php),
            ("views/order/list.phtml", SyntaxLanguage::Php),
            ("modules/shop/shop.module", SyntaxLanguage::Php),
            ("modules/shop/shop.install", SyntaxLanguage::Php),
            ("themes/shop/shop.theme", SyntaxLanguage::Php),
            ("src/Clinic.Api/Program.cs", SyntaxLanguage::CSharp),
        ] {
            assert_eq!(
                to_file_language(path).support,
                LanguageSupport::Syntax(language),
                "{path}"
            );
        }
    }

    #[test]
    fn reads_a_gradle_build_script_in_kotlin_as_a_manifest() {
        for path in ["build.gradle.kts", "api/settings.gradle.kts", "plugins/Shop.gradle.kts"] {
            let file_language = to_file_language(path);
            assert_eq!(file_language.name, "kotlin", "{path}");
            assert_eq!(file_language.support, LanguageSupport::ManifestRows, "{path}");
        }
    }

    #[test]
    fn picks_the_page_language_by_extension() {
        for (path, name, language) in [
            ("Views/Home/Index.cshtml", "razor", PageLanguage::Razor),
            ("Pages/Visits.razor", "razor", PageLanguage::Razor),
            ("Views/MainWindow.axaml", "xaml", PageLanguage::Xaml),
            ("Site.Master", "webforms", PageLanguage::WebForms),
        ] {
            let file_language = to_file_language(path);
            assert_eq!(file_language.name, name, "{path}");
            assert_eq!(file_language.support, LanguageSupport::Page(language), "{path}");
        }
    }

    #[test]
    fn names_a_file_with_no_grammar() {
        for (path, name) in [
            ("jobs/worker.rb", "ruby"),
            ("deploy/Dockerfile", "dockerfile"),
            ("api.Dockerfile", "dockerfile"),
            ("Procfile", "procfile"),
            ("go.mod", "go-module"),
            ("resources/views/orders/Index.Blade.php", "blade"),
            ("templates/order/index.html.twig", "twig"),
            ("src/Api/Api.csproj", "xml"),
            ("LICENSE", "text"),
        ] {
            let file_language = to_file_language(path);
            assert_eq!(file_language.name, name, "{path}");
            assert_eq!(file_language.support, LanguageSupport::Lines);
        }
    }
}
