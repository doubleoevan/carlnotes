//! Checks what the tokens of a macro call and of a macro's body use.

use source_reader::read_request::InspectionKind;

use crate::support::{BatchReading, read_files, to_manifest};

/// Holds the manifest of a package that declares the crates of the tests.
const PACKAGE_MANIFEST: &str = to_manifest!(
    "app",
    "[dependencies]\ncfg-if = \"1\"\ncodec = \"1\"\nserde_json = \"1\"\ntracing = \"0.1\"\n"
);

/// Reads a package whose report file has the given text beside an orders module.
fn read_report(report_text: &str) -> BatchReading {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod orders;\nmod report;\n"),
        ("src/orders.rs", "pub const LIMIT: usize = 3;\npub fn run() {}\n"),
        ("src/report.rs", report_text),
    ];
    read_files(InspectionKind::Quality, &selected_files)
}

#[test]
fn lists_a_crate_that_only_macro_tokens_name() {
    let report_text =
        "pub fn log(parcel: &u64) {\n    tracing::info!(\"{}\", serde_json::to_string(&parcel).unwrap());\n}\n";
    let batch_reading = read_report(report_text);
    assert_eq!(
        batch_reading.list_package_names("src/report.rs"),
        ["serde_json", "tracing"]
    );
    assert!(!batch_reading.source_file("src/report.rs").has_unknown_package_use);
}

#[test]
fn lists_a_call_of_another_file_inside_macro_tokens() {
    for report_text in [
        "use crate::orders;\npub fn print() {\n    println!(\"{}\", orders::run());\n}\n",
        "pub fn check() {\n    // a comparison is no end of a type\n    assert!(3 > crate::orders::run());\n}\n",
        "pub fn list() {\n\n    println!(\"{:?}\", vec![Some(crate::orders::run())]);\n}\n",
    ] {
        let batch_reading = read_report(report_text);
        assert_eq!(
            batch_reading.list_imports("src/report.rs"),
            ["src/orders.rs"],
            "{report_text}"
        );
        assert_eq!(
            batch_reading.list_calls("src/report.rs"),
            ["run src/orders.rs:3"],
            "{report_text}"
        );
    }
}

#[test]
fn lists_a_constant_of_another_file_inside_macro_tokens() {
    for report_text in [
        "pub fn check() {\n    assert!(4 > crate::orders::LIMIT);\n}\n",
        "pub fn list() {\n    println!(\"{:?}\", 0..crate::orders::LIMIT);\n}\n",
    ] {
        let batch_reading = read_report(report_text);
        assert_eq!(
            batch_reading.list_imports("src/report.rs"),
            ["src/orders.rs"],
            "{report_text}"
        );
    }
}

#[test]
fn reads_the_body_of_a_macro() {
    for body_text in [
        "() => {\n        $crate::orders::run()\n    };",
        // a macro repeats the tokens of a `$(...)*` group
        "($($name:ident),*) => {\n        $( $crate::orders::run(stringify!($name)); )*\n    };",
    ] {
        let report_text = format!("macro_rules! start {{\n    {body_text}\n}}\n");
        let batch_reading = read_report(&report_text);
        assert_eq!(
            batch_reading.list_calls("src/report.rs"),
            ["run src/orders.rs:3"],
            "{body_text}"
        );
        assert!(
            !batch_reading.source_file("src/report.rs").has_unknown_package_use,
            "{body_text}"
        );
    }
}

#[test]
fn starts_a_path_after_a_keyword_among_tokens() {
    for body_text in ["Box<dyn ::codec::Read>", "for item in ::codec::items() {}"] {
        let report_text = format!("macro_rules! write {{\n    () => {{\n        {body_text}\n    }};\n}}\n");
        let batch_reading = read_report(&report_text);
        assert_eq!(
            batch_reading.list_package_names("src/report.rs"),
            ["codec"],
            "{body_text}"
        );
        assert!(
            !batch_reading.source_file("src/report.rs").has_unknown_package_use,
            "{body_text}"
        );
    }
}

#[test]
fn takes_no_crate_from_a_member_of_a_type_among_tokens() {
    for tokens_text in [
        "<u8 as Default>::default()",
        "Vec::<u8>::new()",
        "u32::MAX",
        "row.codec::<u8>()",
    ] {
        let report_text = format!("pub fn print() {{\n    println!(\"{{:?}}\", {tokens_text});\n}}\n");
        let batch_reading = read_report(&report_text);
        assert!(
            batch_reading.list_package_names("src/report.rs").is_empty(),
            "{tokens_text}"
        );
        assert!(
            !batch_reading.source_file("src/report.rs").has_unknown_package_use,
            "{tokens_text}"
        );
    }
}

#[test]
fn lists_a_module_that_macro_tokens_declare() {
    let lib_text = "cfg_if::cfg_if! {\n    if #[cfg(unix)] {\n        mod unix;\n    } else {\n        \
                    #[path = \"other.rs\"]\n        mod platform;\n    }\n}\n";
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", lib_text),
        ("src/unix.rs", "pub fn open() {}\n"),
        ("src/other.rs", "pub fn open() {}\n"),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(
        batch_reading.list_imports("src/lib.rs"),
        ["src/other.rs", "src/unix.rs"]
    );
    assert!(batch_reading.list_unresolved_imports("src/lib.rs").is_empty());
}

#[test]
fn lists_an_included_file_as_an_import() {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod routes;\n"),
        ("src/routes.rs", "include!(\"generated/table.rs\");\n"),
        (
            "src/generated/table.rs",
            "pub const ROUTES: [&str; 1] = [\"/parcels\"];\n",
        ),
    ];
    let batch_reading = read_files(InspectionKind::Quality, &selected_files);
    assert_eq!(batch_reading.list_imports("src/routes.rs"), ["src/generated/table.rs"]);
    assert!(!batch_reading.source_file("src/routes.rs").has_unknown_package_use);
}
