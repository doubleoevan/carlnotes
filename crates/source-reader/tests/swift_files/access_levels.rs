//! Checks that a file uses no declaration that another file keeps for itself.

use crate::support::{list_calls, read_files};

/// Holds a service that a tool writes, so that no file declares it, and a shop. Both are extended for one file only.
const HIDDEN_FILE: (&str, &str) = (
    "Sources/ShopTools.swift",
    "private extension ServiceMock {
    struct Hidden { var id = 1 }
    convenience init(_ hidden: Hidden) { self.init() }
    func reload(id: Int) {}
    func restart() { reload(id: 2) }
    public func stop() {}
}
fileprivate extension Shop {
    func open(id: Int) {}
}
extension Shop {
    func lock(id: Int) { open(id: id) }
    private func paint() {}
}
private class Store {
    func read(id: Int) {}
}
",
);

/// Holds the same names for every file.
const SHOWN_FILE: (&str, &str) = (
    "Sources/Shop.swift",
    "extension ServiceMock {
    struct Configuration { var names: [String] = [] }
    convenience init(_ configuration: Configuration) { self.init() }
}
struct Shop {
    private(set) var address = Address()
    func close() {}
}
struct Address { func show() {} }
",
);

#[test]
fn a_private_extension_hides_what_it_declares() {
    let caller_text = "func show(shop: Shop) {
    let service = ServiceMock(.init())
    service.reload(id: 1)
    service.stop()
    shop.open(id: 2)
    shop.close()
    shop.lock(id: 3)
}
";
    let read_result = read_files(
        "performance",
        &[HIDDEN_FILE, SHOWN_FILE, ("Sources/Screen.swift", caller_text)],
    );

    // the service takes the configuration that every file can use. only `stop` has a word of its own
    assert_eq!(
        list_calls(&read_result, "Sources/Screen.swift"),
        [
            "Configuration Sources/Shop.swift:2",
            "ServiceMock Sources/Shop.swift:2",
            "stop Sources/ShopTools.swift:4",
            "close Sources/Shop.swift:6",
            "lock Sources/ShopTools.swift:7",
        ]
    );
}

#[test]
fn a_private_member_and_a_private_type_stay_in_their_file() {
    let caller_text = "func paint(shop: Shop, store: Store) {
    shop.paint()
    store.read(id: 1)
    shop.address.show()
}
";
    let read_result = read_files(
        "performance",
        &[HIDDEN_FILE, SHOWN_FILE, ("Sources/Painter.swift", caller_text)],
    );

    // `private(set)` hides only the setter
    assert_eq!(
        list_calls(&read_result, "Sources/Painter.swift"),
        ["show Sources/Shop.swift:4"]
    );
}

#[test]
fn a_later_initializer_can_accept_the_argument() {
    let constructors = (
        "Sources/Tools.swift",
        "struct Marker {}\nextension ServiceMock { init(_ value: Int) {}\n init(_ value: Marker) {} }\n",
    );
    let call = (
        "Sources/Call.swift",
        "func use(_ marker: Marker) { _ = ServiceMock(marker) }",
    );
    let result = read_files("performance", &[constructors, call]);
    assert_eq!(list_calls(&result, call.0), ["ServiceMock Sources/Tools.swift:1"]);
}
