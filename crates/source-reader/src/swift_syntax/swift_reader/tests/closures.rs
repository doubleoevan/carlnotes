//! Tests the loops and the closures around an operation, and the value that each one gives.

use super::list_operations;

#[test]
fn a_loop_gives_the_rows_of_its_list() {
    let body_text = "for id in ids { await store.load(id) }
for (index, order) in orders.enumerated() { order.send(index) }
while let order = store.next() { order.send() }
repeat { store.wait() } while store.isBusy";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.store in loop over ([]<Int>)",
            "3 call self Shop.store.load(_:) with ([]<Int>)[] in loop over ([]<Int>)",
            "4 read self Shop.orders",
            "4 call self Shop.orders.enumerated()",
            "4 call self Shop.orders.enumerated()[].send(_:) with ? in loop over self Shop.orders.enumerated()",
            "5 read self Shop.store in loop over ? while",
            "5 call self Shop.store.next() in loop over ? while",
            "5 call self Shop.store.next().send() in loop over ? while",
            "6 read self Shop.store in loop over ? while",
            "6 call self Shop.store.wait() in loop over ? while",
            "6 read self Shop.store.isBusy in loop over ? while",
        ]
    );
}

#[test]
fn a_loop_over_a_fixed_list_is_marked() {
    let body_text = "for size in [1, 2] { given.resize(size) }
for number in 0..<3 { given.resize(number) }
for state in State.allCases { given.show(state) }";
    assert_eq!(
        list_operations(body_text),
        [
            "3 call (Order).resize(_:) with fixed list[] in loop over fixed list fixed",
            "4 call (Order).resize(_:) with constant[] in loop over constant fixed",
            "5 call (Order).show(_:) with ([]<State> = fixed list)[] in loop over ([]<State> = fixed list) fixed",
        ]
    );
}

#[test]
fn a_closure_gets_the_rows_of_the_list_that_it_goes_through() {
    let body_text = "orders.forEach { $0.send() }
orders.filter { $0.isOpen }.map { order in order.lines }
orders.reduce(0) { sum, order in sum + order.total }";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.orders",
            "3 call self Shop.orders[].send() in forEach on self Shop.orders",
            "3 call self Shop.orders.forEach({:) with ?",
            "4 read self Shop.orders[].isOpen in filter on self Shop.orders",
            "4 call self Shop.orders.filter({:) with ?",
            "4 read self Shop.orders.filter({:)[].lines in map on self Shop.orders.filter({:)",
            "4 call self Shop.orders.filter({:).map({:) with ?",
            "5 read self Shop.orders[].total in reduce on self Shop.orders",
            "5 call self Shop.orders.reduce(_:{:) with constant, ?",
        ]
    );
}

#[test]
fn a_view_goes_through_the_list_that_it_is_given() {
    assert_eq!(
        list_operations("ForEach(orders, id: \\.id) { order in row(for: order) }"),
        [
            "3 read self Shop.orders",
            "3 call self Shop.row(for:) with self Shop.orders[] in ForEach on self Shop.orders",
            "3 call new ForEach(_:id:{:) with self Shop.orders, ?, ?",
        ]
    );
}

#[test]
fn a_closure_that_is_kept_or_runs_later_is_no_loop() {
    let body_text = "Task { [weak store] in await store?.load(1) }
let work = { (order: Order) in order.send() }
defer { given.close() }";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.store in Task on ?",
            "3 call self Shop.store.load(_:) with constant in Task on ?",
            "3 call new Task({:) with ?",
            "4 call (Order).send() in  on ?",
            "5 call (Order).close()",
        ]
    );
}
