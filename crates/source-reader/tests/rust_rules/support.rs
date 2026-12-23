//! Writes the manifests of the tests, reads Rust files as one batch of a read does, lists what each file's reading
//! says and checks what a kind's rules see in one library file.

use source_reader::file_reader::FileReader;
use source_reader::file_reading::FileReading;
use source_reader::import_resolver::{ImportResolver, is_resolver_manifest};
use source_reader::read_request::InspectionKind;
use source_reader::read_result::{PackageManifest, SourceFile};
use source_reader::rust_syntax::batch_links::link_rust_files;

use crate::check_lines::to_check_line;

/// Writes the manifest of a package on the 2021 edition. The tables of a second text follow the package table.
macro_rules! to_manifest {
    ($package_name:literal $(, $tables:literal)?) => {
        concat!("[package]\nname = \"", $package_name, "\"\nedition = \"2021\"\n" $(, "\n", $tables)?)
    };
}
pub(crate) use to_manifest;

/// Holds a manifest that declares every crate of the checked sources.
pub const CHECKS_MANIFEST: &str = to_manifest!(
    "parcels",
    "[dependencies]
apalis = \"0.7\"
async-openai = \"0.28\"
axum = \"0.8\"
deadpool-postgres = \"0.14\"
diesel = \"2\"
futures = \"0.3\"
lapin = \"2\"
libloading = \"0.8\"
mongodb = \"3\"
mysql_async = \"0.35\"
other-client = \"1\"
postgres = \"0.19\"
pyo3 = \"0.23\"
rdkafka = \"0.36\"
reqwest = { version = \"0.12\", features = [\"blocking\"] }
rhai = \"1\"
rusqlite = \"0.32\"
scylla = \"0.15\"
sea-orm = \"1\"
sqlx = \"0.8\"
tokio = \"1\"
tokio-cron-scheduler = \"0.13\"
tokio-postgres = \"0.7\"
"
);

/// Holds the readings of one batch.
pub struct BatchReading {
    /// Holds each file's reading.
    file_readings: Vec<Box<FileReading>>,
}

/// Reads a package of one manifest and one library file as one batch.
pub fn read_library(inspection_kind: InspectionKind, manifest_text: &str, lib_text: &str) -> BatchReading {
    let selected_files = [("Cargo.toml", manifest_text), ("src/lib.rs", lib_text)];
    read_files(inspection_kind, &selected_files)
}

/// Reads every file of a selection as one batch.
pub fn read_files(inspection_kind: InspectionKind, selected_files: &[(&str, &str)]) -> BatchReading {
    let batch_paths: Vec<&str> = selected_files.iter().map(|(path, _)| *path).collect();
    read_batch(inspection_kind, selected_files, &batch_paths)
}

/// Reads some files of a selection as one batch. Every batch knows every selected path and every manifest.
pub fn read_batch(
    inspection_kind: InspectionKind,
    selected_files: &[(&str, &str)],
    batch_paths: &[&str],
) -> BatchReading {
    let selected_paths: Vec<String> = selected_files.iter().map(|(path, _)| (*path).to_owned()).collect();
    let manifest_texts: Vec<(String, String)> = selected_files
        .iter()
        .filter(|(path, _)| is_resolver_manifest(path))
        .map(|(path, file_text)| ((*path).to_owned(), (*file_text).to_owned()))
        .collect();

    // resolve imports against every selected path and every manifest
    let import_resolver = ImportResolver::new(&selected_paths, &manifest_texts);
    let file_reader = FileReader::new(inspection_kind, import_resolver).unwrap();

    // read the batch's files and complete them the way the end of a read does
    let mut file_readings: Vec<Box<FileReading>> = selected_files
        .iter()
        .filter(|(path, _)| batch_paths.contains(path))
        .map(|(path, file_text)| Box::new(file_reader.read((*path).to_owned(), file_text).unwrap()))
        .collect();
    link_rust_files(&mut file_readings);
    BatchReading { file_readings }
}

impl BatchReading {
    /// Returns the map entry of one file.
    pub fn source_file(&self, path: &str) -> &SourceFile {
        &self.file_reading(path).source_file
    }

    /// Lists the selected files that a file imports.
    pub fn list_imports(&self, path: &str) -> Vec<&str> {
        self.source_file(path)
            .references
            .iter()
            .map(|reference| &**reference)
            .collect()
    }

    /// Lists the imports of a file that resolve to nothing known.
    pub fn list_unresolved_imports(&self, path: &str) -> Vec<&str> {
        self.source_file(path)
            .unresolved
            .iter()
            .map(|import_path| &**import_path)
            .collect()
    }

    /// Lists the crates that a file names and a manifest accounts for.
    pub fn list_package_names(&self, path: &str) -> Vec<&str> {
        let resolved_packages = &self.source_file(path).resolved_packages;
        resolved_packages.iter().map(|package_name| &**package_name).collect()
    }

    /// Lists a file's calls to items of other selected files, each as `name path:line`.
    pub fn list_calls(&self, path: &str) -> Vec<String> {
        let source_calls = self.source_file(path).calls.iter();
        source_calls
            .map(|source_call| format!("{} {}:{}", source_call.name, source_call.path, source_call.line))
            .collect()
    }

    /// Lists a file's package uses, each as `package name:line api`.
    pub fn list_call_sites(&self, path: &str) -> Vec<String> {
        let call_sites = self.file_reading(path).call_sites.package_call_sites.iter();
        call_sites
            .map(|call_site| {
                // name the crate, the name that the code writes and the path inside the crate
                let (package_name, symbol_name) = (&call_site.package_name, &call_site.symbol_name);
                format!("{package_name} {symbol_name}:{} {}", call_site.line, call_site.api)
            })
            .collect()
    }

    /// Lists a file's candidates, each as `check:line` and what the check saw.
    pub fn list_checks(&self, path: &str) -> Vec<String> {
        let candidates = self.file_reading(path).candidates.iter();
        candidates.map(to_check_line).collect()
    }

    /// Lists the subject of each of a file's candidates, each as `check subject`.
    pub fn list_check_subjects(&self, path: &str) -> Vec<String> {
        let candidates = self.file_reading(path).candidates.iter();
        candidates
            .map(|candidate| format!("{} {}", candidate.check_name, candidate.subject))
            .collect()
    }

    /// Lists a file's symbols, each with its kind, its container, its lines and whether the file exports it.
    pub fn list_symbols(&self, path: &str) -> Vec<String> {
        let source_symbols = self.source_file(path).symbols.iter();
        source_symbols
            .map(|source_symbol| {
                // a symbol with no doc comment and no attribute starts on its own line
                let container_prefix = source_symbol
                    .container
                    .as_deref()
                    .map(|container_name| format!("{container_name}."));
                let start_line = source_symbol.start_line.map_or(source_symbol.line, u32::from);

                // write the kind, the name and the lines
                let visibility = if source_symbol.exported {
                    " exported"
                } else {
                    ""
                };
                format!(
                    "{:?} {}{} {start_line}-{}{visibility}",
                    source_symbol.kind,
                    container_prefix.unwrap_or_default(),
                    source_symbol.name,
                    source_symbol.end_line,
                )
            })
            .collect()
    }

    /// Returns what a manifest declares. A manifest that does not parse declares nothing.
    pub fn package_manifest(&self, path: &str) -> Option<&PackageManifest> {
        self.file_reading(path).package_manifest.as_deref()
    }

    /// Returns the reading of one file.
    fn file_reading(&self, path: &str) -> &FileReading {
        let file_reading = self
            .file_readings
            .iter()
            .find(|file_reading| file_reading.source_file.path == path);
        file_reading.unwrap()
    }
}

/// Writes a library of one async function with its statements on line 2.
pub fn to_library(parameters: &str, statements: &str) -> String {
    format!("pub async fn run({parameters}) {{\n    {statements}\n}}\n")
}

/// Lists the checks that match a library file, each with its line and what the check saw.
pub fn list_library_checks(inspection_kind: InspectionKind, lib_text: &str) -> Vec<String> {
    let batch_reading = read_library(inspection_kind, CHECKS_MANIFEST, lib_text);
    batch_reading.list_checks("src/lib.rs")
}

/// Checks what a kind's rules see in a library file.
pub fn assert_checks(inspection_kind: InspectionKind, lib_text: &str, expected_checks: &[&str]) {
    assert_eq!(
        list_library_checks(inspection_kind, lib_text),
        expected_checks,
        "{lib_text}"
    );
}

/// Checks that a kind's rules see nothing in any of the files.
pub fn assert_no_checks(inspection_kind: InspectionKind, lib_texts: &[&str]) {
    for lib_text in lib_texts {
        assert_checks(inspection_kind, lib_text, &[]);
    }
}
