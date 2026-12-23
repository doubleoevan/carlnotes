//! Checks which names the code of a Rust file can use. A name ends with its block, and the values, the modules and the
//! macros of one name stay apart.

use std::time::{Duration, Instant};

use source_reader::read_request::InspectionKind;

use crate::support::{BatchReading, read_files, to_manifest};

/// Holds the manifest of a package that declares the crates of the tests.
const PACKAGE_MANIFEST: &str = to_manifest!(
    "app",
    "[dependencies]\nlog = \"0.4\"\nserde_json = \"1\"\nthiserror = \"2\"\ntracing = \"0.1\"\nuuid = \"1\"\n"
);

/// Holds the path of the file whose names a test reads.
const REPORT_PATH: &str = "src/report.rs";

/// Reads a package whose report file has the given text beside a settings module and a store module.
fn read_report(report_text: &str) -> BatchReading {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod report;\nmod settings;\nmod store;\n"),
        ("src/settings.rs", "pub fn load() {}\npub fn save() {}\n"),
        ("src/store.rs", "pub fn load() {}\n"),
        (REPORT_PATH, report_text),
        ("src/report/json.rs", "pub fn parse() {}\n"),
    ];
    read_files(InspectionKind::Quality, &selected_files)
}

/// Checks the calls of a report file for each text.
fn assert_calls(expected_calls_by_report: &[(&str, &[&str])]) {
    for (report_text, expected_calls) in expected_calls_by_report {
        assert_eq!(
            read_report(report_text).list_calls(REPORT_PATH),
            *expected_calls,
            "{report_text}"
        );
    }
}

/// Checks the calls to the store's `load` in a function that has each statement on line 3 and `load()` on line 4.
fn assert_load_lines(expected_lines_by_statement: &[(&str, &[usize])]) {
    for (statement, expected_lines) in expected_lines_by_statement {
        let report_text =
            format!("use crate::store::load;\npub fn run(mut rows: Vec<fn()>) {{\n    {statement}\n    load();\n}}\n");

        // expect one call to the store on each line
        let expected_calls: Vec<String> = expected_lines
            .iter()
            .map(|line| format!("load src/store.rs:{line}"))
            .collect();
        assert_eq!(
            read_report(&report_text).list_calls(REPORT_PATH),
            expected_calls,
            "{statement}"
        );
    }
}

#[test]
fn ends_a_name_with_its_block() {
    assert_load_lines(&[
        // a block
        ("{ let load = 1; load.go(); }", &[4]),
        ("{ let load = 1; { let load = 2; } load.go(); }", &[4]),
        ("{ fn load() {} load(); }", &[4]),
        ("let size = 'found: { let load = 1; break 'found load };", &[4]),
        ("let task = async { let load = 1; };", &[4]),
        // a condition, a loop, a match arm and a closure
        ("if let Some(load) = rows.pop() { load(); }", &[4]),
        ("while let Some(load) = rows.pop() { load(); }", &[4]),
        ("for load in rows { load(); }", &[4]),
        ("match rows.pop() { Some(load) => load(), None => {} }", &[4]),
        ("let go = |load: fn()| load();", &[4]),
    ]);
}

#[test]
fn starts_a_name_after_the_value_that_it_names() {
    assert_load_lines(&[
        ("for load in load() { load.go(); }", &[3, 4]),
        ("if let Some(load) = load() { load.go(); }", &[3, 4]),
        // a `let` hides the import from its next statement on
        ("let load = load();", &[3]),
        ("let Some(load) = rows.pop() else { return load() };", &[3]),
        // the other branches do not see the name
        ("if let Some(load) = rows.pop() { load(); } else { load(); }", &[3, 4]),
        ("match rows.pop() { Some(load) => load(), None => load() }", &[3, 4]),
    ]);
}

#[test]
fn hides_an_outer_name_inside_a_block_alone() {
    assert_calls(&[
        (
            "use crate::store::load;\npub fn run() {\n    { use crate::settings::load; load(); }\n    load();\n}\n",
            &["load src/settings.rs:3", "load src/store.rs:4"],
        ),
        // an import hides a variable of an outer block
        (
            "pub fn run(load: fn()) {\n    use crate::store::load;\n    load();\n}\n",
            &["load src/store.rs:3"],
        ),
        // a block outside every function ends its names too
        (
            "const _: () = { use crate::store::load; load(); };\npub fn run() {\n    load();\n}\n",
            &["load src/store.rs:1"],
        ),
    ]);
}

#[test]
fn keeps_the_variables_of_a_function_out_of_a_nested_function() {
    assert_calls(&[
        (
            "use crate::store::load;\npub fn run() {\n    let load = 1;\n    fn inner() {\n        load();\n    }\n}\n",
            &["load src/store.rs:5"],
        ),
        // a nested function can use the imports of the function around it
        (
            "pub fn run() {\n    use crate::store::load;\n    fn inner() {\n        load();\n    }\n}\n",
            &["load src/store.rs:4"],
        ),
    ]);
}

#[test]
fn takes_the_names_of_a_parent_module_inside_a_function() {
    let report_text = "use crate::store::load;\nmod steps {\n    fn run() {\n        use super::*;\n        load();\n    }\n    \
                       fn stop() {\n        load();\n    }\n}\n";
    assert_calls(&[(report_text, &["load src/store.rs:5"])]);
}

#[test]
fn starts_a_path_at_a_module_beside_a_value_of_its_name() {
    let settings_calls: &[&str] = &["load src/settings.rs:3", "save src/settings.rs:4"];
    assert_calls(&[
        (
            "use crate::settings;\npub fn run() {\n    let settings = settings::load();\n    settings::save(&settings);\n}\n",
            settings_calls,
        ),
        (
            "use crate::settings;\npub fn run(settings: u8) {\n    settings::load();\n    settings::save(settings);\n}\n",
            settings_calls,
        ),
        // a function and a module file can have one name
        (
            "mod json;\npub fn json() {}\npub fn run() {\n    json::parse();\n    json();\n}\n",
            &["parse src/report/json.rs:4"],
        ),
    ]);
}

#[test]
fn reads_an_import_beside_an_item_of_its_name_as_a_macro() {
    // the module file has the path and the crate has the macro
    let batch_reading =
        read_report("mod json;\nuse serde_json::json;\npub fn run() {\n    json::parse();\n    json!({});\n}\n");
    assert_eq!(batch_reading.list_calls(REPORT_PATH), ["parse src/report/json.rs:4"]);
    assert_eq!(batch_reading.list_call_sites(REPORT_PATH), ["serde_json json:5 json!"]);

    // a function, a type and a variable of the file leave the macro to the crate
    for (report_text, call_site) in [
        (
            "use serde_json::json;\nfn json() {}\npub fn run() {\n    json();\n    json!({});\n}\n",
            "serde_json json:5 json!",
        ),
        (
            "use thiserror::Error;\n#[derive(Debug, Error)]\npub struct Error;\n",
            "thiserror Error:2 Error",
        ),
        (
            "use tracing::info;\npub fn run() {\n    let info = 1;\n    info!(\"{info}\");\n}\n",
            "tracing info:4 info!",
        ),
    ] {
        assert_eq!(
            read_report(report_text).list_call_sites(REPORT_PATH),
            [call_site],
            "{report_text}"
        );
    }
}

#[test]
fn starts_a_path_at_a_crate_beside_an_item_of_its_name() {
    for (report_text, call_site) in [
        // a function and a variable
        (
            "pub fn uuid() -> String {\n    uuid::Uuid::new_v4().to_string()\n}\n",
            "uuid uuid:2 Uuid::new_v4",
        ),
        (
            "use uuid::Uuid;\npub fn uuid() -> Uuid {\n    Uuid::new_v4()\n}\n",
            "uuid Uuid:3 Uuid::new_v4",
        ),
        (
            "use uuid as ids;\npub fn uuid() -> String {\n    ids::Uuid::new_v4().to_string()\n}\n",
            "uuid ids:3 Uuid::new_v4",
        ),
        (
            "pub fn run(uuid: u8) {\n    uuid::Uuid::from_u128(uuid.into());\n}\n",
            "uuid uuid:2 Uuid::from_u128",
        ),
        // a macro that the file exports again and a static
        (
            "macro_rules! log {\n    ($text:expr) => { log::info!($text) };\n}\npub(crate) use log;\n",
            "log log:2 info!",
        ),
        (
            "static log: u8 = 1;\npub fn run() {\n    log::info!(\"{log}\");\n}\n",
            "log log:3 info!",
        ),
    ] {
        assert_eq!(
            read_report(report_text).list_call_sites(REPORT_PATH),
            [call_site],
            "{report_text}"
        );
    }

    // a type and a module hide the crate
    for report_text in [
        "struct log;\nimpl log { fn info() {} }\npub fn run() {\n    log::info();\n}\n",
        "mod log { pub fn info() {} }\npub fn run() {\n    log::info();\n}\n",
    ] {
        assert!(
            read_report(report_text).list_package_names(REPORT_PATH).is_empty(),
            "{report_text}"
        );
    }
}

#[test]
fn exports_a_function_or_a_macro_of_the_file_again() {
    for report_text in [
        "macro_rules! parse {\n    () => {};\n}\npub(crate) use parse;\n",
        "fn parse() {}\npub(crate) use parse as read;\n",
    ] {
        assert!(
            read_report(report_text).list_unresolved_imports(REPORT_PATH).is_empty(),
            "{report_text}"
        );
    }
}

#[test]
fn reads_closures_inside_each_other_without_a_walk_through_each_scope() {
    // each closure binds a name of its own and calls an import of the file
    let closure_count = 4000;
    let closures: String = (0..closure_count)
        .map(|closure_index| format!("run_each(|row{closure_index}| {{ load(row{closure_index});\n"))
        .collect();
    let report_text = format!(
        "use crate::store::load;\npub fn run() {{\n{closures}{}\n}}\n",
        "});".repeat(closure_count)
    );

    // the file is read in the time that its length needs
    let started_at = Instant::now();
    let batch_reading = read_report(&report_text);
    assert!(
        started_at.elapsed() < Duration::from_secs(5),
        "{:?}",
        started_at.elapsed()
    );
    assert!(!batch_reading.list_calls(REPORT_PATH).is_empty());
}
