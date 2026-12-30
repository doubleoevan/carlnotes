//! Checks what makes a new object or names a fixed value of a type.

use crate::support::{list_calls, read_files};

/// Holds types with their initializers and their fixed values.
const TYPE_FILE: (&str, &str) = (
    "Sources/Order.swift",
    "enum OrderState { case open, closed(reason: String) }
struct Order {
    var state: OrderState = .open
    static let example = Order()
    static func make(count: Int) -> [Order] { [] }
}
final class Shop {
    init(orders: [Order]) {}
    func show(_ state: OrderState) {}
    func add(_ order: Order) {}
}
",
);

#[test]
fn a_new_object_leads_to_its_type() {
    let caller_text = "func run() -> Shop {
    let shop = Shop(orders: [Order()])
    let other: Shop = .init(orders: Order.make(count: 2))
    other.show(.open)
    shop.add(.example)
    shop.show(.closed(reason: \"late\"))
    return .init(orders: [])
}
";
    let read_result = read_files("performance", &[TYPE_FILE, ("Sources/Caller.swift", caller_text)]);

    // the case of an enum is a value and no call
    assert_eq!(
        list_calls(&read_result, "Sources/Caller.swift"),
        [
            "Order Sources/Order.swift:2",
            "Shop Sources/Order.swift:2",
            "make Sources/Order.swift:3",
            "Shop Sources/Order.swift:3",
            "show Sources/Order.swift:4",
            "add Sources/Order.swift:5",
            "show Sources/Order.swift:6",
            "Shop Sources/Order.swift:7",
        ]
    );
}
