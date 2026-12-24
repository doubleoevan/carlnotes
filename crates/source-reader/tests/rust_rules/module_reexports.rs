//! Checks the paths that reach a module through a file that exports the module again.

use source_reader::read_request::InspectionKind;

use crate::support::{read_batch, read_files, to_manifest};

/// Holds the manifest of the package that each test reads.
const PACKAGE_MANIFEST: &str = to_manifest!("app");

/// Holds the path of the file that exports the orders module again.
const FACADE_PATH: &str = "src/services.rs";

/// Holds the path of the orders module.
const ORDERS_PATH: &str = "src/services/inner/orders.rs";

/// Lists a program, a facade with the given text and the modules that the facade can export again.
fn to_selected_files<'text>(main_text: &'text str, facade_text: &'text str) -> [(&'text str, &'text str); 6] {
    [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/main.rs", main_text),
        (FACADE_PATH, facade_text),
        ("src/services/inner.rs", "pub mod orders;\npub mod parcels;\n"),
        (ORDERS_PATH, "pub const LIMIT: usize = 3;\npub fn run() {}\n"),
        ("src/services/inner/parcels.rs", "pub struct Parcel;\n"),
    ]
}

#[test]
fn names_the_module_file_in_a_call_through_a_facade() {
    for (facade_text, call_path) in [
        ("mod inner;\npub use inner::orders;\n", "services::orders::run"),
        ("mod inner;\npub use inner::orders as sales;\n", "services::sales::run"),
        (
            "mod inner;\nmod api {\n    pub use super::inner::orders;\n}\npub use api::orders as sales;\n",
            "services::sales::run",
        ),
        (
            "mod inner;\npub use inner::{orders, parcels};\n",
            "services::orders::run",
        ),
        ("mod inner;\npub use inner::*;\n", "services::orders::run"),
    ] {
        let main_text = format!("mod services;\nfn main() {{\n    {call_path}();\n}}\n");
        let batch_reading = read_files(InspectionKind::Performance, &to_selected_files(&main_text, facade_text));
        let expected_calls = ["run src/services/inner/orders.rs:3"];
        assert_eq!(batch_reading.list_calls("src/main.rs"), expected_calls, "{facade_text}");

        // both files are imports, so a change to either one reaches the caller
        assert_eq!(
            batch_reading.list_imports("src/main.rs"),
            [FACADE_PATH, ORDERS_PATH],
            "{facade_text}"
        );
    }
}

#[test]
fn follows_a_limited_number_of_bytes_of_the_names_that_a_facade_exports() {
    // the module with the long name exports the orders module again
    let long_name = "a".repeat(400);
    let main_text = "mod services;\nfn main() {\n    services::orders::run();\n}\n";
    let inner_text = format!("pub mod orders;\npub mod {long_name} {{\n    pub use super::orders;\n}}\n");
    for (name_count, called_path) in [(10, ORDERS_PATH), (10_000, FACADE_PATH)] {
        let exported_names: Vec<String> = (0..name_count).map(|name_index| format!("name{name_index}")).collect();
        let facade_text = format!(
            "mod inner;\npub use inner::{long_name}::{{orders, {}}};\n",
            exported_names.join(", ")
        );

        // each exported name takes the bytes of its whole path, and the reader starts with the last name
        let mut selected_files = to_selected_files(main_text, &facade_text);
        selected_files[3].1 = &inner_text;
        let batch_reading = read_files(InspectionKind::Performance, &selected_files);
        let expected_calls = [format!("run {called_path}:3")];
        assert_eq!(batch_reading.list_calls("src/main.rs"), expected_calls, "{name_count}");
    }
}

#[test]
fn imports_the_module_file_of_a_value_that_is_not_called() {
    let facade_text = "mod inner;\npub use inner::orders;\n";
    for value_path in ["services::orders::run", "services::orders::LIMIT"] {
        let main_text = format!("mod services;\nfn main() {{\n    let value = {value_path};\n}}\n");
        let batch_reading = read_files(InspectionKind::Quality, &to_selected_files(&main_text, facade_text));

        // the module's file is an import and no call
        assert_eq!(
            batch_reading.list_imports("src/main.rs"),
            [FACADE_PATH, ORDERS_PATH],
            "{value_path}"
        );
        assert!(batch_reading.list_calls("src/main.rs").is_empty(), "{value_path}");
    }
}

#[test]
fn reaches_a_module_that_a_library_exports_again() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/main.rs", "fn main() {\n    app::orders::run();\n}\n"),
        ("src/lib.rs", "mod inner;\npub use inner::orders;\n"),
        ("src/inner.rs", "pub mod orders;\n"),
        ("src/inner/orders.rs", "pub fn run() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(batch_reading.list_calls("src/main.rs"), ["run src/inner/orders.rs:2"]);
    assert_eq!(
        batch_reading.list_imports("src/main.rs"),
        ["src/inner/orders.rs", "src/lib.rs"]
    );
}

#[test]
fn reaches_a_module_two_facades_deep() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        (
            "src/main.rs",
            "mod api;\nmod orders;\nmod store;\nfn main() {\n    api::sales::run();\n}\n",
        ),
        ("src/api.rs", "pub use crate::store::records as sales;\n"),
        ("src/store.rs", "pub use crate::orders as records;\n"),
        ("src/orders.rs", "pub fn run() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(batch_reading.list_calls("src/main.rs"), ["run src/orders.rs:5"]);
}

#[test]
fn names_the_item_that_a_facade_takes_through_a_renamed_module() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        (
            "src/main.rs",
            "mod api;\nmod orders;\nmod shop;\nmod store;\nfn main() {\n    api::submit();\n}\n",
        ),
        ("src/api.rs", "pub use crate::shop::records::save as submit;\n"),
        ("src/shop.rs", "pub use crate::store as records;\n"),
        ("src/store.rs", "pub use crate::orders::insert_order as save;\n"),
        ("src/orders.rs", "pub fn insert_order() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(batch_reading.list_calls("src/main.rs"), ["insert_order src/api.rs:6"]);
}

#[test]
fn reaches_a_module_that_an_inline_module_exports_again() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        (
            "src/main.rs",
            "mod api;\nmod orders;\nmod services {\n    pub use crate::orders;\n}\nfn main() {\n    api::list();\n}\n",
        ),
        (
            "src/api.rs",
            "pub fn list() {\n    crate::services::orders::run();\n}\n",
        ),
        ("src/orders.rs", "pub fn run() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(batch_reading.list_calls("src/api.rs"), ["run src/orders.rs:2"]);
    assert_eq!(
        batch_reading.list_imports("src/api.rs"),
        ["src/main.rs", "src/orders.rs"]
    );
}

#[test]
fn reaches_a_module_that_a_glob_import_brings_in() {
    // a glob of a facade, of the parent module and of a prelude each bring in the orders module
    for (glob_path, prelude_text) in [
        ("crate::prelude", "pub use crate::orders;\n"),
        ("crate::prelude", "pub use crate::*;\n"),
        ("super", ""),
    ] {
        let api_text = format!("use {glob_path}::*;\npub fn list() {{\n    orders::run();\n}}\n");
        let selected_files = [
            ("Cargo.toml", PACKAGE_MANIFEST),
            ("src/main.rs", "mod api;\nmod orders;\nmod prelude;\nfn main() {}\n"),
            ("src/prelude.rs", prelude_text),
            ("src/api.rs", &api_text),
            ("src/orders.rs", "pub fn run() {}\n"),
        ];
        let batch_reading = read_files(InspectionKind::Performance, &selected_files);
        assert_eq!(
            batch_reading.list_calls("src/api.rs"),
            ["run src/orders.rs:3"],
            "{glob_path} {prelude_text}"
        );
    }
}

#[test]
fn leaves_a_path_on_a_facade_of_another_batch() {
    let main_text = "mod services;\nfn main() {\n    services::orders::run();\n}\n";
    let selected_files = to_selected_files(main_text, "mod inner;\npub use inner::orders;\n");
    let batch_reading = read_batch(InspectionKind::Performance, &selected_files, &["src/main.rs"]);
    assert_eq!(batch_reading.list_calls("src/main.rs"), ["run src/services.rs:3"]);
    assert_eq!(batch_reading.list_imports("src/main.rs"), [FACADE_PATH]);
}

#[test]
fn ends_at_modules_that_export_each_other() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        (
            "src/main.rs",
            "mod first;\nmod second;\nfn main() {\n    first::orders::run();\n}\n",
        ),
        (
            "src/first.rs",
            "pub use crate::second::orders;\npub use crate::second::*;\n",
        ),
        (
            "src/second.rs",
            "pub use crate::first::orders;\npub use crate::first::*;\n",
        ),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    let main_calls = batch_reading.list_calls("src/main.rs");
    assert_eq!(main_calls.len(), 1, "{main_calls:?}");
}
