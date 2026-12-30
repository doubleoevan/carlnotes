//! Tests the names that a condition or a case gives to a value.

use super::list_operations;

#[test]
fn a_condition_names_the_value_that_it_checks() {
    let body_text = "if let first = orders.first, first.isOpen { first.send() }
guard let last = orders.last else { return }
last.send()
if let store { store.close() }";
    assert_eq!(
        list_operations(body_text),
        [
            "3 read self Shop.orders",
            "3 read self Shop.orders.first",
            "3 read self Shop.orders.first.isOpen",
            "3 call self Shop.orders.first.send()",
            "4 read self Shop.orders.last",
            "5 call self Shop.orders.last.send()",
            "6 read self Shop.store",
            "6 call self Shop.store.close()",
        ]
    );
}

#[test]
fn the_name_of_a_case_is_no_value() {
    assert_eq!(
        list_operations("if case .success(let value) = given.result { value.send() }"),
        ["3 read (Order).result", "3 call ?.send()"]
    );
}
