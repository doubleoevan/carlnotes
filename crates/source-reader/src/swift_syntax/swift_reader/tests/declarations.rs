//! Tests the types, the functions, the properties and the symbols of a file.

use crate::read_result::SymbolKind;
use crate::swift_syntax::described_facts::describe_source;

/// Holds a class with a nested type, an extension of that type and a protocol.
const ORDER_STORE: &str = "
import Foundation
@testable import ShopCore
import struct ShopModels.Order

public final class OrderStore: BaseStore, OrderReading {
    struct Page: Codable {
        let orders: [Order]
        enum State { case open, failed(String) }
    }
    static let shared = OrderStore()
    private let client = APIClient.shared
    let sizes = [10, 20]
    let pageSize = 20
    @Published var pages: [Page] = []
    var count: Int { pages.count }

    init(client: APIClient) { super.init() }
    func load(id: Int, from date: Date = .now, _ names: String..., completion: @escaping (Order) -> Void) -> Order? { nil }
    private static func make<Row: Codable>(_ rows: [Row]) async throws -> Page { fatalError() }
    subscript(index: Int) -> Order { orders[index] }
    subscript(safe index: Int) -> Order? { nil }
}
extension OrderStore.Page: Equatable where Element == Order {
    func first() -> State { .open }
}
private protocol OrderReading: AnyObject {
    var rows: [Order] { get }
    func read(at index: Int) -> Order
}
typealias Orders = [Order]
let defaultStore: OrderStore = .shared
private func helper() {}
";

#[test]
fn reads_types_with_what_they_extend() {
    let described_reading = describe_source(ORDER_STORE);
    assert_eq!(
        described_reading.list_types(),
        [
            "OrderStore: BaseStore, OrderReading",
            "OrderStore.Page: Codable",
            "OrderStore.Page.State: ",
            "OrderStore.Page: Equatable extension",
            "OrderReading: AnyObject private",
        ]
    );
    assert_eq!(
        described_reading.list_imports(),
        ["Foundation", "ShopCore", "ShopModels.Order"]
    );
    assert_eq!(described_reading.list_aliases(), ["Orders = []<Order>"]);
}

#[test]
fn reads_functions_with_their_labels() {
    assert_eq!(
        describe_source(ORDER_STORE).list_functions(),
        [
            "16 OrderStore.count() with () -> Int local",
            "18 OrderStore.init(client:) with (APIClient) -> none",
            "19 OrderStore.load(id:from=:_...:completion{:) with (Int, Date, []<String>, -><Void, Order>) -> Order",
            "20 OrderStore.make(_:) with ([]<Codable>) -> OrderStore.Page static private",
            "21 OrderStore.subscript(_:) with (Int) -> Order",
            "22 OrderStore.subscript(safe:) with (Int) -> Order",
            "25 OrderStore.Page.first() with () -> OrderStore.Page.State",
            "29 OrderReading.read(at:) with (Int) -> Order bare",
            "33 file.helper() with () -> none private",
        ]
    );
}

#[test]
fn reads_properties_with_the_types_of_their_values() {
    assert_eq!(
        describe_source(ORDER_STORE).list_fields(),
        [
            "OrderStore.Page.orders: []<Order>",
            "OrderStore.Page.State.open: OrderStore.Page.State static constant",
            "OrderStore.Page.State.failed: OrderStore.Page.State static constant",
            "OrderStore.shared: OrderStore static",
            "OrderStore.client: =APIClient.shared private",
            "OrderStore.sizes: none fixed list",
            "OrderStore.pageSize: none constant",
            "@Published OrderStore.pages: []<OrderStore.Page>",
            "OrderStore.count: Int code",
            "OrderReading.rows: []<Order>",
            "file.defaultStore: OrderStore",
        ]
    );
}

#[test]
fn lists_symbols_with_their_kinds() {
    let described_reading = describe_source(ORDER_STORE);
    let found_symbols = described_reading.reading.symbols.iter();
    let symbol_rows: Vec<(&str, SymbolKind, Option<&str>, bool)> = found_symbols
        .map(|symbol| (&*symbol.name, symbol.kind, symbol.container.as_deref(), symbol.exported))
        .collect();
    assert_eq!(
        symbol_rows,
        [
            ("OrderStore", SymbolKind::Class, None, true),
            ("Page", SymbolKind::Class, Some("OrderStore"), true),
            ("State", SymbolKind::Enum, Some("Page"), true),
            ("count", SymbolKind::Method, Some("OrderStore"), true),
            ("init", SymbolKind::Method, Some("OrderStore"), true),
            ("load", SymbolKind::Method, Some("OrderStore"), true),
            ("make", SymbolKind::Method, Some("OrderStore"), false),
            ("subscript", SymbolKind::Method, Some("OrderStore"), true),
            ("subscript", SymbolKind::Method, Some("OrderStore"), true),
            ("OrderStore.Page", SymbolKind::Impl, None, false),
            ("first", SymbolKind::Method, Some("Page"), true),
            ("OrderReading", SymbolKind::Interface, None, false),
            ("read", SymbolKind::Method, Some("OrderReading"), true),
            ("defaultStore", SymbolKind::Variable, None, true),
            ("helper", SymbolKind::Function, None, false),
        ]
    );
}

#[test]
fn a_private_extension_hides_its_members() {
    let described_reading = describe_source(
        "private extension Order {
    struct Line { func show() {} }
    var total: Int { 1 }
    func send() {}
    static func make() -> Order { fatalError() }
    internal func close() {}
    public func open() {}
}
extension Order { func print() {} }
fileprivate extension Shop { typealias Rows = [Order] }
struct Shop { func open() {} }
",
    );
    assert_eq!(
        described_reading.list_types(),
        [
            "Order:  extension",
            "Order.Line:  private",
            "Order:  extension",
            "Shop:  extension",
            "Shop: ",
        ]
    );

    // a word of its own shows a member to other files. the type inside the extension hides its members with itself
    assert_eq!(
        described_reading.list_functions(),
        [
            "2 Order.Line.show() with () -> none",
            "3 Order.total() with () -> Int local",
            "4 Order.send() with () -> none private",
            "5 Order.make() with () -> Order static private",
            "6 Order.close() with () -> none",
            "7 Order.open() with () -> none",
            "9 Order.print() with () -> none",
            "11 Shop.open() with () -> none",
        ]
    );
    assert_eq!(described_reading.list_fields(), ["Order.total: Int private code"]);
}

#[test]
fn a_function_type_with_an_attribute_keeps_its_parameters() {
    let source_text = "func run(_ work: @escaping @Sendable (Order) async throws -> Item) {}
func each(_ work: @MainActor (Order, Int) -> Void, last: Int) {}
func keep(_ order: @autoclosure () -> Order) {}
";
    assert_eq!(
        describe_source(source_text).list_functions(),
        [
            "1 file.run(_{:) with (-><Item, Order>) -> none",
            "2 file.each(_{:last:) with (-><Void, Order, Int>, Int) -> none",
            "3 file.keep(_{:) with (-><Order, none>) -> none",
        ]
    );
}

#[test]
fn lists_the_types_that_the_code_names() {
    let source_text = "struct Shop: Store {
    let orders: [String: Order]
    func open(_ door: Door?) -> any Lock { Lock.make(Key.self) as! Lock }
}
";
    assert_eq!(
        describe_source(source_text).list_type_uses(),
        ["Store", "String", "Order", "Door", "Lock", "Key"]
    );
}
