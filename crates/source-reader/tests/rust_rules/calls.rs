//! Checks the calls that a Rust file lists to the items of other selected files.

use source_reader::read_request::InspectionKind;
use source_reader::repository_map::file_imports::MAXIMUM_CALLS;

use crate::support::{read_batch, read_files, to_manifest};

/// Holds the manifest of the crate that calls the store.
const API_MANIFEST: &str = to_manifest!("api", "[dependencies]\nstore = { path = \"../store\" }\n");

/// Holds the manifest of the store crate.
const STORE_MANIFEST: &str = to_manifest!("store");

/// Holds the path of the store's library root, which exports the store's items again.
const FACADE_PATH: &str = "crates/store/src/lib.rs";

/// Holds the path of the file whose calls a test reads.
const HANDLERS_PATH: &str = "crates/api/src/handlers.rs";

/// Lists two crates: a store behind a facade and a handler file with the given text.
fn to_selected_files<'text>(facade_text: &'text str, handlers_text: &'text str) -> [(&'text str, &'text str); 6] {
    [
        ("crates/api/Cargo.toml", API_MANIFEST),
        ("crates/api/src/lib.rs", "mod handlers;\n"),
        (HANDLERS_PATH, handlers_text),
        ("crates/store/Cargo.toml", STORE_MANIFEST),
        (FACADE_PATH, facade_text),
        (
            "crates/store/src/parcels.rs",
            "pub struct Parcel;\nimpl Parcel {\n    pub fn new() -> Self {\n        Self\n    }\n}\n\
             pub fn fetch_parcel(id: u64) {}\n",
        ),
    ]
}

#[test]
fn lists_a_call_through_a_facade_on_the_facade() {
    let facade_text = "mod parcels;\npub use parcels::fetch_parcel;\n";
    let handlers_text = "pub fn show(id: u64) {\n    store::fetch_parcel(id);\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["fetch_parcel crates/store/src/lib.rs:2"]
    );

    // the facade imports the module and the module's file lists the function as exported
    assert_eq!(batch_reading.list_imports(FACADE_PATH), ["crates/store/src/parcels.rs"]);
    let parcels_symbols = batch_reading.list_symbols("crates/store/src/parcels.rs");
    assert!(
        parcels_symbols.contains(&"Function fetch_parcel 7-7 exported".to_owned()),
        "{parcels_symbols:?}"
    );
}

#[test]
fn names_the_type_of_an_associated_function() {
    // the facade declares a function named new of its own, which the call does not name
    let facade_text = "mod parcels;\npub use parcels::Parcel;\npub fn new() {}\n";
    let handlers_text = "use store::Parcel;\npub fn show() {\n    let parcel = Parcel::new();\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["Parcel crates/store/src/lib.rs:3"]
    );
}

#[test]
fn lists_a_bare_call_under_a_glob_import() {
    let facade_text = "mod parcels;\npub use parcels::{Parcel, fetch_parcel};\n";
    let handlers_text = "use store::*;\nfn helper() {}\npub fn show(id: u64) -> Result<u64, ()> {\n    \
                         fetch_parcel(id);\n    Parcel::new();\n    helper();\n    Ok(id)\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(batch_reading.list_imports(HANDLERS_PATH), [FACADE_PATH]);

    // a local function and a prelude name are no items of the glob
    let expected_calls = [
        "fetch_parcel crates/store/src/lib.rs:4",
        "Parcel crates/store/src/lib.rs:5",
    ];
    assert_eq!(batch_reading.list_calls(HANDLERS_PATH), expected_calls);
}

#[test]
fn lists_a_call_once_under_a_repeated_glob_import() {
    let facade_text = "mod parcels;\npub use parcels::fetch_parcel;\n";
    let handlers_text = "use store::*;\nuse store::*;\npub fn show(id: u64) {\n    fetch_parcel(id);\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["fetch_parcel crates/store/src/lib.rs:4"]
    );
}

#[test]
fn lists_a_call_under_a_prelude_module_two_facades_deep() {
    let selected_files = [
        ("Cargo.toml", STORE_MANIFEST),
        ("src/lib.rs", "mod prelude;\nmod store;\nmod handlers;\n"),
        ("src/prelude.rs", "pub use crate::store::*;\n"),
        (
            "src/store/mod.rs",
            "mod parcels;\npub use self::parcels::fetch_parcel;\n",
        ),
        ("src/store/parcels.rs", "pub fn fetch_parcel(id: u64) {}\n"),
        (
            "src/handlers.rs",
            "use crate::prelude::*;\npub fn show(id: u64) {\n    fetch_parcel(id);\n}\n",
        ),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(
        batch_reading.list_calls("src/handlers.rs"),
        ["fetch_parcel src/prelude.rs:3"]
    );
    assert_eq!(batch_reading.list_imports("src/prelude.rs"), ["src/store/mod.rs"]);
    assert_eq!(batch_reading.list_imports("src/store/mod.rs"), ["src/store/parcels.rs"]);
}

#[test]
fn names_the_item_behind_a_renamed_export() {
    let facade_text = "mod parcels;\npub use parcels::fetch_parcel as fetch;\n";
    let handlers_text = "pub fn show(id: u64) {\n    store::fetch(id);\n}\n";
    let selected_files = to_selected_files(facade_text, handlers_text);
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["fetch_parcel crates/store/src/lib.rs:2"]
    );

    // a facade in another batch leaves the call under the name that the handler wrote
    let split_batch_reading = read_batch(InspectionKind::Performance, &selected_files, &[HANDLERS_PATH]);
    assert_eq!(
        split_batch_reading.list_calls(HANDLERS_PATH),
        ["fetch crates/store/src/lib.rs:2"]
    );
    assert_eq!(split_batch_reading.list_imports(HANDLERS_PATH), [FACADE_PATH]);
}

#[test]
fn names_the_item_behind_a_renamed_export_under_a_glob() {
    let facade_text = "mod parcels;\npub use parcels::fetch_parcel as fetch;\n";
    let handlers_text = "use store::*;\npub fn show(id: u64) {\n    fetch(id);\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["fetch_parcel crates/store/src/lib.rs:3"]
    );
}

#[test]
fn names_the_item_that_one_file_renames_twice() {
    // the name that the handler calls leads to a new name inside a module of the same file
    let facade_text = "mod parcels;\nmod inner {\n    pub use super::parcels::fetch_parcel as load;\n}\npub use inner::load as fetch;\n";
    let handlers_text = "pub fn show(id: u64) {\n    store::fetch(id);\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert_eq!(
        batch_reading.list_calls(HANDLERS_PATH),
        ["fetch_parcel crates/store/src/lib.rs:2"]
    );
}

#[test]
fn lists_no_call_for_a_method_on_a_value_of_unknown_type() {
    let facade_text = "mod parcels;\npub use parcels::Parcel;\n";
    let handlers_text = "pub fn show(parcel: Unknown) {\n    parcel.fetch_parcel();\n    parcel.new();\n}\n";
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, handlers_text),
    );
    assert!(batch_reading.list_calls(HANDLERS_PATH).is_empty());
}

#[test]
fn stops_at_the_limit_of_calls_in_one_file() {
    let facade_text = "mod parcels;\npub use parcels::fetch_parcel;\n";
    let call_lines = "    store::fetch_parcel(1);\n".repeat(MAXIMUM_CALLS + 50);
    let handlers_text = format!("pub fn show() {{\n{call_lines}}}\n");
    let batch_reading = read_files(
        InspectionKind::Performance,
        &to_selected_files(facade_text, &handlers_text),
    );
    assert_eq!(batch_reading.list_calls(HANDLERS_PATH).len(), MAXIMUM_CALLS);
}
