//! Checks what the attributes of a Rust file use.

use source_reader::read_request::InspectionKind;

use crate::support::{BatchReading, read_files, to_manifest};

/// Holds the manifest of a package that declares one crate.
const PACKAGE_MANIFEST: &str = to_manifest!("app", "[dependencies]\ncodec = \"1\"\n");

/// Reads a package whose model file has the given text beside an orders module.
fn read_model(inspection_kind: InspectionKind, model_text: &str) -> BatchReading {
    let selected_files = [
        ("Cargo.toml", PACKAGE_MANIFEST),
        ("src/lib.rs", "mod model;\nmod orders;\n"),
        ("src/model.rs", model_text),
        ("src/orders.rs", "pub fn run() {}\n"),
    ];
    read_files(inspection_kind, &selected_files)
}

/// Writes a struct whose one field has the given attribute on the file's second line.
fn to_field_text(attribute_text: &str) -> String {
    format!("pub struct Row {{\n    #[{attribute_text}]\n    pub weight: u32,\n}}\n")
}

#[test]
fn lists_a_path_in_the_attribute_of_each_part_of_an_item() {
    for model_text in [
        &to_field_text("arg(value_parser = crate::orders::run)"),
        "pub struct Row(#[arg(value_parser = crate::orders::run)] u32);\n",
        "pub enum Failure {\n    #[error(\"{}\", crate::orders::run())]\n    Named,\n}\n",
        "pub fn list(#[check(crate::orders::run)] body: u32) {}\n",
        "pub fn list() {\n    #[check(crate::orders::run)]\n    let body = 1;\n}\n",
    ] {
        let batch_reading = read_model(InspectionKind::Quality, model_text);
        assert_eq!(
            batch_reading.list_imports("src/model.rs"),
            ["src/orders.rs"],
            "{model_text}"
        );
    }
}

#[test]
fn calls_what_the_text_of_an_attribute_names() {
    for attribute_text in [
        "serde(default = \"crate::orders::run\")",
        "cfg_attr(feature = \"serde\", serde(default = \"crate::orders::run\"))",
    ] {
        let batch_reading = read_model(InspectionKind::Quality, &to_field_text(attribute_text));
        assert_eq!(
            batch_reading.list_calls("src/model.rs"),
            ["run src/orders.rs:2"],
            "{attribute_text}"
        );
    }

    // serde calls two functions of the module that `with` names
    let batch_reading = read_model(
        InspectionKind::Quality,
        &to_field_text("serde(with = \"crate::orders\")"),
    );
    let expected_calls = ["serialize src/orders.rs:2", "deserialize src/orders.rs:2"];
    assert_eq!(batch_reading.list_calls("src/model.rs"), expected_calls);
}

#[test]
fn lists_a_package_use_for_a_text_that_is_one_path() {
    let batch_reading = read_model(
        InspectionKind::Upgrades,
        &to_field_text("serde(default = \"codec::weight\")"),
    );
    assert_eq!(batch_reading.list_call_sites("src/model.rs"), ["codec codec:2 weight"]);

    // a longer text names the crate and calls nothing
    let batch_reading = read_model(
        InspectionKind::Upgrades,
        &to_field_text("serde_as(as = \"Vec<codec::Weight>\")"),
    );
    assert_eq!(batch_reading.list_package_names("src/model.rs"), ["codec"]);
    assert!(batch_reading.list_call_sites("src/model.rs").is_empty());
}

#[test]
fn takes_no_path_from_a_text_for_people() {
    for attribute_text in [
        "cfg_attr(docs, doc = \"See crate::orders::run.\")",
        "deprecated(note = \"crate::orders::run\")",
        "instrument(name = \"crate::orders::run\", target = \"crate::orders\")",
        "serde(rename = \"orders\", default = \"weight\")",
    ] {
        let batch_reading = read_model(InspectionKind::Quality, &to_field_text(attribute_text));
        assert!(
            batch_reading.list_imports("src/model.rs").is_empty(),
            "{attribute_text}"
        );
        assert!(
            !batch_reading.source_file("src/model.rs").has_unknown_package_use,
            "{attribute_text}"
        );
    }
}
