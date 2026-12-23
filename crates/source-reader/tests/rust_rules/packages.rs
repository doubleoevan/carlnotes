//! Checks the package uses of a Rust file and the dependency declarations of its manifest.

use std::time::{Duration, Instant};

use source_reader::import_resolver::cargo_packages::CargoDependency;
use source_reader::read_request::InspectionKind;
use source_reader::read_result::PackageManifest;

use crate::support::{BatchReading, read_files, read_library, to_manifest};

/// Holds a manifest whose fourteenth line declares `reqwest` under the key `http`.
const RENAMED_MANIFEST: &str = "[package]
name = \"parcel-api\"
version = \"0.1.0\"
edition = \"2021\"

[lib]
path = \"src/lib.rs\"

[features]
default = []

[dependencies]
serde-json = \"1\"
http = { package = \"reqwest\", version = \"0.12\" }
";

/// Returns the declaration of one dependency key in a `Cargo.toml`.
fn find_dependency<'batch>(
    batch_reading: &'batch BatchReading,
    manifest_path: &str,
    dependency_key: &str,
) -> &'batch CargoDependency {
    let Some(PackageManifest::Cargo {
        requires: cargo_dependencies,
        ..
    }) = batch_reading.package_manifest(manifest_path)
    else {
        panic!("{manifest_path} is no Cargo manifest");
    };

    // take the first declaration of the key
    let mut key_dependencies = cargo_dependencies
        .iter()
        .filter(|cargo_dependency| cargo_dependency.dependency_key == dependency_key);
    key_dependencies.next().unwrap()
}

#[test]
fn joins_a_renamed_dependency_under_its_key() {
    let lib_text =
        "pub fn run() {\n    let client = http::Client::new();\n    let text = serde_json::to_string(&1);\n}\n";
    let batch_reading = read_library(InspectionKind::Upgrades, RENAMED_MANIFEST, lib_text);
    let expected_call_sites = ["reqwest http:2 Client::new", "serde-json serde_json:3 to_string"];
    assert_eq!(batch_reading.list_call_sites("src/lib.rs"), expected_call_sites);

    // the declaration keeps its key, the crate's own name and its line
    let http_dependency = find_dependency(&batch_reading, "Cargo.toml", "http");
    assert_eq!(http_dependency.package_name, "reqwest");
    assert_eq!(http_dependency.code_name, "http");
    assert_eq!(http_dependency.requirement.as_deref(), Some("0.12"));
    assert_eq!(http_dependency.line, 14);
}

#[test]
fn joins_a_rename_that_the_workspace_root_declares() {
    let root_text = "[workspace]\nmembers = [\"crates/api\"]\n\n[workspace.dependencies]\n\
                     http = { package = \"reqwest\", version = \"0.12\" }\n";
    let member_text = to_manifest!("api", "[dependencies]\nhttp = { workspace = true }\n");
    let selected_files = [
        ("Cargo.toml", root_text),
        ("crates/api/Cargo.toml", member_text),
        (
            "crates/api/src/lib.rs",
            "pub fn run() {\n    let client = http::Client::new();\n}\n",
        ),
    ];
    let batch_reading = read_files(InspectionKind::Upgrades, &selected_files);
    assert_eq!(
        batch_reading.list_call_sites("crates/api/src/lib.rs"),
        ["reqwest http:2 Client::new"]
    );

    // the member's declaration names the crate and both lines that declare it
    let http_dependency = find_dependency(&batch_reading, "crates/api/Cargo.toml", "http");
    assert_eq!(http_dependency.package_name, "reqwest");
    assert_eq!(http_dependency.requirement.as_deref(), Some("0.12"));
    assert_eq!((http_dependency.line, http_dependency.workspace_line), (6, Some(5)));
}

#[test]
fn leaves_a_crate_with_its_own_library_name_out() {
    let manifest_text = to_manifest!("parcel-api", "[dependencies]\nmd-5 = \"0.10\"\n");
    let lib_text = "use md5::Md5;\npub fn run() {\n    let hasher = Md5::new();\n}\n";
    let batch_reading = read_library(InspectionKind::Upgrades, manifest_text, lib_text);
    assert!(batch_reading.list_call_sites("src/lib.rs").is_empty());
    assert_eq!(batch_reading.list_unresolved_imports("src/lib.rs"), ["md5"]);
}

#[test]
fn joins_a_crate_that_several_tables_declare() {
    let manifest_text = to_manifest!(
        "parcel-api",
        "[dependencies]\ntokio = { version = \"1\", features = [\"rt\"] }\n\n[dev-dependencies]\n\
         tokio = { version = \"1\", features = [\"macros\"] }\n\n[target.'cfg(unix)'.dependencies]\ntokio = \"1\"\n"
    );
    let lib_text = "pub fn run() {\n    tokio::spawn(async {});\n}\n";
    let batch_reading = read_library(InspectionKind::Upgrades, manifest_text, lib_text);
    assert_eq!(batch_reading.list_call_sites("src/lib.rs"), ["tokio tokio:2 spawn"]);
}

#[test]
fn reads_thousands_of_calls_to_a_crate_that_thousands_of_tables_declare() {
    let kettle_tables: String = (0..5000)
        .map(|table_index| format!("[target.a{table_index}.dependencies]\nkettle = \"1\"\n"))
        .collect();
    let manifest_text = format!("{}\n{kettle_tables}", to_manifest!("parcel-api"));
    let lib_text = format!("pub fn run() {{\n{}}}\n", "    kettle::boil();\n".repeat(5000));

    // a search of every declaration for each call takes minutes. the calls arrive as one call site with many lines
    let started_at = Instant::now();
    let batch_reading = read_library(InspectionKind::Upgrades, &manifest_text, &lib_text);
    assert_eq!(batch_reading.list_call_sites("src/lib.rs"), ["kettle kettle:2 boil"]);
    assert!(started_at.elapsed() < Duration::from_secs(30));
}

#[test]
fn joins_neither_of_two_crates_under_one_code_name() {
    let manifest_text = to_manifest!(
        "parcel-api",
        "[dependencies]\nhttp = { package = \"reqwest\", version = \"0.12\" }\n\n[dev-dependencies]\nhttp = \"1\"\n"
    );
    let lib_text = "pub fn run() {\n    let client = http::Client::new();\n}\n";
    let batch_reading = read_library(InspectionKind::Upgrades, manifest_text, lib_text);
    assert!(batch_reading.list_call_sites("src/lib.rs").is_empty());
}

#[test]
fn lists_a_method_a_macro_a_derive_and_an_attribute_as_uses() {
    let manifest_text = to_manifest!(
        "parcel-api",
        "[dependencies]\nreqwest = \"0.12\"\nserde = \"1\"\nserde_json = \"1\"\ntokio = \"1\"\nthiserror = \"2\"\n"
    );
    let lib_text = "use serde::Serialize;

#[derive(Debug, Serialize, thiserror::Error)]
pub struct Parcel;

#[tokio::main]
pub async fn run(address: &str) {
    let client = reqwest::Client::new();
    let reply = client.get(address).send().await;
    let body = serde_json::json!({ \"id\": 1 });
}
";
    let batch_reading = read_library(InspectionKind::Upgrades, manifest_text, lib_text);
    let expected_call_sites = [
        "serde Serialize:3 Serialize",
        "thiserror thiserror:3 Error",
        "tokio tokio:6 main",
        "reqwest reqwest:8 Client::new",
        "reqwest client:9 Client::get",
        "serde_json serde_json:10 json!",
    ];
    assert_eq!(batch_reading.list_call_sites("src/lib.rs"), expected_call_sites);
}

#[test]
fn joins_no_use_to_a_workspace_dependency_that_no_selected_root_declares() {
    let manifest_text = to_manifest!("parcel-api", "[dependencies]\nhttp = { workspace = true }\n");
    let lib_text = "pub fn run() {\n    let client = http::Client::new();\n}\n";
    let batch_reading = read_library(InspectionKind::Upgrades, manifest_text, lib_text);
    assert!(batch_reading.list_call_sites("src/lib.rs").is_empty());

    // the key still accounts for the name, so the path is no unresolved import
    assert_eq!(batch_reading.list_package_names("src/lib.rs"), ["http"]);
    assert!(batch_reading.list_unresolved_imports("src/lib.rs").is_empty());
}

#[test]
fn lists_no_manifest_for_a_cargo_toml_that_does_not_parse() {
    let batch_reading = read_library(InspectionKind::Upgrades, "[package\nname = ", "pub fn run() {}\n");
    assert!(batch_reading.package_manifest("Cargo.toml").is_none());
}
