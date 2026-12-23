//! Checks the symbols that a Rust file declares and the lines of each.

use source_reader::read_request::InspectionKind;

use crate::support::{read_library, to_manifest};

/// Lists the symbols of one library file.
fn list_library_symbols(lib_text: &str) -> Vec<String> {
    let batch_reading = read_library(InspectionKind::Performance, to_manifest!("parcels"), lib_text);
    batch_reading.list_symbols("src/lib.rs")
}

#[test]
fn lists_an_impl_block_and_its_method_with_their_lines() {
    // the block starts on line 20 and its method on line 31, below an attribute on line 30
    let mut source_lines = vec!["// a comment that documents nothing"; 19];
    source_lines.push("impl ParcelStore {");
    source_lines.extend(["    // a comment inside the block"; 9]);
    source_lines.push("    #[tracing::instrument]");
    source_lines.push("    pub async fn find(&self, id: u64) -> Option<u64> {");

    // the method ends on line 44 and the block on line 80
    source_lines.extend(["        // a comment inside the method"; 12]);
    source_lines.push("    }");
    source_lines.extend(["    // a comment inside the block"; 35]);
    source_lines.push("}");
    assert_eq!(
        list_library_symbols(&source_lines.join("\n")),
        ["Impl ParcelStore 20-80", "Method ParcelStore.find 30-44 exported"]
    );
}

#[test]
fn lists_a_trait_implementation_under_the_type() {
    let lib_text = "impl Display for Parcel {\n    fn fmt(&self, formatter: &mut Formatter<'_>) -> Result {\n        \
                    Ok(())\n    }\n}\n";
    assert_eq!(
        list_library_symbols(lib_text),
        ["Impl Display for Parcel 1-5", "Method Parcel.fmt 2-4"]
    );
}

#[test]
fn lists_a_trait_and_its_default_method() {
    let lib_text =
        "pub trait Carrier {\n    fn quote(&self) -> u32 {\n        0\n    }\n    fn name(&self) -> String;\n}\n";
    let expected_symbols = [
        "Trait Carrier 1-6 exported",
        "Method Carrier.quote 2-4",
        "Method Carrier.name 5-5",
    ];
    assert_eq!(list_library_symbols(lib_text), expected_symbols);
}

#[test]
fn lists_each_kind_of_item_from_its_first_doc_comment_or_attribute() {
    let lib_text = "/// Holds a parcel.
#[derive(Debug)]
pub struct Parcel {
    id: u64,
}
pub enum State {
    Open,
}
pub type ParcelId = u64;
pub const LIMIT: usize = 50;
static COUNT: usize = 0;
pub union Raw {
    id: u64,
}
// a plain comment starts no item
pub(crate) fn find() {}
";
    let expected_symbols = [
        "Struct Parcel 1-5 exported",
        "Enum State 6-8 exported",
        "Type ParcelId 9-9 exported",
        "Variable LIMIT 10-10 exported",
        "Variable COUNT 11-11",
        "Struct Raw 12-14 exported",
        "Function find 16-16 exported",
    ];
    assert_eq!(list_library_symbols(lib_text), expected_symbols);
}
