//! Checks that the reader and the pipeline name the same resolver manifests. The pipeline streams those files
//! first, and the reader takes only the leading files of a stream as manifests.

use std::fs;
use std::path::Path;

use regex::Regex;
use source_reader::import_resolver::is_resolver_manifest;

/// Names each resolver manifest of both lists and file names close to them that neither list holds.
const FILE_NAMES: [&str; 38] = [
    "package.json",
    "pnpm-workspace.yaml",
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
    "Clinic.slnf",
    "Clinic.Rules.fsproj",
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
];

#[test]
fn names_the_same_resolver_manifests_as_the_pipeline() {
    // read the pattern between the slashes of the pipeline's regular expression
    let pipeline_path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/pipeline/inspections/sourceReader.ts");
    let pipeline_text = fs::read_to_string(pipeline_path).unwrap();
    let (_, after_name) = pipeline_text.split_once("const RESOLVER_MANIFEST_PATTERN =").unwrap();
    let (_, after_slash) = after_name.split_once('/').unwrap();
    let (pattern_text, _) = after_slash.split_once("/\n").unwrap();
    let pipeline_pattern = Regex::new(pattern_text).unwrap();

    // compare the two lists on each name, at the root and inside a folder
    let mut manifest_count = 0;
    for file_name in FILE_NAMES {
        for path in [file_name.to_owned(), format!("services/api/{file_name}")] {
            assert_eq!(is_resolver_manifest(&path), pipeline_pattern.is_match(&path), "{path}");
        }
        manifest_count += usize::from(is_resolver_manifest(file_name));
    }

    // fail if the lists stop naming the manifests. two lists that name nothing also agree
    assert_eq!(manifest_count, 22);
}
