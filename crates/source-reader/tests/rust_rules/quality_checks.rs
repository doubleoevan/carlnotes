//! Runs the Rust structure rule of a Quality read on functions that pass its thresholds and on one that does not.

use source_reader::read_request::InspectionKind;

use crate::support::assert_checks;

#[test]
fn finds_a_long_function_and_deep_nesting() {
    let body_lines = "    let count = 1;\n".repeat(81);
    let long_text = format!("pub fn long() {{\n{body_lines}}}\n");
    assert_checks(InspectionKind::Quality, &long_text, &["functionStructure:1 ItemFn"]);
    let nested_text = "pub fn nested(rows: Vec<Vec<Option<i64>>>) {
    for row in rows {
        for cell in row {
            if let Some(count) = cell {
                match count {
                    0 => {}
                    _ => {}
                }
            }
        }
    }
}
";
    assert_checks(InspectionKind::Quality, nested_text, &["functionStructure:5 ExprMatch"]);
}

#[test]
fn counts_an_else_if_chain_as_one_level() {
    let chain_text = "pub fn chain(count: i64) {
    for step in 0..count {
        while step > 0 {
            if step == 1 {
            } else if step == 2 {
            } else if step == 3 {
            } else {
            }
        }
    }
}
";
    assert_checks(InspectionKind::Quality, chain_text, &[]);
}
