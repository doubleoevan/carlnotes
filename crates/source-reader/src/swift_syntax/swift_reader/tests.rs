//! Tests what the walk of a Swift file finds.

use crate::swift_syntax::described_facts::describe_source;

// the declarations, the values that the code follows, the conditions that name a value, and the loops and the closures
mod closures;
mod conditions;
mod declarations;
mod values;

/// Reads the body of a method of a type that has a store and a list of orders.
fn list_operations(body_text: &str) -> Vec<String> {
    let source_text = format!(
        "struct Shop {{ let store: Store; let orders: [Order]\nfunc run(ids: [Int], given: Order) async throws {{\n{body_text}\n}} }}"
    );
    describe_source(&source_text).list_operations()
}
