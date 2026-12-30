//! Checks that neither the number of threads nor the order of the files changes what a read finds.

use crate::support::read_files;
use crate::thread_reads::assert_same_on_threads;

/// Holds files that lead to each other through properties, extensions and modules.
const SHOP_FILES: [(&str, &str); 6] = [
    (
        "Package.swift",
        "import PackageDescription

let package = Package(name: \"Shop\", targets: [
    .target(name: \"Core\"),
    .executableTarget(name: \"App\", dependencies: [\"Core\"]),
])
",
    ),
    (
        "Sources/App/Main.swift",
        "import Core

let services = Services.shared
services.orders.load(id: 1)?.shop.send()
",
    ),
    (
        "Sources/App/Screen.swift",
        "import Core

func show(orders: [Order]) { orders.forEach { $0.shop.send(); $0.total.printed() } }
",
    ),
    (
        "Sources/Core/Order.swift",
        "public struct Order { public let shop: Shop\npublic var total: Int { 1 } }
public final class OrderStore { public func load(id: Int) -> Order? { nil } }
",
    ),
    (
        "Sources/Core/Services.swift",
        "public final class Services { public static let shared = Services()\npublic let orders = OrderStore() }
",
    ),
    (
        "Sources/Core/Shop.swift",
        "public struct Shop { public func send() {} }\nextension Int { public func printed() {} }\n",
    ),
];

#[test]
fn the_number_of_threads_changes_nothing() {
    assert_same_on_threads(&SHOP_FILES);
}

#[test]
fn the_order_of_the_files_changes_nothing() {
    let first_answer = serde_json::to_string(&read_files("performance", &SHOP_FILES)).unwrap();
    assert!(first_answer.contains("Sources/Core/Shop.swift"));

    // start the list at each of its files
    for start_index in 1..SHOP_FILES.len() {
        let mut turned_files = SHOP_FILES;
        turned_files.rotate_left(start_index);
        let next_answer = serde_json::to_string(&read_files("performance", &turned_files)).unwrap();
        assert_eq!(next_answer, first_answer, "from file {start_index}");
    }
}
