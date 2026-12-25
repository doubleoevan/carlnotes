//! Tests what the walk of a C# file finds.

use crate::csharp_syntax::described_facts::describe_source;

// the loops and the lambdas, the declarations with their marks, and the values that the code follows, with what a
// Security read keeps of each one
mod contexts;
mod declarations;
mod lambda_inputs;
mod value_parts;
mod values;

/// Reads the body of a method of a class that has a database context and a list of orders.
fn list_operations(body_text: &str) -> Vec<String> {
    let source_text = format!(
        "class Shop(StoreContext context) {{ List<Order> orders; async Task Run(string name, Order given) {{\n{body_text}\n}} }}"
    );

    // leave out the method, which is the same for every operation
    let operation_texts = describe_source(&source_text).list_operations().into_iter();
    operation_texts
        .map(|operation_line| operation_line.replace(" @Run", ""))
        .collect()
}
