//! Checks that the reader and the pipeline name the same resolver manifests. The pipeline streams those files
//! first, and the reader takes only the leading files of a stream as manifests.

use std::fs;
use std::path::Path;

use regex::Regex;
use source_reader::import_resolver::is_resolver_manifest;

/// Names each resolver manifest of both lists and file names close to them that neither list holds. The files that
/// declare gems have a check of their own on both sides, because a class can be in a file named `gems.rb`.
const FILE_NAMES: [&str; 62] = [
    "package.json",
    "pnpm-workspace.yaml",
    "auto-imports.d.ts",
    "components.d.ts",
    "composer.json",
    "jsconfig.json",
    "tsconfig.json",
    "tsconfig.base.json",
    "go.mod",
    "go.work",
    "pyproject.toml",
    "__init__.py",
    "Cargo.toml",
    "pom.xml",
    "settings.gradle",
    "settings.gradle.kts",
    "build.gradle",
    "build.gradle.kts",
    "Clinic.Api.csproj",
    "Directory.Build.props",
    "Directory.Build.targets",
    "Shared.projitems",
    "Clinic.sln",
    "Clinic.slnx",
    "packages.config",
    "config/application.rb",
    "config/initializers/zeitwerk.rb",
    "config/initializers/01_autoload_paths.rb",
    "Clinic.slnf",
    "Clinic.Rules.fsproj",
    "vite.config.ts",
    "vite.config.build.mjs",
    "electron.vite.config.ts",
    "svelte.config.js",
    "nuxt.config.ts",
    "vue.config.js",
    "quasar.config.js",
    "quasar.conf.js",
    "webpack.base.conf.js",
    "vite.config.json",
    "vitest.config.ts",
    "next.config.js",
    "gradle.properties",
    "gradle.lockfile",
    "libs.versions.toml",
    "plugin.gradle.kts",
    "build.gradle.kts.bak",
    "settings.gradle.groovy",
    "xpom.xml",
    "pom.xml.versionsBackup",
    "package.json5",
    "go.sum",
    "tsconfig.json.bak",
    "setup.py",
    "Cargo.lock",
    "OrderService.java",
    "Gemfile.lock",
    "Rakefile",
    "config/puma.rb",
    "config/initializers/mail.rb",
    "myconfig/application.rb",
    "myconfig/initializers/zeitwerk.rb",
];

/// Read one of the two patterns that decide which files lead the stream.
fn read_pattern(file_name: &str, declaration: &str) -> Regex {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/pipeline/inspections");
    let pipeline_text = fs::read_to_string(folder.join(file_name)).unwrap();
    let (_, after_name) = pipeline_text.split_once(declaration).unwrap();
    let (_, after_slash) = after_name.split_once('/').unwrap();
    let (pattern_text, _) = after_slash.split_once("/\n").unwrap();
    Regex::new(pattern_text).unwrap()
}

#[test]
fn names_the_same_resolver_manifests_as_the_pipeline() {
    let manifests = read_pattern("sourceReader.ts", "const RESOLVER_MANIFEST_PATTERN =");
    let settings = read_pattern("componentFiles.ts", "const COMPONENT_SETTINGS_PATTERN =");

    // compare the two lists on each name, at the root and inside a folder
    let mut manifest_count = 0;
    for file_name in FILE_NAMES {
        for path in [file_name.to_owned(), format!("services/api/{file_name}")] {
            assert_eq!(
                is_resolver_manifest(&path),
                manifests.is_match(&path) || settings.is_match(&path),
                "{path}"
            );
        }
        manifest_count += usize::from(is_resolver_manifest(file_name));
    }

    // fail if the lists stop naming the manifests. two lists that name nothing also agree
    assert_eq!(manifest_count, 37);
}
