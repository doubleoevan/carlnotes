//! Checks the mark of a Rust file that names a crate which no declaration accounts for.

use source_reader::read_request::InspectionKind;

use crate::support::{read_library, to_manifest};

/// Reads one library file of a package that declares `md-5` and `serde`.
fn read_unknown_packages(lib_text: &str) -> (bool, Vec<String>) {
    let manifest_text = to_manifest!(
        "parcels",
        "[dependencies]\nmd-5 = \"0.10\"\nserde = \"1\"\ntonic = \"0.12\"\n"
    );
    let batch_reading = read_library(InspectionKind::Quality, manifest_text, lib_text);

    // return the mark and the imports that resolve to nothing known
    let unresolved_imports = batch_reading
        .list_unresolved_imports("src/lib.rs")
        .into_iter()
        .map(str::to_owned)
        .collect();
    (
        batch_reading.source_file("src/lib.rs").has_unknown_package_use,
        unresolved_imports,
    )
}

#[test]
fn marks_a_file_that_uses_a_crate_by_another_name() {
    let lib_text = "pub fn digest(bytes: &[u8]) {\n    let sum = md5::compute(bytes);\n}\n";
    assert_eq!(read_unknown_packages(lib_text), (true, Vec::new()));
}

#[test]
fn marks_a_file_that_includes_build_script_output() {
    let included_text = "include!(concat!(env!(\"OUT_DIR\"), \"/parcel.rs\"));\n";
    assert_eq!(read_unknown_packages(included_text), (true, Vec::new()));

    // a macro that includes generated code marks the file too
    let proto_text = "pub mod parcel {\n    tonic::include_proto!(\"parcel\");\n}\n";
    assert_eq!(read_unknown_packages(proto_text), (true, Vec::new()));

    // so does an included file that the selection does not hold
    let outside_text = "include!(\"../generated/parcel.rs\");\n";
    assert_eq!(read_unknown_packages(outside_text), (true, Vec::new()));
}

#[test]
fn marks_a_file_with_a_macro_call_of_more_tokens_than_the_reader_reads() {
    // 10,001 numbers and their commas are more than the 20,000 tokens that the reader reads in one call
    let to_list_text =
        |number_count: usize| format!("pub fn list() {{\n    vec![{}];\n}}\n", "1, ".repeat(number_count));
    assert_eq!(read_unknown_packages(&to_list_text(10_001)), (true, Vec::new()));

    // a call that the reader reads to its end leaves no mark
    assert_eq!(read_unknown_packages(&to_list_text(9_000)), (false, Vec::new()));
}

#[test]
fn leaves_a_path_that_starts_with_a_type_name_unmarked() {
    // a glob import or a macro can declare a type, so a path that starts upper case names no crate
    let lib_text = "pub fn build() {\n    let widget = Widget::new();\n}\n";
    assert_eq!(read_unknown_packages(lib_text), (false, Vec::new()));
}

#[test]
fn leaves_a_file_whose_every_path_resolves_unmarked() {
    let lib_text = "use serde::Serialize;\nuse std::collections::HashMap;\n\n#[derive(Serialize)]\npub struct Parcel {\n    \
                    tags: HashMap<String, String>,\n}\n\npub fn count(parcels: &[Parcel]) -> usize {\n    \
                    parcels.iter().map(|parcel| parcel.tags.len()).sum()\n}\n";
    assert_eq!(read_unknown_packages(lib_text), (false, Vec::new()));
}
