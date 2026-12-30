//! Checks the members that an extension adds to a type.

use crate::support::{list_calls, list_references, read_files};

#[test]
fn an_extension_adds_members_to_a_type_of_the_repository() {
    let source_files = [
        (
            "Sources/Order.swift",
            "struct Order { let id: Int }\nprotocol Payable { func pay() }\n",
        ),
        (
            "Sources/Order+Total.swift",
            "extension Order: Payable {\n    var total: Int { lines().count }\n    func lines() -> [Int] { [] }\n    \
             func pay() {}\n    static func first() -> Order { Order(id: 1) }\n}\nextension Payable { func refund() {} }\n",
        ),
        (
            "Sources/Checkout.swift",
            "func check(order: Order, payable: Payable) {
    print(order.total)
    print(order.lines())
    Order.first().pay()
    order.refund()
    payable.pay()
    payable.refund()
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);

    // the protocol declares what any of its values runs. the read of a property is no call
    assert_eq!(
        list_calls(&read_result, "Sources/Checkout.swift"),
        [
            "lines Sources/Order+Total.swift:3",
            "first Sources/Order+Total.swift:4",
            "pay Sources/Order+Total.swift:4",
            "refund Sources/Order+Total.swift:5",
            "pay Sources/Order.swift:6",
            "refund Sources/Order+Total.swift:7",
        ]
    );
}

#[test]
fn an_extension_adds_members_to_a_type_outside_the_repository() {
    let source_files = [
        (
            "Sources/Helpers.swift",
            "import SwiftUI

extension View { func card() -> some View { padding() } }
extension Color { init(hex: String) { self.init(red: 0, green: 0, blue: 0) } }
extension Array { subscript(safe index: Int) -> Element? { nil } }
extension Array where Element == Int { func sum() -> Int { reduce(0, +) } }
",
        ),
        (
            "Sources/Screen.swift",
            "import SwiftUI

struct Screen: View {
    let days: [Date]
    let sizes: [Int]
    var body: some View {
        Text(\"\").card().foregroundStyle(Color(hex: \"fff\"))
        if days[safe: 1] != nil { Text(String(sizes.sum())) }
    }
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "Sources/Screen.swift"),
        [
            "card Sources/Helpers.swift:7",
            "Color Sources/Helpers.swift:7",
            "subscript Sources/Helpers.swift:8",
            "sum Sources/Helpers.swift:8",
        ]
    );
}

#[test]
fn the_read_of_an_added_property_references_its_file() {
    let source_files = [
        (
            "Sources/Dates.swift",
            "import Foundation\n\nextension Date { var isToday: Bool { true } }\n",
        ),
        (
            "Sources/Numbers.swift",
            "extension Int { var isEven: Bool { self % 2 == 0 } }\n",
        ),
        (
            "Sources/Calendar.swift",
            "import Foundation\n\nfunc check(days: [Date]) -> Bool { days[0].isToday }\n",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_references(&read_result, "Sources/Calendar.swift"),
        ["Sources/Dates.swift"]
    );
}

#[test]
fn the_name_of_the_keys_gives_a_container_no_type() {
    // `keyedBy` names the type of the keys, not the type of what the call returns
    let source_files = [
        (
            "Sources/Texts.swift",
            "extension KeyedDecodingContainer {\n    func decodeText(forKey key: Key) throws -> String { \"\" }\n}\n",
        ),
        (
            "Sources/Order.swift",
            "struct Order: Decodable {
    let name: String
    enum CodingKeys: String, CodingKey { case name }
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        name = try container.decodeText(forKey: .name)
    }
}
",
        ),
    ];
    let read_result = read_files("performance", &source_files);
    assert_eq!(
        list_calls(&read_result, "Sources/Order.swift"),
        ["decodeText Sources/Texts.swift:6"]
    );
}
