//! Checks the files that `mod` declarations and `use` paths resolve to.

use source_reader::read_request::InspectionKind;

use crate::support::{read_batch, read_files, read_library, to_manifest};

/// Holds a manifest of one package on the 2021 edition.
const PACKAGE_MANIFEST: &str = to_manifest!("parcel-api");

/// Holds the manifest of a package that names its library `store`.
const PARCEL_STORE_MANIFEST: &str = to_manifest!("parcel-store", "[lib]\nname = \"store\"\n");

/// Lists a library whose modules sit beside their parents, one folder down and in a `mod.rs`.
const MODULE_TREE: [(&str, &str); 9] = [
    ("Cargo.toml", PACKAGE_MANIFEST),
    ("src/lib.rs", "mod orders;\nmod billing;\nmod clock;\n"),
    ("src/orders.rs", "mod store;\nmod pricing;\n"),
    (
        "src/orders/store.rs",
        "use super::pricing::quote;\nuse crate::clock::now;\n",
    ),
    ("src/orders/pricing.rs", "pub fn quote() {}\n"),
    ("src/clock.rs", "pub fn now() {}\n"),
    ("src/billing/mod.rs", "mod invoices;\n"),
    ("src/billing/invoices.rs", "pub fn total() {}\n"),
    // a file beside `src/orders.rs` is no module of it
    ("src/store.rs", "pub fn other() {}\n"),
];

#[test]
fn resolves_a_module_tree() {
    let batch_reading = read_files(InspectionKind::Performance, &MODULE_TREE);
    let lib_imports = ["src/billing/mod.rs", "src/clock.rs", "src/orders.rs"];
    assert_eq!(batch_reading.list_imports("src/lib.rs"), lib_imports);

    // a module that is no crate root and no `mod.rs` looks one folder down
    let orders_imports = ["src/orders/pricing.rs", "src/orders/store.rs"];
    assert_eq!(batch_reading.list_imports("src/orders.rs"), orders_imports);
    assert_eq!(
        batch_reading.list_imports("src/billing/mod.rs"),
        ["src/billing/invoices.rs"]
    );

    // `super` and `crate` paths end at the file of the deepest module that each names
    let store_imports = ["src/clock.rs", "src/orders/pricing.rs"];
    assert_eq!(batch_reading.list_imports("src/orders/store.rs"), store_imports);
    assert!(batch_reading.list_unresolved_imports("src/orders/store.rs").is_empty());
}

#[test]
fn resolves_an_inline_module_and_a_path_attribute() {
    let lib_text = "mod platform {\n    mod unix;\n}\n#[path = \"generated/routes.rs\"]\nmod routes;\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", lib_text),
        ("src/platform/unix.rs", "pub fn open() {}\n"),
        ("src/generated/routes.rs", "pub fn list() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    let lib_imports = ["src/generated/routes.rs", "src/platform/unix.rs"];
    assert_eq!(batch_reading.list_imports("src/lib.rs"), lib_imports);
}

#[test]
fn resolves_each_file_that_a_condition_gives_a_module() {
    let lib_text =
        "#[cfg_attr(unix, path = \"unix.rs\")]\n#[cfg_attr(windows, path = \"windows.rs\")]\nmod platform;\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", lib_text),
        ("src/unix.rs", "pub fn open() {}\n"),
        ("src/windows.rs", "pub fn open() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(
        batch_reading.list_imports("src/lib.rs"),
        ["src/unix.rs", "src/windows.rs"]
    );
    assert!(batch_reading.list_unresolved_imports("src/lib.rs").is_empty());
}

#[test]
fn finds_the_file_of_a_module_with_a_raw_name() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod r#type;\nfn run() {\n    r#type::list();\n}\n"),
        ("src/type.rs", "pub fn list() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Performance, &selected_files);
    assert_eq!(batch_reading.list_imports("src/lib.rs"), ["src/type.rs"]);
}

#[test]
fn resolves_a_library_by_its_name_inside_the_library() {
    // a macro writes the library's name for its callers
    let macro_text = "macro_rules! list {\n    () => {\n        parcel_api::routes::router()\n    };\n}\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod routes;\nmod clock;\n"),
        ("src/routes.rs", "pub fn router() {}\n"),
        ("src/clock.rs", macro_text),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_imports("src/clock.rs"), ["src/routes.rs"]);
    assert!(!batch_reading.source_file("src/clock.rs").has_unknown_package_use);
}

#[test]
fn resolves_the_name_that_a_library_gives_itself_in_the_file_that_gives_it() {
    let lib_text =
        "extern crate self as api;\nmod routes;\nmod clock;\npub fn run() {\n    api::routes::router();\n}\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", lib_text),
        ("src/routes.rs", "pub fn router() {}\n"),
        ("src/clock.rs", "pub fn list() {\n    api::routes::router();\n}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_calls("src/lib.rs"), ["router src/routes.rs:5"]);
    assert!(!batch_reading.source_file("src/lib.rs").has_unknown_package_use);

    // another file does not see the name, so its use of the crate stays unknown
    assert_eq!(batch_reading.list_calls("src/clock.rs"), [] as [&str; 0]);
    assert!(batch_reading.source_file("src/clock.rs").has_unknown_package_use);
}

#[test]
fn resolves_a_package_own_library_by_its_name() {
    let use_text = "use parcel_api::routes::router;\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "pub mod routes;\n"),
        ("src/routes.rs", "pub fn router() {}\n"),
        ("src/main.rs", use_text),
        ("src/bin/seed.rs", use_text),
        ("tests/api.rs", use_text),
        ("benches/load.rs", use_text),
        ("examples/quote.rs", use_text),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    for root_path in [
        "src/main.rs",
        "src/bin/seed.rs",
        "tests/api.rs",
        "benches/load.rs",
        "examples/quote.rs",
    ] {
        assert_eq!(batch_reading.list_imports(root_path), ["src/routes.rs"], "{root_path}");
        assert!(
            batch_reading.list_unresolved_imports(root_path).is_empty(),
            "{root_path}"
        );
    }
}

#[test]
fn resolves_a_library_by_the_name_that_its_manifest_sets() {
    let manifest_text = to_manifest!("parcel-api", "[lib]\nname = \"papi\"\n");
    let selected_files = [
        ("Cargo.toml", manifest_text),
        ("src/lib.rs", "pub mod routes;\n"),
        ("src/routes.rs", "pub fn router() {}\n"),
        ("src/main.rs", "use papi::routes::router;\n"),
        ("src/bin/seed.rs", "use parcel_api::routes::router;\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_imports("src/main.rs"), ["src/routes.rs"]);

    // the package's name no longer names the library
    assert!(batch_reading.list_imports("src/bin/seed.rs").is_empty());
    assert_eq!(batch_reading.list_unresolved_imports("src/bin/seed.rs"), ["parcel_api"]);
}

#[test]
fn finds_the_crate_root_of_each_file() {
    let use_text = "use crate::config::load;\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod config;\nmod store;\n"),
        ("src/main.rs", "mod config;\nuse crate::config::load;\n"),
        ("src/config.rs", "pub fn load() {}\n"),
        ("src/store.rs", use_text),
        ("src/bin/tool/main.rs", "mod config;\nmod helpers;\n"),
        ("src/bin/tool/config.rs", "pub fn load() {}\n"),
        ("src/bin/tool/helpers.rs", use_text),
        ("tests/api.rs", "mod common;\nfn setup() {}\n"),
        ("tests/jobs.rs", "mod common;\nfn setup() {}\n"),
        (
            "tests/common/mod.rs",
            "pub mod seed;\nuse crate::common::seed::rows;\nuse crate::setup;\n",
        ),
        ("tests/common/seed.rs", "pub fn rows() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_imports("src/store.rs"), ["src/config.rs"]);
    assert_eq!(batch_reading.list_imports("src/main.rs"), ["src/config.rs"]);
    assert_eq!(
        batch_reading.list_imports("src/bin/tool/helpers.rs"),
        ["src/bin/tool/config.rs"]
    );

    // two roots declare `tests/common/mod.rs`. a module path starts at `tests/` and a root's item is in neither
    assert_eq!(
        batch_reading.list_imports("tests/common/mod.rs"),
        ["tests/common/seed.rs"]
    );
    assert!(batch_reading.list_unresolved_imports("tests/common/mod.rs").is_empty());
}

#[test]
fn starts_a_2015_path_at_the_crate_root() {
    let manifest_text = "[package]\nname = \"legacy\"\n\n[dependencies]\nstore = \"1\"\n";
    let selected_files = [
        ("Cargo.toml", manifest_text),
        ("src/lib.rs", "mod store;\nmod api;\n"),
        ("src/store.rs", "pub fn fetch() {}\n"),
        (
            "src/api.rs",
            "use store::fetch;\nfn run() {\n    ::store::fetch();\n}\n",
        ),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_imports("src/api.rs"), ["src/store.rs"]);
    assert!(batch_reading.list_package_names("src/api.rs").is_empty());
}

#[test]
fn names_the_dependency_in_a_later_edition() {
    let manifest_text = to_manifest!("modern", "[dependencies]\nstore = \"1\"\n");
    let selected_files = [
        ("Cargo.toml", manifest_text),
        ("src/lib.rs", "mod api;\nmod leading;\n"),
        ("src/api.rs", "use store::fetch;\n"),
        ("src/leading.rs", "mod store {}\nfn run() {\n    ::store::fetch();\n}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert!(batch_reading.list_imports("src/api.rs").is_empty());
    assert_eq!(batch_reading.list_package_names("src/api.rs"), ["store"]);

    // a leading `::` names a crate even beside a local module of the same name
    assert_eq!(batch_reading.list_package_names("src/leading.rs"), ["store"]);
}

#[test]
fn takes_the_edition_that_a_member_inherits() {
    let root_text = "[workspace]\nmembers = [\"crates/api\"]\n\n[workspace.package]\nedition = \"2021\"\n";
    let member_text = "[package]\nname = \"api\"\nedition.workspace = true\n\n[dependencies]\nstore = \"1\"\n";
    let selected_files = [
        ("Cargo.toml", root_text),
        ("crates/api/Cargo.toml", member_text),
        ("crates/api/src/lib.rs", "mod store;\nmod api;\n"),
        ("crates/api/src/store.rs", "pub fn fetch() {}\n"),
        ("crates/api/src/api.rs", "use store::fetch;\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert!(batch_reading.list_imports("crates/api/src/api.rs").is_empty());
    assert_eq!(batch_reading.list_package_names("crates/api/src/api.rs"), ["store"]);
}

#[test]
fn resolves_a_path_dependency_by_its_library_name() {
    let api_text = to_manifest!(
        "parcel-api",
        "[dependencies]\nparcel-store = { path = \"../store\" }\nserde = \"1\"\n"
    );
    let selected_files = [
        ("crates/api/Cargo.toml", api_text),
        (
            "crates/api/src/lib.rs",
            "use store::fetch_parcel;\nuse serde::Serialize;\n",
        ),
        ("crates/store/Cargo.toml", PARCEL_STORE_MANIFEST),
        ("crates/store/src/lib.rs", "pub fn fetch_parcel() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(
        batch_reading.list_imports("crates/api/src/lib.rs"),
        ["crates/store/src/lib.rs"]
    );

    // a file lists the code name of every declared crate that it names, a selected library included
    assert_eq!(
        batch_reading.list_package_names("crates/api/src/lib.rs"),
        ["serde", "store"]
    );
    assert!(
        batch_reading
            .list_unresolved_imports("crates/api/src/lib.rs")
            .is_empty()
    );
}

#[test]
fn resolves_a_renamed_path_dependency_by_its_key() {
    let api_text = to_manifest!(
        "parcel-api",
        "[dependencies]\ndb = { path = \"../store\", package = \"parcel-store\" }\n"
    );
    let selected_files = [
        ("crates/api/Cargo.toml", api_text),
        (
            "crates/api/src/lib.rs",
            "use db::fetch_parcel;\nuse store::fetch_parcel as other;\n",
        ),
        ("crates/store/Cargo.toml", PARCEL_STORE_MANIFEST),
        ("crates/store/src/lib.rs", "pub fn fetch_parcel() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(
        batch_reading.list_imports("crates/api/src/lib.rs"),
        ["crates/store/src/lib.rs"]
    );
    assert_eq!(
        batch_reading.list_unresolved_imports("crates/api/src/lib.rs"),
        ["store"]
    );
}

#[test]
fn resolves_a_dependency_that_the_workspace_root_declares() {
    let root_text = "[workspace]\nmembers = [\"crates/*\"]\n\n[workspace.dependencies]\n\
                     store = { path = \"crates/store\" }\n";
    let api_text = to_manifest!("api", "[dependencies]\nstore = { workspace = true }\n");
    let selected_files = [
        ("Cargo.toml", root_text),
        ("crates/api/Cargo.toml", api_text),
        ("crates/api/src/lib.rs", "use store::fetch_parcel;\n"),
        ("crates/store/Cargo.toml", to_manifest!("store")),
        ("crates/store/src/lib.rs", "pub fn fetch_parcel() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(
        batch_reading.list_imports("crates/api/src/lib.rs"),
        ["crates/store/src/lib.rs"]
    );
}

#[test]
fn lists_an_undeclared_crate_as_unresolved() {
    let lib_text = "use missing_crate::Thing;\nuse std::collections::HashMap;\nuse core::fmt;\n\
                    use alloc::vec::Vec;\nfn run(count: Option<u8>) -> u8 {\n    let rows: Vec<String> = Vec::new();\n    \
                    u8::MAX\n}\n";
    let batch_reading = read_library(InspectionKind::Quality, PACKAGE_MANIFEST, lib_text);
    assert_eq!(batch_reading.list_unresolved_imports("src/lib.rs"), ["missing_crate"]);

    // the standard library, the prelude and the primitive types are neither imports nor unresolved
    assert!(batch_reading.list_imports("src/lib.rs").is_empty());
    assert!(batch_reading.list_package_names("src/lib.rs").is_empty());
}

#[test]
fn resolves_the_same_imports_in_a_batch_of_its_own() {
    let batch_reading = read_batch(InspectionKind::Performance, &MODULE_TREE, &["src/orders/store.rs"]);
    let store_imports = ["src/clock.rs", "src/orders/pricing.rs"];
    assert_eq!(batch_reading.list_imports("src/orders/store.rs"), store_imports);
}
