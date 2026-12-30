//! Checks the types that the code gives its values, which decide what a member means.

use crate::support::{list_calls, read_files};

/// Holds two stores with a method of the same name, and types that hold them.
const STORE_FILES: [(&str, &str); 3] = [
    (
        "Sources/OrderStore.swift",
        "struct Order { let shop: Shop?\nfunc send() {} }
final class OrderStore { func load(id: Int) async throws -> Order? { nil }\nfunc all() -> [Order] { [] } }
",
    ),
    (
        "Sources/ShopStore.swift",
        "struct Shop { let owner: String\nfunc send() {} }
final class ShopStore { func load(id: Int) async throws -> Shop? { nil } }
",
    ),
    (
        "Sources/Services.swift",
        "struct Services { let orders: OrderStore\nlet shops: ShopStore\nfunc run(_ work: @escaping @Sendable (Order) async throws -> Shop) {}
func showAll(_ orders: [Order], work: (Order) -> Void) {} }
",
    ),
];

/// Reads a method body with the services as `services` and lists its calls, each as its name and the file's name.
fn list_body_calls(body_text: &str) -> Vec<String> {
    let caller_text = format!("func run(services: Services, orders: [Order]) async throws {{\n{body_text}\n}}\n");
    let mut source_files = STORE_FILES.to_vec();
    source_files.push(("Sources/Caller.swift", &caller_text));
    // Compare the calls using paths relative to the source folder.
    list_calls(&read_files("performance", &source_files), "Sources/Caller.swift")
        .into_iter()
        .map(|call_text| call_text.replace("Sources/", "").replace(".swift", ""))
        .collect()
}

#[test]
fn a_property_and_a_result_give_their_types() {
    let body_text = "let order = try await services.orders.load(id: 1)
order?.send()
order?.shop?.send()
try await services.shops.load(id: 1)!.send()";
    assert_eq!(
        list_body_calls(body_text),
        [
            "load OrderStore:2",
            "send OrderStore:3",
            "send ShopStore:4",
            "load ShopStore:5",
            "send ShopStore:5",
        ]
    );
}

#[test]
fn a_condition_and_a_loop_give_the_value_inside() {
    let body_text = "guard let order = try await services.orders.load(id: 1), let shop = order.shop else { return }
shop.send()
for order in services.orders.all() { order.send() }
for (index, order) in orders.enumerated() where index > 1 { order.shop?.send() }
if case let shop? = order.shop { shop.send() }";
    assert_eq!(
        list_body_calls(body_text),
        [
            "load OrderStore:2",
            "send ShopStore:3",
            "all OrderStore:4",
            "send OrderStore:4",
            "send ShopStore:5",
            "send ShopStore:6",
        ]
    );
}

#[test]
fn a_closure_gets_the_types_that_its_function_gives() {
    let body_text = "orders.filter { $0.shop != nil }.forEach { $0.shop?.send() }
services.run { order in order.send(); return order.shop! }
services.showAll(orders) { $0.send() }";
    assert_eq!(
        list_body_calls(body_text),
        [
            "send ShopStore:2",
            "send OrderStore:3",
            "run Services:3",
            "send OrderStore:4",
            "showAll Services:4",
        ]
    );
}
